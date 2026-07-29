import { describe, expect, it } from "vitest"
import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from "three"
import { compileWorldLayout } from "./compileWorldLayout"
import {
  createFoldedGrassGeometry,
  createGrassPatches,
  createTreeArchetypeGeometry,
  createTreeTransforms,
  createWindGardenTerrainGeometry,
  sampleWindGardenTerrain,
  terrainHeightAt
} from "./geometry"
import type {
  TerrainClearance,
  WorldModel,
  WorldProjectSite,
  WorldSessionInstrument
} from "./model"

function session(
  sessionId: string,
  projectId: string,
  parentSessionId: string | null = null
): WorldSessionInstrument {
  return {
    sessionId,
    projectId,
    parentSessionId,
    title: sessionId,
    lifecycle: parentSessionId ? "working" : "waiting",
    status: parentSessionId ? "working" : "needs-you",
    attentionKind: parentSessionId ? "none" : "pending-action",
    attentionReason: parentSessionId ? null : "Approval required",
    freshness: "fresh",
    freshnessReason: "Owned adapter state",
    selected: sessionId === "root-a",
    owned: true
  }
}

function project(
  projectId: string,
  sessions: readonly WorldSessionInstrument[] = []
): WorldProjectSite {
  return {
    projectId,
    status: "working",
    needsYouCount: 0,
    workingCount: sessions.length,
    failedCount: 0,
    unavailableCount: 0,
    sessions
  }
}

function model(sites: readonly WorldProjectSite[]): WorldModel {
  return {
    revision: "test-revision",
    selectedProjectId: "project-a",
    voiceProjectId: "project-b",
    sites
  }
}

describe("compiled Wind Garden layout", () => {
  it("keeps project and session positions deterministic across input order", () => {
    const projectA = project("project-a", [
      session("child-a", "project-a", "root-a"),
      session("root-a", "project-a")
    ])
    const projectB = project("project-b", [session("root-b", "project-b")])
    const first = compileWorldLayout(model([projectA, projectB]))
    const second = compileWorldLayout(model([projectB, projectA]))
    const positions = (layout: typeof first): Record<string, readonly number[]> =>
      Object.fromEntries(
        layout.sites.map((site) => [
          site.projectId,
          [
            ...site.center,
            ...site.instruments.flatMap((instrument) => instrument.position)
          ]
        ])
      )

    expect(positions(first)).toEqual(positions(second))
    expect(first.revision).toBe(second.revision)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.sites)).toBe(true)
    expect(Object.isFrozen(first.sites[0]?.instruments)).toBe(true)
  })

  it("settles every active camera orthogonally in front of its physical panel", () => {
    const layout = compileWorldLayout(
      model([project("project-a"), project("project-b")])
    )
    for (const focus of ["overview", "project", "voice"] as const) {
      const panel = layout.panelAnchors.find((anchor) => anchor.focus === focus)
      const camera = layout.cameraAnchors[focus]
      expect(panel).toBeDefined()
      expect(camera.target[0]).toBe(camera.position[0])
      expect(camera.target[1]).toBe(camera.position[1])
      expect(camera.target[2]).toBe(panel?.position[2])
      expect(camera.position[2]).toBeGreaterThan(panel?.position[2] ?? 0)
      expect(panel?.rotation).toEqual([0, 0, 0])
      expect(panel?.contentSize).toBeDefined()
      expect(Object.isFrozen(panel?.contentSize)).toBe(true)
      expect(
        Math.abs(
          (panel?.size[0] ?? 1) / (panel?.size[1] ?? 1) -
          (panel?.contentSize?.[0] ?? 1) / (panel?.contentSize?.[1] ?? 1)
        )
      ).toBeLessThan(0.005)
    }
  })

  it("authors overview and task surfaces at readable semantic resolutions", () => {
    const layout = compileWorldLayout(model([project("project-a")]))
    const overview = layout.panelAnchors.find((anchor) => anchor.id === "overview-attention")
    const task = layout.panelAnchors.find((anchor) => anchor.id === "project-thread")
    const voice = layout.panelAnchors.find((anchor) => anchor.id === "voice-exchange")

    expect(overview?.size).toEqual([9.6, 10.2])
    expect(overview?.contentSize).toEqual([600, 637.5])
    expect(overview?.contentViewportWidthRatio).toBe(0.3)
    expect(task?.size).toEqual([15.2, 9])
    expect(task?.contentSize).toEqual([1400, 829])
    expect(task?.contentViewportWidthRatio).toBe(0.78)
    expect(voice?.contentSize).toEqual([1050, 650.284])
    expect(voice?.contentViewportWidthRatio).toBe(0.56)
  })

  it("attaches subagents near their parent with an explicit graph depth", () => {
    const layout = compileWorldLayout(
      model([
        project("project-a", [
          session("root-a", "project-a"),
          session("child-a", "project-a", "root-a"),
          session("grandchild-a", "project-a", "child-a")
        ])
      ])
    )
    const instruments = new Map(
      layout.sites[0]?.instruments.map((instrument) => [instrument.sessionId, instrument])
    )
    const root = instruments.get("root-a")
    const child = instruments.get("child-a")
    const grandchild = instruments.get("grandchild-a")

    expect(root?.depth).toBe(0)
    expect(child?.depth).toBe(1)
    expect(grandchild?.depth).toBe(2)
    expect(
      Math.hypot(
        (child?.position[0] ?? 0) - (root?.position[0] ?? 0),
        (child?.position[2] ?? 0) - (root?.position[2] ?? 0)
      )
    ).toBeLessThan(1.2)
  })

  it("accepts an absent model as one frozen empty layout", () => {
    const layout = compileWorldLayout(undefined)

    expect(layout.sourceRevision).toBe("empty")
    expect(layout.sites).toEqual([])
    expect(layout.panelAnchors).toHaveLength(4)
  })

  it("keeps the bounded current project set inside the authored overview view", () => {
    const layout = compileWorldLayout(
      model(
        Array.from({ length: 10 }, (_, index) =>
          project(`project-${String(index).padStart(2, "0")}`, [
            session(`session-${index}`, `project-${String(index).padStart(2, "0")}`)
          ])
        )
      )
    )
    const anchor = layout.cameraAnchors.overview
    const camera = new PerspectiveCamera(anchor.fov, 1500 / 940, 0.1, 160)
    camera.position.set(...anchor.position)
    camera.lookAt(new Vector3(...anchor.target))
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    const viewProjection = new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    )
    const frustum = new Frustum().setFromProjectionMatrix(viewProjection)

    expect(layout.sites).toHaveLength(10)
    for (const site of layout.sites) {
      expect(Math.abs(site.center[0])).toBeLessThanOrEqual(21)
      expect(site.center[2]).toBeGreaterThanOrEqual(-13)
      expect(site.center[2]).toBeLessThanOrEqual(5)
      expect(
        frustum.containsPoint(new Vector3(...site.signalPosition)),
        `${site.projectId} at ${site.center.join(",")}`
      ).toBe(true)
    }

    expect(new Set(layout.sites.map((site) => site.center[2]))).toHaveLength(2)
    for (let leftIndex = 0; leftIndex < layout.sites.length; leftIndex += 1) {
      const left = layout.sites[leftIndex]
      if (!left) continue
      for (let rightIndex = leftIndex + 1; rightIndex < layout.sites.length; rightIndex += 1) {
        const right = layout.sites[rightIndex]
        if (!right) continue
        const separation = Math.hypot(
          left.center[0] - right.center[0],
          left.center[2] - right.center[2]
        )
        expect(
          separation,
          `${left.projectId} and ${right.projectId} visual footprints overlap`
        ).toBeGreaterThanOrEqual(left.radius + right.radius + 0.4)
      }
    }
  })
})

describe("Wind Garden procedural geometry", () => {
  it("keeps the sampler continuous while flattening site clearances", () => {
    const targetHeight = terrainHeightAt(14, 5)
    const clearance: TerrainClearance = {
      id: "site:test",
      kind: "site",
      center: [14, 5],
      radius: 3.5,
      feather: 2,
      targetHeight
    }
    const center = sampleWindGardenTerrain(14, 5, { clearances: [clearance] })
    let largestStep = 0
    let previous = terrainHeightAt(8, 5, { clearances: [clearance] })
    for (let x = 8.02; x <= 20; x += 0.02) {
      const next = terrainHeightAt(x, 5, { clearances: [clearance] })
      largestStep = Math.max(largestStep, Math.abs(next - previous))
      previous = next
    }

    expect(center.height).toBeCloseTo(targetHeight, 8)
    expect(center.siteClearance).toBe(1)
    expect(largestStep).toBeLessThan(0.08)
  })

  it("emits terrain masks and one shared vegetation wind attribute", () => {
    const terrain = createWindGardenTerrainGeometry({
      segmentsX: 18,
      segmentsZ: 14
    })
    const grass = createFoldedGrassGeometry()
    const tree = createTreeArchetypeGeometry("canopy")

    expect(terrain.index).not.toBeNull()
    expect(terrain.getAttribute("biome").itemSize).toBe(4)
    expect(terrain.getAttribute("clearance").itemSize).toBe(2)
    expect(terrain.getAttribute("slope").itemSize).toBe(1)
    expect(grass.getAttribute("windWeight").count).toBe(
      grass.getAttribute("position").count
    )
    expect(tree.canopy.getAttribute("windWeight").count).toBe(
      tree.canopy.getAttribute("position").count
    )

    terrain.dispose()
    grass.dispose()
    tree.trunk.dispose()
    tree.canopy.dispose()
  })

  it("creates exact deterministic grass patches and tree transforms", () => {
    const firstPatches = createGrassPatches({ count: 180, seed: 17 })
    const secondPatches = createGrassPatches({ count: 180, seed: 17 })
    const firstTrees = createTreeTransforms({ count: 32, seed: 23 })
    const secondTrees = createTreeTransforms({ count: 32, seed: 23 })

    expect(firstPatches).toHaveLength(6)
    expect(firstPatches.flatMap((patch) => patch.transforms)).toHaveLength(180)
    expect(firstPatches).toEqual(secondPatches)
    expect(firstTrees).toHaveLength(32)
    expect(firstTrees).toEqual(secondTrees)
  })
})

import { describe, expect, it } from "vitest"
import { resolveDayCycle } from "./dayCycle"
import {
  createCreekGeometry,
  createFoldedGrassGeometry,
  createGrassTransforms,
  createTreeTransforms,
  createWindGardenTerrainGeometry,
  creekCenterAt,
  sampleWindGardenTerrain
} from "./geometry"
import { calculateWorldDpr, resolveWorldQuality } from "./quality"
import { WorldCanvas, WorldScene } from "./index"

describe("public world slice", () => {
  it("exports both the canvas wrapper and embeddable scene", () => {
    expect(WorldCanvas).toBeTypeOf("function")
    expect(WorldScene).toBeTypeOf("function")
  })
})

describe("day cycle", () => {
  it("uses the configured civil timezone", () => {
    const cycle = resolveDayCycle({
      timezone: "Asia/Dubai",
      instant: "2026-07-29T00:00:00.000Z"
    })

    expect(cycle.localTimeLabel).toBe("04:00")
    expect(cycle.phase).toBeCloseTo(1 / 6, 5)
  })

  it("wraps deterministic phase overrides", () => {
    const cycle = resolveDayCycle({
      timezone: "UTC",
      phaseOverride: 1.25,
      instant: 0
    })

    expect(cycle.phase).toBeCloseTo(0.25, 8)
    expect(cycle.sunElevation).toBeCloseTo(0, 8)
  })
})

describe("quality budget", () => {
  it("caps both DPR and drawing-buffer area", () => {
    const quality = resolveWorldQuality("high")
    const dpr = calculateWorldDpr(3024, 1964, 2, quality)

    expect(dpr).toBeLessThanOrEqual(quality.dprCap)
    expect(3024 * 1964 * dpr * dpr).toBeLessThanOrEqual(
      quality.maxDrawingBufferPixels + 1
    )
  })

  it("can drop below quarter DPR on an ultrawide buffer", () => {
    const quality = resolveWorldQuality("low")
    const dpr = calculateWorldDpr(10_240, 2_880, 2, quality)

    expect(dpr).toBeLessThan(0.25)
    expect(10_240 * 2_880 * dpr * dpr).toBeLessThanOrEqual(
      quality.maxDrawingBufferPixels + 1
    )
  })

  it("does not let custom hooks exceed the renderer hard caps", () => {
    const quality = resolveWorldQuality({
      dprCap: 3,
      maxDrawingBufferPixels: 12_000_000,
      meadowInstances: 40_000
    })

    expect(quality.dprCap).toBe(1.5)
    expect(quality.maxDrawingBufferPixels).toBe(3_700_000)
    expect(quality.meadowInstances).toBe(16_500)
  })
})

describe("procedural world geometry", () => {
  it("stays inside the remote-display geometry budget", () => {
    const quality = resolveWorldQuality("remote")
    const terrain = createWindGardenTerrainGeometry({
      segmentsX: quality.terrainSegments[0],
      segmentsZ: quality.terrainSegments[1]
    })
    const creek = createCreekGeometry({ segments: 144 })
    const grass = createFoldedGrassGeometry()
    const terrainTriangles = (terrain.index?.count ?? 0) / 3
    const creekTriangles = (creek.index?.count ?? 0) / 3
    const grassTriangles =
      ((grass.index?.count ?? 0) / 3) * quality.meadowInstances

    expect(terrainTriangles + creekTriangles + grassTriangles).toBeLessThan(
      225_000
    )
    terrain.dispose()
    creek.dispose()
    grass.dispose()
  })

  it("places deterministic grass away from the creek", () => {
    const options = { count: 560, seed: 0x6e617475, width: 70, depth: 64 }
    const first = createGrassTransforms(options)
    const second = createGrassTransforms(options)

    expect(first).toHaveLength(560)
    expect(second).toEqual(first)
    expect(
      first.every((plant) =>
        sampleWindGardenTerrain(plant.x, plant.z).wetness <= 0.2
      )
    ).toBe(true)
  })

  it("builds deterministic tree transforms away from the creek", () => {
    const options = { count: 24, seed: 0x67726f76, width: 70, depth: 64 }
    const first = createTreeTransforms(options)
    const second = createTreeTransforms(options)

    expect(first).toHaveLength(24)
    expect(second).toEqual(first)
    expect(
      first.every((tree) => Math.abs(tree.x - creekCenterAt(tree.z)) >= 4.6)
    ).toBe(true)
  })
})

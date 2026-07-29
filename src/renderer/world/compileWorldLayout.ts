import { terrainHeightAt } from "./geometry"
import {
  DEFAULT_WORLD_MODEL,
  type CompiledProjectSite,
  type CompiledSessionInstrument,
  type CompiledWorldLayout,
  type TerrainClearance,
  type WorldModel,
  type WorldSessionInstrument
} from "./model"
import type {
  WorldCameraAnchor,
  WorldFocus,
  WorldPanelAnchor,
  WorldProjectSite,
  WorldVector3
} from "./types"

const DEFAULT_WORLD_SIZE = [96, 80] as const
const DEFAULT_SITE_RADIUS = 2.3
const OVERVIEW_PANEL_CENTER = [-9, -2.5] as const
const SLOT_COLUMNS = [-39, -29, -19, -10, 10, 19, 29, 39] as const
const SLOT_ROWS = [-13, -2, 9, 20] as const
const SITE_SLOTS: readonly (readonly [x: number, z: number])[] = Object.freeze(
  SLOT_ROWS.flatMap((z) => SLOT_COLUMNS.map((x) => Object.freeze([x, z] as const))).filter(
    ([x, z]) => Math.hypot(x - OVERVIEW_PANEL_CENTER[0], z - OVERVIEW_PANEL_CENTER[1]) > 10.5
  )
)
/**
 * The app deliberately bounds its overview model to ten current projects.
 * Keep that whole working set inside the authored overview camera instead of
 * hashing a single project into the far 96x80 perimeter. Identity still owns
 * the deterministic slot, and lifecycle changes never participate in it.
 */
const OVERVIEW_SITE_SLOTS: readonly (readonly [x: number, z: number])[] =
  Object.freeze([
    Object.freeze([-18, -13] as const),
    Object.freeze([-11, -13] as const),
    Object.freeze([-4, -13] as const),
    Object.freeze([3, -13] as const),
    Object.freeze([10, -13] as const),
    Object.freeze([17, -13] as const),
    Object.freeze([0, -4] as const),
    Object.freeze([5, -4] as const),
    Object.freeze([10, -4] as const),
    Object.freeze([15, -4] as const)
  ])
const ROOT_INSTRUMENT_SLOT_COUNT = 12
const CHILD_INSTRUMENT_SLOT_COUNT = 8

export interface CompileWorldLayoutOptions {
  readonly width?: number
  readonly depth?: number
  readonly siteRadius?: number
}

function stableHash(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function freezeVector3(x: number, y: number, z: number): WorldVector3 {
  return Object.freeze([x, y, z]) as WorldVector3
}

function freezeVector2(x: number, z: number): readonly [number, number] {
  return Object.freeze([x, z]) as readonly [number, number]
}

function finiteCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
}

function normalizeProjectSite(site: WorldProjectSite): WorldProjectSite {
  return Object.freeze({
    projectId: site.projectId,
    status: site.status,
    needsYouCount: finiteCount(site.needsYouCount),
    workingCount: finiteCount(site.workingCount),
    failedCount: finiteCount(site.failedCount),
    unavailableCount: finiteCount(site.unavailableCount),
    sessions: Object.freeze(
      [...site.sessions]
        .sort((left, right) => left.sessionId.localeCompare(right.sessionId))
        .map((session) => Object.freeze({ ...session }))
    )
  })
}

function probeStep(hash: number, slotCount: number): number {
  let step = ((hash >>> 16) % Math.max(1, slotCount - 1)) + 1
  while (greatestCommonDivisor(step, slotCount) !== 1) step += 1
  return step % slotCount || 1
}

function greatestCommonDivisor(left: number, right: number): number {
  let a = Math.abs(left)
  let b = Math.abs(right)
  while (b !== 0) {
    const remainder = a % b
    a = b
    b = remainder
  }
  return a
}

function assignStableSlots(ids: readonly string[], slotCount: number): ReadonlyMap<string, number> {
  const assignments = new Map<string, number>()
  const used = new Set<number>()
  const orderedIds = [...ids].sort((left, right) => {
    const hashDifference = stableHash(left) - stableHash(right)
    return hashDifference || left.localeCompare(right)
  })

  for (const id of orderedIds) {
    const hash = stableHash(id)
    let slot = hash % slotCount
    const step = probeStep(hash, slotCount)
    for (let attempt = 0; attempt < slotCount && used.has(slot); attempt += 1) {
      slot = (slot + step) % slotCount
    }
    if (used.has(slot)) {
      throw new RangeError(`No spatial slot remains for ${id}`)
    }
    assignments.set(id, slot)
    used.add(slot)
  }
  return assignments
}

function instrumentDepths(
  sessions: readonly WorldSessionInstrument[]
): ReadonlyMap<string, number> {
  const byId = new Map(sessions.map((session) => [session.sessionId, session]))
  const depths = new Map<string, number>()
  const visiting = new Set<string>()

  const resolve = (session: WorldSessionInstrument): number => {
    const cached = depths.get(session.sessionId)
    if (cached !== undefined) return cached
    if (visiting.has(session.sessionId)) return 0
    visiting.add(session.sessionId)
    const parent = session.parentSessionId ? byId.get(session.parentSessionId) : undefined
    const depth = parent ? Math.min(6, resolve(parent) + 1) : 0
    visiting.delete(session.sessionId)
    depths.set(session.sessionId, depth)
    return depth
  }

  for (const session of sessions) resolve(session)
  return depths
}

function scaleForInstrument(instrument: WorldSessionInstrument, depth: number): number {
  let scale = depth === 0 ? 0.92 : Math.max(0.5, 0.76 - depth * 0.055)
  if (instrument.attentionKind !== "none") scale *= 1.08
  if (instrument.selected) scale *= 1.12
  return Number(scale.toFixed(4))
}

function compileInstruments(
  site: WorldProjectSite,
  center: WorldVector3,
  clearances: readonly TerrainClearance[]
): readonly CompiledSessionInstrument[] {
  if (site.sessions.length === 0) return Object.freeze([])
  const byId = new Map(site.sessions.map((session) => [session.sessionId, session]))
  const depths = instrumentDepths(site.sessions)
  const roots = site.sessions.filter(
    (session) => !session.parentSessionId || !byId.has(session.parentSessionId)
  )
  const rootSlots = assignStableSlots(
    roots.map((session) => session.sessionId),
    ROOT_INSTRUMENT_SLOT_COUNT
  )
  const positions = new Map<string, WorldVector3>()
  const compiled = new Map<string, CompiledSessionInstrument>()
  const ordered = [...site.sessions].sort((left, right) => {
    const depthDifference = (depths.get(left.sessionId) ?? 0) - (depths.get(right.sessionId) ?? 0)
    return depthDifference || left.sessionId.localeCompare(right.sessionId)
  })

  for (const instrument of ordered) {
    const depth = depths.get(instrument.sessionId) ?? 0
    const parent = instrument.parentSessionId ? positions.get(instrument.parentSessionId) : undefined
    let slot: number
    let x: number
    let z: number

    if (!parent) {
      slot = rootSlots.get(instrument.sessionId) ?? stableHash(instrument.sessionId) % ROOT_INSTRUMENT_SLOT_COUNT
      const angle = (slot / ROOT_INSTRUMENT_SLOT_COUNT) * Math.PI * 2 - Math.PI / 2
      const radius = slot % 2 === 0 ? 0.9 : 1.24
      x = center[0] + Math.cos(angle) * radius
      z = center[2] + Math.sin(angle) * radius * 0.78
    } else {
      const siblings = site.sessions.filter(
        (candidate) => candidate.parentSessionId === instrument.parentSessionId
      )
      const siblingSlots = assignStableSlots(
        siblings.map((candidate) => candidate.sessionId),
        CHILD_INSTRUMENT_SLOT_COUNT
      )
      slot = siblingSlots.get(instrument.sessionId) ?? stableHash(instrument.sessionId) % CHILD_INSTRUMENT_SLOT_COUNT
      const angle =
        (slot / CHILD_INSTRUMENT_SLOT_COUNT) * Math.PI * 2 +
        ((stableHash(instrument.parentSessionId ?? "") >>> 8) % 360) * (Math.PI / 180)
      const radius = 0.48 + Math.min(0.3, depth * 0.1)
      x = parent[0] + Math.cos(angle) * radius
      z = parent[2] + Math.sin(angle) * radius * 0.72
    }

    const ground = terrainHeightAt(x, z, { clearances })
    const y = Math.max(ground + 0.16, parent ? parent[1] + 0.16 : ground + 0.24)
    const position = freezeVector3(x, y, z)
    positions.set(instrument.sessionId, position)
    compiled.set(
      instrument.sessionId,
      Object.freeze({
        ...instrument,
        slot,
        depth,
        position,
        scale: scaleForInstrument(instrument, depth)
      })
    )
  }

  return Object.freeze(
    site.sessions.map((session) => compiled.get(session.sessionId) as CompiledSessionInstrument)
  )
}

function freezePanelAnchor(anchor: WorldPanelAnchor): WorldPanelAnchor {
  return Object.freeze({
    ...anchor,
    position: freezeVector3(...anchor.position),
    size: Object.freeze([...anchor.size]) as WorldPanelAnchor["size"],
    contentSize: anchor.contentSize
      ? Object.freeze([...anchor.contentSize]) as WorldPanelAnchor["contentSize"]
      : undefined,
    rotation: anchor.rotation ? freezeVector3(...anchor.rotation) : undefined,
    visibleIn: anchor.visibleIn ? Object.freeze([...anchor.visibleIn]) : undefined
  })
}

function freezeCameraAnchor(anchor: WorldCameraAnchor): WorldCameraAnchor {
  return Object.freeze({
    position: freezeVector3(...anchor.position),
    target: freezeVector3(...anchor.target),
    fov: anchor.fov
  })
}

function layoutRevision(
  model: WorldModel,
  sites: readonly CompiledProjectSite[],
  width: number,
  depth: number
): string {
  const signature = sites
    .map((site) => {
      const instruments = site.instruments
        .map(
          (instrument) =>
            `${instrument.sessionId}:${instrument.parentSessionId ?? "root"}:` +
            `${instrument.lifecycle}:${instrument.status}:${instrument.attentionKind}:` +
            `${instrument.freshness}:${instrument.selected}:${instrument.owned}`
        )
        .join(",")
      return (
        `${site.projectId}:${site.slot}:${site.status}:${site.needsYouCount}:` +
        `${site.workingCount}:${site.failedCount}:${site.unavailableCount}:[${instruments}]`
      )
    })
    .join("|")
  const viewSignature =
    `${model.selectedProjectId ?? "none"}:${model.voiceProjectId ?? "none"}:` +
    `${width}:${depth}:${signature}`
  return `${model.revision}:${stableHash(viewSignature).toString(16).padStart(8, "0")}`
}

export function compileWorldLayout(
  input: WorldModel | undefined,
  options: CompileWorldLayoutOptions = {}
): CompiledWorldLayout {
  const model = input ?? DEFAULT_WORLD_MODEL
  const width = Math.max(48, options.width ?? DEFAULT_WORLD_SIZE[0])
  const depth = Math.max(40, options.depth ?? DEFAULT_WORLD_SIZE[1])
  const siteRadius = Math.max(2.3, options.siteRadius ?? DEFAULT_SITE_RADIUS)
  if (model.sites.length > SITE_SLOTS.length) {
    throw new RangeError(`Wind Garden supports at most ${SITE_SLOTS.length} project sites`)
  }

  const normalizedSites = model.sites.map(normalizeProjectSite)
  const projectIds = normalizedSites.map((site) => site.projectId)
  if (new Set(projectIds).size !== projectIds.length) {
    throw new RangeError("WorldModel projectId values must be unique")
  }
  for (const site of normalizedSites) {
    const sessionIds = site.sessions.map((session) => session.sessionId)
    if (new Set(sessionIds).size !== sessionIds.length) {
      throw new RangeError(`WorldModel sessionId values must be unique within ${site.projectId}`)
    }
    if (site.sessions.some((session) => session.projectId !== site.projectId)) {
      throw new RangeError(`WorldModel session projectId must match site ${site.projectId}`)
    }
  }
  const allSessionIds = normalizedSites.flatMap((site) =>
    site.sessions.map((session) => session.sessionId)
  )
  if (new Set(allSessionIds).size !== allSessionIds.length) {
    throw new RangeError("WorldModel sessionId values must be globally unique")
  }

  const siteSlots =
    normalizedSites.length <= OVERVIEW_SITE_SLOTS.length
      ? OVERVIEW_SITE_SLOTS
      : SITE_SLOTS
  const slotAssignments = assignStableSlots(projectIds, siteSlots.length)
  const worldScaleX = width / DEFAULT_WORLD_SIZE[0]
  const worldScaleZ = depth / DEFAULT_WORLD_SIZE[1]
  const overviewHeight = terrainHeightAt(...OVERVIEW_PANEL_CENTER)
  const clearances: TerrainClearance[] = [
    Object.freeze({
      id: "panel:overview-attention",
      kind: "panel",
      center: freezeVector2(...OVERVIEW_PANEL_CENTER),
      radius: 5.4,
      feather: 2.8,
      targetHeight: overviewHeight
    })
  ]

  const siteDrafts = normalizedSites.map((site) => {
    const slot = slotAssignments.get(site.projectId) as number
    const slotPosition = siteSlots[slot] as readonly [number, number]
    const x = slotPosition[0] * worldScaleX
    const z = slotPosition[1] * worldScaleZ
    const targetHeight = terrainHeightAt(x, z)
    clearances.push(
      Object.freeze({
        id: `site:${site.projectId}`,
        kind: "site",
        center: freezeVector2(x, z),
        radius: siteRadius,
        feather: 2.3,
        targetHeight
      })
    )
    return { site, slot, x, z }
  })
  const frozenClearances = Object.freeze(clearances)

  const sites = Object.freeze(
    siteDrafts
      .map(({ site, slot, x, z }): CompiledProjectSite => {
        const y = terrainHeightAt(x, z, { clearances: frozenClearances })
        const center = freezeVector3(x, y, z)
        const { sessions: _sessions, ...siteState } = site
        return Object.freeze({
          ...siteState,
          slot,
          center,
          radius: siteRadius,
          signalPosition: freezeVector3(x, y + 0.18, z),
          instruments: compileInstruments(site, center, frozenClearances)
        })
      })
      .sort((left, right) => left.slot - right.slot)
  )

  const siteById = new Map(sites.map((site) => [site.projectId, site]))
  const selectedSite = model.selectedProjectId
    ? siteById.get(model.selectedProjectId) ?? null
    : null
  const voiceSite = model.voiceProjectId ? siteById.get(model.voiceProjectId) ?? null : null
  const projectCenter = selectedSite?.center ?? freezeVector3(0, terrainHeightAt(0, -2.5), -2.5)
  const voiceCenter = voiceSite?.center ?? projectCenter

  const panelAnchors = Object.freeze([
    freezePanelAnchor({
      id: "overview-attention",
      focus: "overview",
      position: freezeVector3(
        OVERVIEW_PANEL_CENTER[0],
        overviewHeight + 4.75,
        OVERVIEW_PANEL_CENTER[1]
      ),
      size: [9.6, 10.2],
      contentSize: [600, 637.5],
      contentViewportWidthRatio: 0.3,
      rotation: [0, 0, 0],
      visibleIn: ["overview"]
    }),
    freezePanelAnchor({
      id: "project-thread",
      focus: "project",
      position: freezeVector3(projectCenter[0], projectCenter[1] + 4.45, projectCenter[2] - 0.35),
      size: [15.2, 9],
      contentSize: [1400, 829],
      contentViewportWidthRatio: 0.78,
      rotation: [0, 0, 0],
      visibleIn: ["project"]
    }),
    freezePanelAnchor({
      id: "voice-source",
      focus: "project",
      position: freezeVector3(voiceCenter[0] + 1.8, voiceCenter[1] + 2.75, voiceCenter[2] + 1.15),
      size: [8.5, 1.7],
      rotation: [0, -0.12, 0],
      visibleIn: []
    }),
    freezePanelAnchor({
      id: "voice-exchange",
      focus: "voice",
      position: freezeVector3(voiceCenter[0], voiceCenter[1] + 7.65, voiceCenter[2]),
      size: [8.8, 5.45],
      contentSize: [1050, 650.284],
      contentViewportWidthRatio: 0.56,
      rotation: [0, 0, 0],
      visibleIn: ["voice"]
    })
  ])

  const cameraAnchors = Object.freeze({
    overview: freezeCameraAnchor({
      position: freezeVector3(0, overviewHeight + 4.75, 21),
      target: freezeVector3(0, overviewHeight + 4.75, -2.5),
      fov: 42
    }),
    project: freezeCameraAnchor({
      position: freezeVector3(
        projectCenter[0],
        projectCenter[1] + 4.45,
        projectCenter[2] + 18.2
      ),
      target: freezeVector3(
        projectCenter[0],
        projectCenter[1] + 4.45,
        projectCenter[2] - 0.35
      ),
      fov: 40
    }),
    voice: freezeCameraAnchor({
      position: freezeVector3(
        voiceCenter[0],
        voiceCenter[1] + 7.65,
        voiceCenter[2] + 15
      ),
      target: freezeVector3(voiceCenter[0], voiceCenter[1] + 7.65, voiceCenter[2]),
      fov: 37
    })
  } satisfies Record<WorldFocus, WorldCameraAnchor>)

  const shadowCenter = selectedSite?.center ?? freezeVector3(0, overviewHeight, -2.5)
  return Object.freeze({
    revision: layoutRevision(model, sites, width, depth),
    sourceRevision: model.revision,
    selectedProjectId: selectedSite?.projectId ?? null,
    voiceProjectId: voiceSite?.projectId ?? null,
    worldSize: Object.freeze([width, depth]) as CompiledWorldLayout["worldSize"],
    sites,
    clearances: frozenClearances,
    panelAnchors,
    cameraAnchors,
    shadowFocus: Object.freeze({
      center: freezeVector3(shadowCenter[0], shadowCenter[1], shadowCenter[2]),
      overviewExtent: 46,
      focusedExtent: 24
    })
  })
}

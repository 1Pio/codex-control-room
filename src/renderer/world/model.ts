import type { ThreadStatusKind } from "../../shared/domain"
import type {
  WorldCameraAnchor,
  WorldFocus,
  WorldModel,
  WorldPanelAnchor,
  WorldProjectSite,
  WorldSessionInstrument,
  WorldVector3
} from "./types"

export type { WorldModel, WorldProjectSite, WorldSessionInstrument } from "./types"

/** Renderer-local name for the shared status vocabulary. */
export type WorldProjectStatus = ThreadStatusKind

/** A short renderer-local name for the app-projected site input. */
export type ProjectSite = WorldProjectSite

export type WorldClearanceKind = "panel" | "site"

export interface TerrainClearance {
  readonly id: string
  readonly kind: WorldClearanceKind
  readonly center: readonly [x: number, z: number]
  readonly radius: number
  readonly feather: number
  readonly targetHeight: number
}

export interface CompiledSessionInstrument extends WorldSessionInstrument {
  readonly slot: number
  readonly depth: number
  readonly position: WorldVector3
  readonly scale: number
}

export type CompiledProjectSite = Omit<WorldProjectSite, "sessions"> & {
  readonly slot: number
  readonly center: WorldVector3
  readonly radius: number
  readonly signalPosition: WorldVector3
  readonly instruments: readonly CompiledSessionInstrument[]
}

export interface WorldShadowFocus {
  readonly center: WorldVector3
  readonly overviewExtent: number
  readonly focusedExtent: number
}

export interface CompiledWorldLayout {
  readonly revision: string
  readonly sourceRevision: string
  readonly selectedProjectId: string | null
  readonly voiceProjectId: string | null
  readonly worldSize: readonly [width: number, depth: number]
  readonly sites: readonly CompiledProjectSite[]
  readonly clearances: readonly TerrainClearance[]
  readonly panelAnchors: readonly WorldPanelAnchor[]
  readonly cameraAnchors: Readonly<Record<WorldFocus, WorldCameraAnchor>>
  readonly shadowFocus: WorldShadowFocus
}

const EMPTY_SITES: readonly WorldProjectSite[] = Object.freeze([])

export const DEFAULT_WORLD_MODEL: WorldModel = Object.freeze({
  revision: "empty",
  selectedProjectId: null,
  voiceProjectId: null,
  sites: EMPTY_SITES
})

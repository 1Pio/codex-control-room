import type { CSSProperties } from "react"
import type { ThreadStatusKind } from "../../shared/domain"

export type WorldFocus = "overview" | "project" | "voice"

export type WorldVector3 = readonly [x: number, y: number, z: number]

export interface WorldCameraAnchor {
  position: WorldVector3
  target: WorldVector3
  fov: number
}

export interface DayCycleInput {
  /** The instant to display. Omit it to follow the current clock. */
  instant?: Date | number | string
  /** IANA timezone used to turn the instant into a civil time. */
  timezone: string
  /** A deterministic 0..1 phase override, where 0 is local midnight. */
  phaseOverride?: number
}

export interface ResolvedDayCycle {
  phase: number
  daylight: number
  twilight: number
  sunElevation: number
  sunDirection: WorldVector3
  localTimeLabel: string
}

export type WorldQualityName = "high" | "balanced" | "remote" | "low"

export interface WorldQualityProfile {
  name: WorldQualityName | "custom"
  dprCap: number
  maxDrawingBufferPixels: number
  shadowMapSize: 512 | 1024 | 2048
  terrainSegments: readonly [x: number, z: number]
  meadowInstances: number
  treeInstances: number
  shadowRefreshHz: 0 | 4 | 8 | 15
  atmosphereSteps: 0 | 8
  atmosphereScale: 0.5 | 1
  animationFps: 30 | 60
  antialias: boolean
}

export type WorldQualitySetting =
  | WorldQualityName
  | Partial<Omit<WorldQualityProfile, "name">>

export interface WorldPanelAnchor {
  id: string
  focus: WorldFocus
  position: WorldVector3
  size: readonly [width: number, height: number]
  /** Maximum DOM layout size before the panel is projected onto its world quad. */
  contentSize?: readonly [widthCssPixels: number, heightCssPixels: number]
  /** Shrinks content below its maximum at narrower spatial viewports while preserving aspect ratio. */
  contentViewportWidthRatio?: number
  rotation?: WorldVector3
  visibleIn?: readonly WorldFocus[]
}

export interface WorldProjectSite {
  projectId: string
  status: ThreadStatusKind
  needsYouCount: number
  workingCount: number
  failedCount: number
  unavailableCount: number
  sessions: readonly WorldSessionInstrument[]
}

export interface WorldSessionInstrument {
  sessionId: string
  projectId: string
  parentSessionId: string | null
  title: string
  shortLabel?: string
  lifecycle:
    | "unknown"
    | "working"
    | "waiting"
    | "idle"
    | "completed"
    | "interrupted"
    | "failed"
  lifecycleLabel?: string
  lifecycleReason?: string
  status: ThreadStatusKind
  attentionKind: "none" | "signal" | "pending-action"
  attentionReason: string | null
  freshness: "fresh" | "stale" | "unavailable" | "error" | "persisted"
  freshnessReason: string
  selected: boolean
  owned: boolean
}

/**
 * A renderer-only, read-only projection of app truth. It never owns task state.
 * Site coordinates are compiled deterministically from projectId and revision.
 */
export interface WorldModel {
  revision: string
  selectedProjectId: string | null
  voiceProjectId: string | null
  sites: readonly WorldProjectSite[]
}

export interface WorldPanelProjection {
  id: string
  /** Axis-aligned bounds retained for visibility checks and compact fallbacks. */
  x: number
  y: number
  width: number
  height: number
  /** Stable, untransformed CSS border-box dimensions. */
  baseWidth: number
  baseHeight: number
  /**
   * Column-major CSS matrix3d mapping (0,0)..(baseWidth,baseHeight) directly
   * onto `corners`. Consumers must use transform-origin: 0 0.
   */
  matrix3d: readonly [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number
  ]
  /** Screen-space CSS pixels in top-left, top-right, bottom-right, bottom-left order. */
  corners: readonly [
    WorldPanelScreenPoint,
    WorldPanelScreenPoint,
    WorldPanelScreenPoint,
    WorldPanelScreenPoint
  ]
  depth: number
  visible: boolean
  active: boolean
}

export interface WorldPanelScreenPoint {
  x: number
  y: number
  /** Normalized device-coordinate depth in the WebGL -1..1 clip range. */
  depth: number
}

export interface WorldInstrumentProjection {
  sessionId: string
  x: number
  y: number
  depth: number
  visible: boolean
}

export interface WorldFrameMetrics {
  targetFps: 30 | 60
  /** Frame delivery interval, not CPU or GPU render cost. */
  p95FrameIntervalMs: number
  drawCalls: number
  triangles: number
}

export interface WorldCanvasProps {
  focus: WorldFocus
  timezone: string
  worldModel?: WorldModel
  instant?: Date | number | string
  dayPhaseOverride?: number
  reducedMotion?: boolean
  quality?: WorldQualitySetting
  cameraAnchors?: Partial<Record<WorldFocus, WorldCameraAnchor>>
  panelAnchors?: readonly WorldPanelAnchor[]
  maxPointerLookDegrees?: number
  className?: string
  style?: CSSProperties
  onPanelProjectionChange?: (panels: readonly WorldPanelProjection[]) => void
  onInstrumentProjectionChange?: (instruments: readonly WorldInstrumentProjection[]) => void
  onFrameMetrics?: (metrics: WorldFrameMetrics) => void
  onSelectSession?: (sessionId: string) => void
}

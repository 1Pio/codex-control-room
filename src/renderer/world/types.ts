import type { CSSProperties } from "react"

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
  shadowMapSize: 512 | 1024
  foliageInstances: number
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
  visibleIn?: readonly WorldFocus[]
}

export interface WorldPanelProjection {
  id: string
  x: number
  y: number
  width: number
  height: number
  depth: number
  visible: boolean
  active: boolean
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
  onFrameMetrics?: (metrics: WorldFrameMetrics) => void
}

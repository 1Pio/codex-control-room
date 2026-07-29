import { useMemo, type ReactElement } from "react"
import { Color } from "three"
import { CameraRig } from "./CameraRig"
import { compileWorldLayout } from "./compileWorldLayout"
import { InstrumentProjectionBridge } from "./InstrumentProjectionBridge"
import { PanelBridge } from "./PanelBridge"
import {
  FrameMetrics,
  QualityController,
  ShadowInvalidator
} from "./QualityController"
import { SessionGarden } from "./SessionGarden"
import { SunRig } from "./SunRig"
import { WorldEnvironment } from "./WorldMaterials"
import type {
  ResolvedDayCycle,
  WorldCameraAnchor,
  WorldFocus,
  WorldFrameMetrics,
  WorldInstrumentProjection,
  WorldModel,
  WorldPanelAnchor,
  WorldPanelProjection,
  WorldQualityProfile
} from "./types"

export interface WorldSceneProps {
  focus: WorldFocus
  worldModel?: WorldModel
  dayCycle: ResolvedDayCycle
  quality: WorldQualityProfile
  reducedMotion: boolean
  cameraAnchors?: Partial<Record<WorldFocus, WorldCameraAnchor>>
  panelAnchors?: readonly WorldPanelAnchor[]
  maxPointerLookDegrees?: number
  onPanelProjectionChange?: (panels: readonly WorldPanelProjection[]) => void
  onInstrumentProjectionChange?: (instruments: readonly WorldInstrumentProjection[]) => void
  onFrameMetrics?: (metrics: WorldFrameMetrics) => void
  onSelectSession?: (sessionId: string) => void
}

export function WorldScene({
  focus,
  worldModel,
  dayCycle,
  quality,
  reducedMotion,
  cameraAnchors,
  panelAnchors,
  maxPointerLookDegrees,
  onPanelProjectionChange,
  onInstrumentProjectionChange,
  onFrameMetrics,
  onSelectSession
}: WorldSceneProps): ReactElement {
  const layout = useMemo(() => compileWorldLayout(worldModel), [worldModel])
  const resolvedPanels = panelAnchors ?? layout.panelAnchors
  const resolvedCameras = useMemo(
    () => ({ ...layout.cameraAnchors, ...cameraAnchors }),
    [cameraAnchors, layout.cameraAnchors]
  )
  const fogColor = useMemo(
    () =>
      new Color("#173746")
        .lerp(new Color("#73989b"), 0.06 + dayCycle.daylight * 0.58)
        .lerp(new Color("#9c7765"), dayCycle.twilight * 0.42),
    [dayCycle.daylight, dayCycle.twilight]
  )
  const shadowRevision =
    `${layout.revision}:${focus}:${quality.shadowMapSize}:` +
    `${dayCycle.phase.toFixed(4)}:${reducedMotion}`

  return (
    <>
      <fogExp2 attach="fog" args={[fogColor, 0.0054]} />
      <SunRig
        dayCycle={dayCycle}
        quality={quality}
        focus={focus}
        shadowCenter={layout.shadowFocus.center}
        overviewExtent={layout.shadowFocus.overviewExtent}
        focusedExtent={layout.shadowFocus.focusedExtent}
      />
      <WorldEnvironment
        dayCycle={dayCycle}
        quality={quality}
        reducedMotion={reducedMotion}
        layout={layout}
      />
      <SessionGarden
        layout={layout}
        reducedMotion={reducedMotion}
        daylight={dayCycle.daylight}
        twilight={dayCycle.twilight}
        onSelectSession={onSelectSession}
      />
      <InstrumentProjectionBridge
        layout={layout}
        onProjectionChange={onInstrumentProjectionChange}
      />
      <PanelBridge
        focus={focus}
        anchors={resolvedPanels}
        dayCycle={dayCycle}
        onProjectionChange={onPanelProjectionChange}
      />
      <CameraRig
        focus={focus}
        reducedMotion={reducedMotion}
        anchors={resolvedCameras}
        maxPointerLookDegrees={maxPointerLookDegrees}
      />
      <QualityController quality={quality} reducedMotion={reducedMotion} />
      <ShadowInvalidator
        revision={shadowRevision}
        active={dayCycle.daylight > 0.015}
        refreshHz={reducedMotion ? 0 : quality.shadowRefreshHz}
      />
      <FrameMetrics quality={quality} onMetrics={onFrameMetrics} />
    </>
  )
}

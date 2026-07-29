import { useMemo, type ReactElement } from "react"
import { Color } from "three"
import { CameraRig } from "./CameraRig"
import { compileWorldLayout } from "./compileWorldLayout"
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
      new Color("#20333a").lerp(
        new Color("#aebbb1"),
        0.1 + dayCycle.daylight * 0.78
      ),
    [dayCycle.daylight]
  )
  const shadowRevision =
    `${layout.revision}:${focus}:${quality.shadowMapSize}:` +
    `${dayCycle.phase.toFixed(4)}:${reducedMotion}`

  return (
    <>
      <fogExp2 attach="fog" args={[fogColor, 0.0145]} />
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
        onSelectSession={onSelectSession}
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

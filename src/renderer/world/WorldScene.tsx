import { useMemo, type ReactElement } from "react"
import { Color } from "three"
import { CameraRig } from "./CameraRig"
import { DEFAULT_PANEL_ANCHORS } from "./defaults"
import { PanelBridge } from "./PanelBridge"
import {
  FrameMetrics,
  QualityController,
  ShadowInvalidator
} from "./QualityController"
import { WorldEnvironment } from "./WorldMaterials"
import type {
  ResolvedDayCycle,
  WorldCameraAnchor,
  WorldFocus,
  WorldFrameMetrics,
  WorldPanelAnchor,
  WorldPanelProjection,
  WorldQualityProfile
} from "./types"

export interface WorldSceneProps {
  focus: WorldFocus
  dayCycle: ResolvedDayCycle
  quality: WorldQualityProfile
  reducedMotion: boolean
  cameraAnchors?: Partial<Record<WorldFocus, WorldCameraAnchor>>
  panelAnchors?: readonly WorldPanelAnchor[]
  maxPointerLookDegrees?: number
  onPanelProjectionChange?: (panels: readonly WorldPanelProjection[]) => void
  onFrameMetrics?: (metrics: WorldFrameMetrics) => void
}

export function WorldScene({
  focus,
  dayCycle,
  quality,
  reducedMotion,
  cameraAnchors,
  panelAnchors = DEFAULT_PANEL_ANCHORS,
  maxPointerLookDegrees,
  onPanelProjectionChange,
  onFrameMetrics
}: WorldSceneProps): ReactElement {
  const fogColor = useMemo(
    () =>
      new Color("#1a2a30").lerp(
        new Color("#9aada7"),
        0.08 + dayCycle.daylight * 0.78
      ),
    [dayCycle.daylight]
  )
  const sunPosition = useMemo(
    () =>
      [
        dayCycle.sunDirection[0] * 42,
        Math.max(0.08, dayCycle.sunDirection[1]) * 42,
        dayCycle.sunDirection[2] * 42
      ] as const,
    [dayCycle.sunDirection]
  )
  const skyFill = useMemo(
    () => new Color("#687f82").lerp(new Color("#a9c0c3"), dayCycle.daylight),
    [dayCycle.daylight]
  )
  const groundFill = useMemo(
    () => new Color("#526459").lerp(new Color("#6d705b"), dayCycle.daylight),
    [dayCycle.daylight]
  )
  const sunColor = useMemo(
    () =>
      new Color("#ffe1ae").lerp(
        new Color("#f09a62"),
        Math.min(1, dayCycle.twilight * 0.88)
      ),
    [dayCycle.twilight]
  )
  const panelShadowRevision = panelAnchors
    .map(
      (anchor) =>
        `${anchor.id}:${anchor.position.join(",")}:${anchor.size.join(",")}`
    )
    .join("|")
  const shadowRevision =
    `${focus}:${quality.shadowMapSize}:${dayCycle.phase.toFixed(5)}:` +
    panelShadowRevision

  return (
    <>
      <fog attach="fog" args={[fogColor, 38, 82]} />
      <directionalLight
        position={sunPosition}
        color={sunColor}
        intensity={dayCycle.daylight * 2.15}
        castShadow
        shadow-mapSize-width={quality.shadowMapSize}
        shadow-mapSize-height={quality.shadowMapSize}
        shadow-camera-left={-34}
        shadow-camera-right={34}
        shadow-camera-top={30}
        shadow-camera-bottom={-28}
        shadow-camera-near={1}
        shadow-camera-far={105}
        shadow-bias={-0.00025}
        shadow-normalBias={0.025}
      />
      <hemisphereLight
        args={[skyFill, groundFill, 0.68 + dayCycle.daylight * 0.16]}
      />
      <WorldEnvironment
        dayCycle={dayCycle}
        quality={quality}
        reducedMotion={reducedMotion}
      />
      <PanelBridge
        focus={focus}
        anchors={panelAnchors}
        onProjectionChange={onPanelProjectionChange}
      />
      <CameraRig
        focus={focus}
        reducedMotion={reducedMotion}
        anchors={cameraAnchors}
        maxPointerLookDegrees={maxPointerLookDegrees}
      />
      <QualityController quality={quality} reducedMotion={reducedMotion} />
      <ShadowInvalidator
        revision={shadowRevision}
        active={dayCycle.daylight > 0.015}
      />
      <FrameMetrics quality={quality} onMetrics={onFrameMetrics} />
    </>
  )
}

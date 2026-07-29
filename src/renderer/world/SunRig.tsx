import { useLayoutEffect, useMemo, useRef, type ReactElement } from "react"
import { useThree } from "@react-three/fiber"
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  MathUtils,
  Object3D,
  Vector3
} from "three"
import type {
  ResolvedDayCycle,
  WorldFocus,
  WorldQualityProfile,
  WorldVector3
} from "./types"

export interface SunRigProps {
  dayCycle: ResolvedDayCycle
  quality: WorldQualityProfile
  focus: WorldFocus
  shadowCenter?: WorldVector3
  overviewExtent?: number
  focusedExtent?: number
}

export function SunRig({
  dayCycle,
  quality,
  focus,
  shadowCenter = [0, 2, 0],
  overviewExtent = 46,
  focusedExtent = 26
}: SunRigProps): ReactElement {
  const gl = useThree((state) => state.gl)
  const light = useRef<DirectionalLight>(null)
  const target = useRef<Object3D>(null)
  const extent = (focus === "overview" ? overviewExtent : focusedExtent) * 0.5
  const snappedCenter = useMemo(() => {
    const texel = (extent * 2) / quality.shadowMapSize
    return new Vector3(
      Math.round(shadowCenter[0] / texel) * texel,
      shadowCenter[1],
      Math.round(shadowCenter[2] / texel) * texel
    )
  }, [extent, quality.shadowMapSize, shadowCenter])
  const direction = useMemo(() => {
    const next = new Vector3(...dayCycle.sunDirection)
    if (next.y <= 0.015) next.y = 0.015
    return next.normalize()
  }, [dayCycle.sunDirection])
  const position = useMemo(
    () => snappedCenter.clone().addScaledVector(direction, 54),
    [direction, snappedCenter]
  )
  const sunColor = useMemo(
    () =>
      new Color("#fff0c5").lerp(
        new Color("#f09a62"),
        MathUtils.clamp(dayCycle.twilight * 0.92, 0, 1)
      ),
    [dayCycle.twilight]
  )
  const skyFill = useMemo(
    () => new Color("#596d79").lerp(new Color("#aec5c2"), dayCycle.daylight),
    [dayCycle.daylight]
  )
  const groundFill = useMemo(
    () => new Color("#263d38").lerp(new Color("#7b8065"), dayCycle.daylight),
    [dayCycle.daylight]
  )
  const sunIntensity =
    dayCycle.sunElevation <= -0.02
      ? 0
      : dayCycle.daylight * (1.65 + Math.max(0, dayCycle.sunElevation) * 0.75)

  useLayoutEffect(() => {
    gl.toneMapping = ACESFilmicToneMapping
    gl.toneMappingExposure = 0.72 + dayCycle.daylight * 0.28
  }, [dayCycle.daylight, gl])

  useLayoutEffect(() => {
    if (!light.current || !target.current) return
    light.current.target = target.current
    target.current.updateMatrixWorld()
    light.current.shadow.camera.updateProjectionMatrix()
  }, [extent, position, snappedCenter])

  return (
    <>
      <object3D ref={target} position={snappedCenter} />
      <directionalLight
        ref={light}
        position={position}
        color={sunColor}
        intensity={sunIntensity}
        castShadow={sunIntensity > 0.015}
        shadow-mapSize-width={quality.shadowMapSize}
        shadow-mapSize-height={quality.shadowMapSize}
        shadow-camera-left={-extent}
        shadow-camera-right={extent}
        shadow-camera-top={extent}
        shadow-camera-bottom={-extent}
        shadow-camera-near={10}
        shadow-camera-far={92}
        shadow-bias={-0.00018}
        shadow-normalBias={0.035}
      />
      <hemisphereLight
        args={[skyFill, groundFill, 0.46 + dayCycle.daylight * 0.34]}
      />
    </>
  )
}

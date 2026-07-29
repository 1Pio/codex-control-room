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
    if (next.y > 0.38) next.y = 0.38
    return next.normalize()
  }, [dayCycle.sunDirection])
  const position = useMemo(
    () => snappedCenter.clone().addScaledVector(direction, 54),
    [direction, snappedCenter]
  )
  const sunColor = useMemo(
    () =>
      new Color("#ffe7ad").lerp(
        new Color("#eea075"),
        MathUtils.clamp(dayCycle.twilight * 0.86, 0, 1)
      ),
    [dayCycle.twilight]
  )
  const skyFill = useMemo(
    () =>
      new Color("#4d6c7b")
        .lerp(new Color("#aabec0"), dayCycle.daylight)
        .lerp(new Color("#a68b7d"), dayCycle.twilight * 0.58),
    [dayCycle.daylight, dayCycle.twilight]
  )
  const groundFill = useMemo(
    () =>
      new Color("#354849")
        .lerp(new Color("#7b887f"), dayCycle.daylight)
        .lerp(new Color("#74615a"), dayCycle.twilight * 0.54),
    [dayCycle.daylight, dayCycle.twilight]
  )
  const sunIntensity =
    dayCycle.sunElevation <= -0.2
      ? 0
      : dayCycle.daylight * (1.58 + Math.max(0, dayCycle.sunElevation) * 0.56) +
        dayCycle.twilight * 0.62
  const moonPosition = useMemo(
    () =>
      snappedCenter.clone().add(
        new Vector3(-direction.x, 0.48, -direction.z).normalize().multiplyScalar(46)
      ),
    [direction, snappedCenter]
  )
  const nightStrength = MathUtils.clamp(
    1 - dayCycle.daylight * 1.45 - dayCycle.twilight * 0.88,
    0,
    1
  )

  useLayoutEffect(() => {
    gl.toneMapping = ACESFilmicToneMapping
    gl.toneMappingExposure =
      0.98 + dayCycle.daylight * 0.035 + dayCycle.twilight * 0.03
  }, [dayCycle.daylight, dayCycle.twilight, gl])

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
        shadow-normalBias={0.022}
      />
      <hemisphereLight
        args={[
          skyFill,
          groundFill,
          0.58 + dayCycle.daylight * 0.1 + dayCycle.twilight * 0.12
        ]}
      />
      <directionalLight
        position={moonPosition}
        color="#9cc7d4"
        intensity={0.08 + nightStrength * 0.58}
      />
      <ambientLight
        color="#718b91"
        intensity={0.08 + nightStrength * 0.14 + dayCycle.twilight * 0.045}
      />
    </>
  )
}

import { useFrame } from "@react-three/fiber"
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactElement
} from "react"
import {
  BackSide,
  Color,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  ShaderMaterial,
  SphereGeometry,
  StaticDrawUsage,
  UniformsLib,
  UniformsUtils,
  Vector3
} from "three"
import {
  createFoliageBladeGeometry,
  createFoliageTransforms,
  createGroveTransforms,
  createTerracedBasinGeometry,
  createWaterRibbonGeometry,
  foliageTransformToMatrix
} from "./geometry"
import type { ResolvedDayCycle, WorldQualityProfile } from "./types"

const skyVertexShader = /* glsl */ `
  varying vec3 vDirection;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vDirection = normalize(worldPosition.xyz - cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
    gl_Position.z = gl_Position.w;
  }
`

const skyFragmentShader = /* glsl */ `
  uniform float uDaylight;
  uniform float uTwilight;
  uniform vec3 uSunDirection;
  varying vec3 vDirection;

  void main() {
    float height = clamp(normalize(vDirection).y * 0.5 + 0.5, 0.0, 1.0);
    vec3 nightHorizon = vec3(0.060, 0.115, 0.135);
    vec3 nightZenith = vec3(0.018, 0.042, 0.075);
    vec3 dayHorizon = vec3(0.61, 0.70, 0.68);
    vec3 dayZenith = vec3(0.24, 0.42, 0.55);
    vec3 horizon = mix(nightHorizon, dayHorizon, uDaylight);
    vec3 zenith = mix(nightZenith, dayZenith, uDaylight);
    vec3 sky = mix(horizon, zenith, smoothstep(0.05, 0.88, height));
    float horizonGlow = exp(-abs(vDirection.y) * 9.0) * uTwilight;
    sky += vec3(0.62, 0.25, 0.11) * horizonGlow;
    float sunDisc = pow(max(dot(normalize(vDirection), normalize(uSunDirection)), 0.0), 720.0);
    sky += vec3(1.0, 0.72, 0.38) * sunDisc * (0.3 + uDaylight * 1.2);
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const foliageVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMotion;
  varying float vHeight;
  varying float vShade;
  #include <fog_pars_vertex>

  void main() {
    vec3 localPosition = position;
    vec3 instanceOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float stem = clamp(position.y / 0.72, 0.0, 1.0);
    float broadWind = sin(uTime * 0.72 + instanceOrigin.x * 0.13 + instanceOrigin.z * 0.09);
    float detailWind = sin(uTime * 1.37 + instanceOrigin.z * 0.21) * 0.35;
    float bend = (broadWind + detailWind) * 0.14 * uMotion * pow(stem, 1.65);
    localPosition.x += bend;
    localPosition.z += bend * 0.42;
    vec4 worldPosition = modelMatrix * instanceMatrix * vec4(localPosition, 1.0);
    vec4 mvPosition = viewMatrix * worldPosition;
    vHeight = stem;
    vShade = broadWind * 0.5 + 0.5;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const foliageFragmentShader = /* glsl */ `
  uniform float uDaylight;
  varying float vHeight;
  varying float vShade;
  #include <fog_pars_fragment>

  void main() {
    vec3 night = mix(vec3(0.045, 0.095, 0.070), vec3(0.075, 0.160, 0.100), vHeight);
    vec3 day = mix(vec3(0.22, 0.35, 0.24), vec3(0.36, 0.50, 0.31), vHeight);
    vec3 color = mix(night, day, uDaylight);
    color *= 0.92 + vShade * 0.08;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const waterVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMotion;
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying float vWave;
  #include <fog_pars_vertex>

  void main() {
    vec3 displaced = position;
    float wave = sin(uv.y * 39.0 - uTime * 0.72 + uv.x * 4.0) * 0.032;
    wave += sin(uv.y * 16.0 - uv.x * 7.0 + uTime * 0.42) * 0.021;
    wave *= 0.45 + sin(uv.x * 3.14159265) * 0.55;
    displaced.y += wave * uMotion;
    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vec4 mvPosition = viewMatrix * worldPosition;
    vUv = uv;
    vWave = wave;
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const waterFragmentShader = /* glsl */ `
  uniform float uDaylight;
  uniform float uTime;
  uniform float uMotion;
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying float vWave;
  #include <fog_pars_fragment>

  void main() {
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    float fresnel = pow(1.0 - abs(viewDirection.y), 2.4);
    float across = abs(vUv.x - 0.5) * 2.0;
    float channelDepth = 1.0 - smoothstep(0.18, 1.0, across);
    float flowA = sin(vUv.y * 54.0 - uTime * 0.62 + vUv.x * 7.0) * 0.5 + 0.5;
    float flowB = sin(vUv.y * 21.0 + uTime * 0.29 - vUv.x * 10.0) * 0.5 + 0.5;
    float glint = smoothstep(0.82, 1.0, flowA * flowB) * uMotion;
    vec3 nightDeep = vec3(0.018, 0.105, 0.140);
    vec3 dayDeep = vec3(0.105, 0.345, 0.390);
    vec3 color = mix(nightDeep, dayDeep, uDaylight);
    color += vec3(0.075, 0.105, 0.075) * across;
    color -= vec3(0.018, 0.025, 0.018) * channelDepth;
    color += vec3(0.16, 0.23, 0.22) * fresnel;
    color += vec3(0.055, 0.075, 0.070) * glint;
    color += vec3(vWave * 0.18);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function AnalyticSky({ dayCycle }: { dayCycle: ResolvedDayCycle }): ReactElement {
  const material = useRef<ShaderMaterial>(null)
  const geometry = useMemo(() => new SphereGeometry(92, 24, 12), [])
  const uniforms = useMemo(
    () => ({
      uDaylight: { value: dayCycle.daylight },
      uTwilight: { value: dayCycle.twilight },
      uSunDirection: { value: new Vector3(...dayCycle.sunDirection) }
    }),
    []
  )

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => {
    if (!material.current) return
    material.current.uniforms.uDaylight.value = dayCycle.daylight
    material.current.uniforms.uTwilight.value = dayCycle.twilight
    material.current.uniforms.uSunDirection.value.set(...dayCycle.sunDirection)
  }, [dayCycle])

  return (
    <mesh geometry={geometry} frustumCulled={false} renderOrder={-1000}>
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={skyVertexShader}
        fragmentShader={skyFragmentShader}
        side={BackSide}
        depthWrite={false}
        depthTest={false}
      />
    </mesh>
  )
}

export function FacetedTerrain({
  dayCycle
}: {
  dayCycle: ResolvedDayCycle
}): ReactElement {
  const geometry = useMemo(() => createTerracedBasinGeometry(), [])
  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <mesh
      name="world-panel-occluder"
      geometry={geometry}
      receiveShadow
      castShadow
      userData={{ panelOccluder: true }}
    >
      <meshStandardMaterial
        vertexColors
        flatShading
        emissive="#29483d"
        emissiveIntensity={0.04 + (1 - dayCycle.daylight) * 0.36}
        roughness={0.94}
        metalness={0}
      />
    </mesh>
  )
}

export function FacetedGrove({
  count,
  dayCycle
}: {
  count: number
  dayCycle: ResolvedDayCycle
}): ReactElement {
  const trunks = useRef<InstancedMesh>(null)
  const crowns = useRef<InstancedMesh>(null)
  const transforms = useMemo(() => createGroveTransforms(count), [count])
  const trunkGeometry = useMemo(() => {
    const geometry = new CylinderGeometry(0.13, 0.2, 1.35, 5, 1, false)
    geometry.translate(0, 0.675, 0)
    return geometry
  }, [])
  const crownGeometry = useMemo(() => {
    const geometry = new IcosahedronGeometry(0.72, 0)
    geometry.scale(1, 1.3, 1)
    geometry.translate(0, 2.02, 0)
    return geometry
  }, [])

  useLayoutEffect(() => {
    const matrix = new Matrix4()
    transforms.forEach((transform, index) => {
      foliageTransformToMatrix(transform, matrix)
      trunks.current?.setMatrixAt(index, matrix)
      crowns.current?.setMatrixAt(index, matrix)
    })
    for (const mesh of [trunks.current, crowns.current]) {
      if (!mesh) continue
      mesh.instanceMatrix.setUsage(StaticDrawUsage)
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }, [transforms])
  useEffect(
    () => () => {
      trunkGeometry.dispose()
      crownGeometry.dispose()
    },
    [crownGeometry, trunkGeometry]
  )

  return (
    <group name="faceted-grove">
      <instancedMesh
        ref={trunks}
        args={[trunkGeometry, undefined, transforms.length]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color="#665b45"
          roughness={0.96}
          flatShading
          emissive="#3b3024"
          emissiveIntensity={(1 - dayCycle.daylight) * 0.46}
        />
      </instancedMesh>
      <instancedMesh
        ref={crowns}
        args={[crownGeometry, undefined, transforms.length]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color="#46634c"
          roughness={0.91}
          flatShading
          emissive="#294a36"
          emissiveIntensity={0.05 + (1 - dayCycle.daylight) * 0.54}
        />
      </instancedMesh>
    </group>
  )
}

export function SparseFoliage({
  count,
  dayCycle,
  reducedMotion
}: {
  count: number
  dayCycle: ResolvedDayCycle
  reducedMotion: boolean
}): ReactElement {
  const mesh = useRef<InstancedMesh>(null)
  const material = useRef<ShaderMaterial>(null)
  const geometry = useMemo(() => createFoliageBladeGeometry(), [])
  const transforms = useMemo(() => createFoliageTransforms(count), [count])
  const elapsed = useRef(0)
  const uniforms = useMemo(
    () => ({
      ...UniformsUtils.clone(UniformsLib.fog),
      uTime: { value: 0 },
      uMotion: { value: reducedMotion ? 0 : 1 },
      uDaylight: { value: dayCycle.daylight }
    }),
    []
  )

  useLayoutEffect(() => {
    if (!mesh.current) return
    const matrix = new Matrix4()
    transforms.forEach((transform, index) => {
      mesh.current?.setMatrixAt(index, foliageTransformToMatrix(transform, matrix))
    })
    mesh.current.instanceMatrix.setUsage(StaticDrawUsage)
    mesh.current.instanceMatrix.needsUpdate = true
    mesh.current.computeBoundingSphere()
  }, [transforms])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => {
    if (!material.current) return
    material.current.uniforms.uMotion.value = reducedMotion ? 0 : 1
    material.current.uniforms.uDaylight.value = dayCycle.daylight
  }, [dayCycle.daylight, reducedMotion])
  useFrame((_, delta) => {
    if (!material.current || reducedMotion) return
    elapsed.current += delta
    material.current.uniforms.uTime.value = elapsed.current
  })

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, undefined, transforms.length]}
    >
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={foliageVertexShader}
        fragmentShader={foliageFragmentShader}
        side={DoubleSide}
        fog
      />
    </instancedMesh>
  )
}

export function WaterRibbon({
  dayCycle,
  reducedMotion
}: {
  dayCycle: ResolvedDayCycle
  reducedMotion: boolean
}): ReactElement {
  const material = useRef<ShaderMaterial>(null)
  const geometry = useMemo(() => createWaterRibbonGeometry(), [])
  const elapsed = useRef(0)
  const uniforms = useMemo(
    () => ({
      ...UniformsUtils.clone(UniformsLib.fog),
      uTime: { value: 0 },
      uMotion: { value: reducedMotion ? 0 : 1 },
      uDaylight: { value: dayCycle.daylight }
    }),
    []
  )

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => {
    if (!material.current) return
    material.current.uniforms.uMotion.value = reducedMotion ? 0 : 1
    material.current.uniforms.uDaylight.value = dayCycle.daylight
  }, [dayCycle.daylight, reducedMotion])
  useFrame((_, delta) => {
    if (!material.current || reducedMotion) return
    elapsed.current += delta
    material.current.uniforms.uTime.value = elapsed.current
  })

  return (
    <mesh geometry={geometry} renderOrder={2}>
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={waterVertexShader}
        fragmentShader={waterFragmentShader}
        side={FrontSide}
        fog
      />
    </mesh>
  )
}

export function WorldEnvironment({
  dayCycle,
  quality,
  reducedMotion
}: {
  dayCycle: ResolvedDayCycle
  quality: WorldQualityProfile
  reducedMotion: boolean
}): ReactElement {
  return (
    <>
      <AnalyticSky dayCycle={dayCycle} />
      <FacetedTerrain dayCycle={dayCycle} />
      <SparseFoliage
        count={quality.foliageInstances}
        dayCycle={dayCycle}
        reducedMotion={reducedMotion}
      />
      <FacetedGrove
        count={
          quality.foliageInstances === 0
            ? 0
            : Math.max(8, Math.round(quality.foliageInstances / 25))
        }
        dayCycle={dayCycle}
      />
      <WaterRibbon dayCycle={dayCycle} reducedMotion={reducedMotion} />
    </>
  )
}

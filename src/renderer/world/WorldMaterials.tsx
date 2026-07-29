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
  DoubleSide,
  InstancedMesh,
  MathUtils,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  ShaderMaterial,
  SphereGeometry,
  StaticDrawUsage,
  Vector3
} from "three"
import {
  createCreekGeometry,
  createFoldedGrassGeometry,
  createGrassPatches,
  createTreeArchetypeGeometry,
  createTreeTransforms,
  createWindGardenTerrainGeometry,
  type FoliageTransform,
  type GrassPatch,
  type TreeArchetype,
  type TreeTransform
} from "./geometry"
import type { CompiledWorldLayout } from "./model"
import {
  createWindGardenDepthMaterial,
  createWindGardenStandardMaterial,
  createWorldShaderUniforms,
  type WorldShaderUniforms
} from "./WindField"
import type { ResolvedDayCycle, WorldQualityProfile } from "./types"

function spatialRevision(layout: CompiledWorldLayout): string {
  return `${layout.worldSize.join("x")}|${layout.sites
    .map((site) => `${site.projectId}:${site.center.join(",")}:${site.radius}`)
    .join("|")}`
}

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
    vec3 direction = normalize(vDirection);
    float height = clamp(direction.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 nightHorizon = vec3(0.045, 0.085, 0.105);
    vec3 nightZenith = vec3(0.012, 0.028, 0.055);
    vec3 dayHorizon = vec3(0.67, 0.74, 0.69);
    vec3 dayZenith = vec3(0.25, 0.43, 0.54);
    vec3 horizon = mix(nightHorizon, dayHorizon, uDaylight);
    vec3 zenith = mix(nightZenith, dayZenith, uDaylight);
    vec3 sky = mix(horizon, zenith, smoothstep(0.02, 0.92, height));
    float horizonGlow = exp(-abs(direction.y) * 8.5) * uTwilight;
    sky += vec3(0.68, 0.29, 0.12) * horizonGlow;
    float sunDisc = pow(max(dot(direction, normalize(uSunDirection)), 0.0), 760.0);
    float sunHalo = pow(max(dot(direction, normalize(uSunDirection)), 0.0), 18.0);
    sky += vec3(1.0, 0.69, 0.34) * sunDisc * (0.22 + uDaylight * 1.4);
    sky += vec3(0.36, 0.22, 0.11) * sunHalo * uTwilight * 0.34;
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function transformToMatrix(
  transform: FoliageTransform,
  target: Matrix4,
  dummy: Object3D
): Matrix4 {
  dummy.position.set(transform.x, transform.y, transform.z)
  dummy.rotation.set(0, transform.rotation, 0)
  dummy.scale.setScalar(transform.scale)
  dummy.updateMatrix()
  return target.copy(dummy.matrix)
}

export function AnalyticSky({
  uniforms
}: {
  uniforms: WorldShaderUniforms
}): ReactElement {
  const geometry = useMemo(() => new SphereGeometry(112, 28, 14), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uDaylight: uniforms.uDaylight,
          uTwilight: uniforms.uTwilight,
          uSunDirection: uniforms.uSunDirection
        },
        vertexShader: skyVertexShader,
        fragmentShader: skyFragmentShader,
        side: BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false
      }),
    [uniforms]
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material]
  )
  return (
    <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
  )
}

function WindGardenTerrain({
  layout,
  quality,
  uniforms,
  daylight
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
  daylight: number
}): ReactElement {
  const placementRevision = spatialRevision(layout)
  const geometry = useMemo(
    () =>
      createWindGardenTerrainGeometry({
        width: layout.worldSize[0],
        depth: layout.worldSize[1],
        segmentsX: quality.terrainSegments[0],
        segmentsZ: quality.terrainSegments[1],
        skirtDepth: 5.5,
        clearances: layout.clearances
      }),
    [placementRevision, quality.terrainSegments]
  )
  const material = useMemo(
    () =>
      createWindGardenStandardMaterial({
        color: "#ffffff",
        roughness: 0.91,
        vertexColors: true,
        fogUniforms: uniforms,
        emissive: "#203a31",
        emissiveIntensity: 0.05
      }),
    [uniforms]
  )
  useEffect(() => {
    material.emissiveIntensity = 0.075 + (1 - daylight) * 0.12
  }, [daylight, material])
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material]
  )
  return (
    <mesh
      name="world-panel-occluder"
      geometry={geometry}
      material={material}
      castShadow
      receiveShadow
    />
  )
}

function Meadow({
  layout,
  quality,
  uniforms
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
}): ReactElement {
  const placementRevision = spatialRevision(layout)
  const meshes = useRef(new Map<number, InstancedMesh>())
  const geometry = useMemo(() => createFoldedGrassGeometry(), [])
  const patches = useMemo(
    () =>
      createGrassPatches({
        count: quality.meadowInstances,
        width: layout.worldSize[0],
        depth: layout.worldSize[1],
        patchColumns: 3,
        patchRows: 2,
        clearances: layout.clearances,
        seed: 0x77696e64
      }),
    [placementRevision, quality.meadowInstances]
  )
  const material = useMemo(
    () =>
      createWindGardenStandardMaterial({
        color: "#86a66f",
        roughness: 0.84,
        vertexColors: true,
        side: DoubleSide,
        wind: { uniforms, stiffness: 0.42 },
        fogUniforms: uniforms,
        emissive: "#315438",
        emissiveIntensity: 0.24
      }),
    [uniforms]
  )

  useLayoutEffect(() => {
    const matrix = new Matrix4()
    const dummy = new Object3D()
    const low = new Color("#66845d")
    const high = new Color("#a4bc78")
    const tint = new Color()
    for (const patch of patches) {
      const mesh = meshes.current.get(patch.index)
      if (!mesh) continue
      patch.transforms.forEach((transform, index) => {
        mesh.setMatrixAt(index, transformToMatrix(transform, matrix, dummy))
        tint.copy(low).lerp(high, transform.tint)
        mesh.setColorAt(index, tint)
      })
      mesh.instanceMatrix.setUsage(StaticDrawUsage)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
    }
  }, [patches])
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material]
  )

  return (
    <group name="wind-meadow">
      {patches.map((patch: GrassPatch) => (
        <instancedMesh
          key={patch.index}
          ref={(mesh) => {
            if (mesh) meshes.current.set(patch.index, mesh)
            else meshes.current.delete(patch.index)
          }}
          args={[geometry, material, patch.transforms.length]}
          receiveShadow
        />
      ))}
    </group>
  )
}

function TreeBatch({
  archetype,
  transforms,
  uniforms
}: {
  archetype: TreeArchetype
  transforms: readonly TreeTransform[]
  uniforms: WorldShaderUniforms
}): ReactElement {
  const trunks = useRef<InstancedMesh>(null)
  const canopies = useRef<InstancedMesh>(null)
  const geometry = useMemo(() => createTreeArchetypeGeometry(archetype), [archetype])
  const trunkMaterial = useMemo(
    () =>
      createWindGardenStandardMaterial({
        color: "#8a7656",
        roughness: 0.94,
        vertexColors: true,
        wind: { uniforms, stiffness: 0.2 },
        fogUniforms: uniforms
      }),
    [uniforms]
  )
  const canopyMaterial = useMemo(
    () =>
      createWindGardenStandardMaterial({
        color: "#62825a",
        roughness: 0.82,
        vertexColors: true,
        wind: { uniforms, stiffness: 0.32 },
        fogUniforms: uniforms,
        emissive: "#2c5334",
        emissiveIntensity: 0.18
      }),
    [uniforms]
  )
  const trunkDepthMaterial = useMemo(
    () => createWindGardenDepthMaterial(uniforms, 0.2),
    [uniforms]
  )
  const canopyDepthMaterial = useMemo(
    () => createWindGardenDepthMaterial(uniforms, 0.32),
    [uniforms]
  )

  useLayoutEffect(() => {
    const matrix = new Matrix4()
    const dummy = new Object3D()
    const barkLow = new Color("#554835")
    const barkHigh = new Color("#806c4e")
    const leafLow = new Color("#476849")
    const leafHigh = new Color("#86a366")
    const tint = new Color()
    transforms.forEach((transform, index) => {
      const next = transformToMatrix(transform, matrix, dummy)
      trunks.current?.setMatrixAt(index, next)
      canopies.current?.setMatrixAt(index, next)
      tint.copy(barkLow).lerp(barkHigh, transform.tint)
      trunks.current?.setColorAt(index, tint)
      tint.copy(leafLow).lerp(leafHigh, transform.tint)
      canopies.current?.setColorAt(index, tint)
    })
    for (const mesh of [trunks.current, canopies.current]) {
      if (!mesh) continue
      mesh.instanceMatrix.setUsage(StaticDrawUsage)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
    }
  }, [transforms])
  useEffect(
    () => () => {
      geometry.trunk.dispose()
      geometry.canopy.dispose()
      trunkMaterial.dispose()
      canopyMaterial.dispose()
      trunkDepthMaterial.dispose()
      canopyDepthMaterial.dispose()
    },
    [canopyDepthMaterial, canopyMaterial, geometry, trunkDepthMaterial, trunkMaterial]
  )

  return (
    <group name={`tree-archetype:${archetype}`}>
      <instancedMesh
        ref={trunks}
        args={[geometry.trunk, trunkMaterial, transforms.length]}
        customDepthMaterial={trunkDepthMaterial}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={canopies}
        args={[geometry.canopy, canopyMaterial, transforms.length]}
        customDepthMaterial={canopyDepthMaterial}
        castShadow
        receiveShadow
      />
    </group>
  )
}

function CanopyGarden({
  layout,
  quality,
  uniforms
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
}): ReactElement {
  const placementRevision = spatialRevision(layout)
  const trees = useMemo(
    () =>
      createTreeTransforms({
        count: quality.treeInstances,
        width: layout.worldSize[0],
        depth: layout.worldSize[1],
        clearances: layout.clearances,
        seed: 0x63616e6f
      }),
    [placementRevision, quality.treeInstances]
  )
  const byArchetype = useMemo(
    () => ({
      canopy: trees.filter((tree) => tree.archetype === "canopy"),
      garden: trees.filter((tree) => tree.archetype === "garden"),
      ridge: trees.filter((tree) => tree.archetype === "ridge")
    }),
    [trees]
  )
  return (
    <group name="canopy-garden">
      {(Object.keys(byArchetype) as TreeArchetype[]).map((archetype) => (
        <TreeBatch
          key={archetype}
          archetype={archetype}
          transforms={byArchetype[archetype]}
          uniforms={uniforms}
        />
      ))}
    </group>
  )
}

function createCreekMaterial(uniforms: WorldShaderUniforms): MeshStandardMaterial {
  const material = createWindGardenStandardMaterial({
    color: "#4f8989",
    roughness: 0.24,
    metalness: 0.02,
    fogUniforms: uniforms,
    emissive: "#173b43",
    emissiveIntensity: 0.08
  })
  const baseCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `
          #include <common>
          varying vec2 vWindGardenWaterUv;
          uniform float uWorldTime;
          uniform float uMotionScale;
        `
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
          #include <begin_vertex>
          vWindGardenWaterUv = uv;
          float creekWave = sin(uv.y * 43.0 - uWorldTime * 0.78 + uv.x * 5.0) * 0.026;
          creekWave += sin(uv.y * 17.0 + uWorldTime * 0.39 - uv.x * 8.0) * 0.017;
          transformed.y += creekWave * uMotionScale;
        `
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
          #include <common>
          varying vec2 vWindGardenWaterUv;
          uniform float uWorldTime;
          uniform float uMotionScale;
          uniform float uDaylight;
        `
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
          #include <color_fragment>
          float creekAcross = abs(vWindGardenWaterUv.x - 0.5) * 2.0;
          float creekFlow = sin(vWindGardenWaterUv.y * 58.0 - uWorldTime * 0.68 + vWindGardenWaterUv.x * 6.0) * 0.5 + 0.5;
          vec3 creekDeep = mix(vec3(0.035, 0.15, 0.18), vec3(0.16, 0.42, 0.41), uDaylight);
          vec3 creekShallow = mix(vec3(0.08, 0.18, 0.17), vec3(0.29, 0.49, 0.39), uDaylight);
          diffuseColor.rgb = mix(creekDeep, creekShallow, smoothstep(0.1, 1.0, creekAcross));
          diffuseColor.rgb += creekFlow * 0.025 * uMotionScale;
        `
      )
  }
  material.customProgramCacheKey = () => "wind-garden-creek:v3"
  return material
}

function Creek({
  layout,
  uniforms
}: {
  layout: CompiledWorldLayout
  uniforms: WorldShaderUniforms
}): ReactElement {
  const placementRevision = spatialRevision(layout)
  const geometry = useMemo(
    () =>
      createCreekGeometry({
        length: layout.worldSize[1],
        segments: 144,
        halfWidth: 0.98,
        clearances: layout.clearances
      }),
    [placementRevision]
  )
  const material = useMemo(() => createCreekMaterial(uniforms), [uniforms])
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material]
  )
  return <mesh geometry={geometry} material={material} receiveShadow renderOrder={2} />
}

export function WorldEnvironment({
  dayCycle,
  quality,
  reducedMotion,
  layout
}: {
  dayCycle: ResolvedDayCycle
  quality: WorldQualityProfile
  reducedMotion: boolean
  layout: CompiledWorldLayout
}): ReactElement {
  const uniforms = useMemo(() => createWorldShaderUniforms(), [])
  const elapsed = useRef(0)

  useEffect(() => {
    uniforms.uMotionScale.value = reducedMotion ? 0 : 1
    uniforms.uDaylight.value = dayCycle.daylight
    uniforms.uTwilight.value = dayCycle.twilight
    uniforms.uSunDirection.value.set(...dayCycle.sunDirection).normalize()
    uniforms.uAtmosphereColor.value
      .set("#293b43")
      .lerp(new Color("#aebbb1"), 0.12 + dayCycle.daylight * 0.78)
    uniforms.uFogHeightDensity.value = 0.024 + (1 - dayCycle.daylight) * 0.014
  }, [dayCycle, reducedMotion, uniforms])
  useFrame((_, delta) => {
    if (reducedMotion) return
    elapsed.current += Math.min(delta, 1 / 15)
    uniforms.uWorldTime.value = elapsed.current
    const slowGust = Math.sin(elapsed.current * 0.19) * 0.5 + 0.5
    uniforms.uWindStrength.value = 0.72 + slowGust * 0.34
  })

  return (
    <>
      <AnalyticSky uniforms={uniforms} />
      <WindGardenTerrain
        layout={layout}
        quality={quality}
        uniforms={uniforms}
        daylight={dayCycle.daylight}
      />
      <Meadow layout={layout} quality={quality} uniforms={uniforms} />
      <CanopyGarden layout={layout} quality={quality} uniforms={uniforms} />
      <Creek layout={layout} uniforms={uniforms} />
    </>
  )
}

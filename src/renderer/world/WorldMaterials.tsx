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
  StaticDrawUsage
} from "three"
import {
  createCreekGeometry,
  createDistantRidgeGeometry,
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
  uniform float uWorldTime;
  uniform float uMotionScale;
  uniform vec3 uSunDirection;
  varying vec3 vDirection;

  float skyHash(vec2 value) {
    return fract(sin(dot(value, vec2(127.1, 311.7))) * 43758.5453);
  }

  float skyNoise(vec2 value) {
    vec2 cell = floor(value);
    vec2 local = fract(value);
    local = local * local * (3.0 - 2.0 * local);
    return mix(
      mix(skyHash(cell), skyHash(cell + vec2(1.0, 0.0)), local.x),
      mix(skyHash(cell + vec2(0.0, 1.0)), skyHash(cell + vec2(1.0)), local.x),
      local.y
    );
  }

  float skyFbm(vec2 value) {
    float total = 0.0;
    float amplitude = 0.56;
    for (int octave = 0; octave < 4; octave += 1) {
      total += skyNoise(value) * amplitude;
      value = value * 2.03 + vec2(13.7, 9.2);
      amplitude *= 0.48;
    }
    return total;
  }

  void main() {
    vec3 direction = normalize(vDirection);
    float height = clamp(direction.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 nightHorizon = vec3(0.025, 0.07, 0.095);
    vec3 nightZenith = vec3(0.006, 0.018, 0.042);
    vec3 dayHorizon = vec3(0.48, 0.66, 0.7);
    vec3 dayZenith = vec3(0.04, 0.23, 0.52);
    vec3 horizon = mix(nightHorizon, dayHorizon, uDaylight);
    vec3 zenith = mix(nightZenith, dayZenith, uDaylight);
    vec3 sky = mix(horizon, zenith, smoothstep(0.34, 0.8, height));
    float horizonGlow = exp(-abs(direction.y) * 6.8);
    sky += mix(vec3(0.05, 0.1, 0.11), vec3(0.5, 0.27, 0.07), uTwilight)
      * horizonGlow * (0.12 + uTwilight * 0.88);
    sky += vec3(0.38, 0.22, 0.08) * horizonGlow * uDaylight * 0.3;
    sky = mix(
      sky,
      vec3(0.57, 0.29, 0.16),
      uTwilight * exp(-abs(direction.y) * 3.5) * 0.36
    );

    vec2 cloudUv = vec2(
      atan(direction.z, direction.x) * 1.72,
      direction.y * 3.2
    );
    cloudUv.x += uWorldTime * 0.004 * uMotionScale;
    float cloudField = skyFbm(cloudUv * vec2(1.1, 1.42));
    float cloudShape = smoothstep(0.42, 0.67, cloudField);
    float cloudVeil = skyFbm(cloudUv * vec2(0.42, 0.68) + vec2(7.3, 2.1));
    cloudShape = max(cloudShape, smoothstep(0.54, 0.74, cloudVeil) * 0.34);
    float cloudAltitude = smoothstep(-0.18, 0.08, direction.y) *
      (1.0 - smoothstep(0.62, 0.9, direction.y));
    float clouds = cloudShape * cloudAltitude * (0.34 + uDaylight * 0.66);
    vec3 cloudShade = mix(vec3(0.055, 0.095, 0.13), vec3(0.38, 0.5, 0.52), uDaylight);
    vec3 cloudLight = mix(vec3(0.11, 0.17, 0.21), vec3(0.94, 0.89, 0.76), uDaylight);
    float cloudSun = clamp(dot(direction, normalize(uSunDirection)) * 0.5 + 0.5, 0.0, 1.0);
    sky = mix(sky, mix(cloudShade, cloudLight, cloudSun * 0.58), clouds * 0.34);

    vec3 scenicSunDirection = normalize(vec3(
      uSunDirection.x * 0.55,
      0.08 + abs(uSunDirection.y) * 0.22,
      -1.0
    ));
    float sunFacing = max(dot(direction, scenicSunDirection), 0.0);
    float sunDisc = pow(sunFacing, 3200.0);
    float sunHalo = pow(sunFacing, 680.0);
    float visibleSun = clamp(uDaylight + uTwilight * 0.78, 0.0, 1.0);
    sky += vec3(1.0, 0.72, 0.34) * sunDisc * visibleSun * 1.82;
    sky += vec3(0.55, 0.32, 0.12) * sunHalo * visibleSun * (0.08 + uTwilight * 0.34);

    float nightStrength = clamp(1.0 - uDaylight * 1.35 - uTwilight * 0.8, 0.0, 1.0);
    vec3 scenicMoonDirection = normalize(vec3(-uSunDirection.x * 0.36, 0.2, -1.0));
    float moonFacing = max(dot(direction, scenicMoonDirection), 0.0);
    float moonDisc = pow(moonFacing, 3200.0);
    float moonHalo = pow(moonFacing, 700.0);
    sky += vec3(0.72, 0.87, 0.93) * moonDisc * nightStrength * 1.25;
    sky += vec3(0.18, 0.35, 0.44) * moonHalo * nightStrength * 0.12;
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
          uWorldTime: uniforms.uWorldTime,
          uMotionScale: uniforms.uMotionScale,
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

const atmosphericLayerVertexShader = /* glsl */ `
  varying vec2 vAtmosphereUv;
  void main() {
    vAtmosphereUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const atmosphericLayerFragmentShader = /* glsl */ `
  uniform float uDaylight;
  uniform float uTwilight;
  uniform float uWorldTime;
  uniform float uMotionScale;
  uniform float uLayerOpacity;
  uniform float uLayerSeed;
  uniform vec3 uSunDirection;
  varying vec2 vAtmosphereUv;

  float layerHash(vec2 value) {
    return fract(sin(dot(value, vec2(41.7, 289.1))) * 43758.5453);
  }
  float layerNoise(vec2 value) {
    vec2 cell = floor(value);
    vec2 local = fract(value);
    local = local * local * (3.0 - 2.0 * local);
    return mix(
      mix(layerHash(cell), layerHash(cell + vec2(1.0, 0.0)), local.x),
      mix(layerHash(cell + vec2(0.0, 1.0)), layerHash(cell + vec2(1.0)), local.x),
      local.y
    );
  }
  float layerFbm(vec2 value) {
    float total = 0.0;
    float amplitude = 0.56;
    for (int octave = 0; octave < 4; octave += 1) {
      total += layerNoise(value) * amplitude;
      value = value * 2.04 + vec2(5.2, 8.7);
      amplitude *= 0.47;
    }
    return total;
  }
  float softPuff(vec2 value, vec2 center, vec2 radius) {
    vec2 distanceToCenter = (value - center) / radius;
    return 1.0 - smoothstep(0.54, 1.08, length(distanceToCenter));
  }
  void main() {
    vec2 uv = vAtmosphereUv;
    vec2 drifted = uv * vec2(4.2, 2.1);
    drifted += vec2(uLayerSeed * 2.31, uLayerSeed * -0.87);
    drifted.x += uWorldTime * 0.009 * uMotionScale;
    float structure = layerFbm(drifted);
    float vertical = smoothstep(0.03, 0.14, uv.y) * (1.0 - smoothstep(0.86, 0.98, uv.y));
    float horizontal = smoothstep(0.02, 0.13, uv.x) * (1.0 - smoothstep(0.87, 0.98, uv.x));
    vec2 cloudUv = uv;
    cloudUv += vec2(fract(uLayerSeed * 0.37) * 0.19, fract(uLayerSeed * 0.61) * 0.08);
    cloudUv.x += uWorldTime * 0.0012 * uMotionScale;
    float cloudBank = 0.0;
    cloudBank = max(cloudBank, softPuff(cloudUv, vec2(0.29, 0.47), vec2(0.25, 0.25)));
    cloudBank = max(cloudBank, softPuff(cloudUv, vec2(0.53, 0.59), vec2(0.34, 0.31)));
    cloudBank = max(cloudBank, softPuff(cloudUv, vec2(0.75, 0.45), vec2(0.24, 0.23)));
    float contourNoise = smoothstep(0.32, 0.74, structure);
    float noisyContour = cloudBank * (0.3 + contourNoise * 0.82);
    float veil = smoothstep(0.28, 0.72, noisyContour) * vertical * horizontal;
    veil *= 0.68 + structure * 0.32;
    float relief = smoothstep(0.28, 0.75, structure);
    vec3 nightShadow = vec3(0.025, 0.065, 0.085);
    vec3 nightLight = vec3(0.16, 0.28, 0.31);
    vec3 dayShadow = vec3(0.3, 0.42, 0.43);
    vec3 dayLight = vec3(0.84, 0.86, 0.76);
    vec3 duskShadow = vec3(0.34, 0.19, 0.15);
    vec3 duskLight = vec3(0.76, 0.44, 0.29);
    vec3 shadowColor = mix(nightShadow, dayShadow, uDaylight);
    vec3 lightColor = mix(nightLight, dayLight, uDaylight);
    shadowColor = mix(shadowColor, duskShadow, uTwilight * 0.68);
    lightColor = mix(lightColor, duskLight, uTwilight * 0.72);
    float sunward = clamp(0.5 + (uv.x - 0.5) * uSunDirection.x * 1.8, 0.0, 1.0);
    vec3 shadedCloud = mix(shadowColor, lightColor, clamp(relief * 0.58 + sunward * 0.42, 0.0, 1.0));
    gl_FragColor = vec4(shadedCloud, veil * uLayerOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function DistantAtmosphere({
  uniforms
}: {
  uniforms: WorldShaderUniforms
}): ReactElement {
  const ridgeBack = useMemo(
    () => createDistantRidgeGeometry({ layer: 1, height: 9.4, width: 118 }),
    []
  )
  const ridgeFront = useMemo(
    () => createDistantRidgeGeometry({ layer: 3, height: 6.8, width: 112 }),
    []
  )
  const ridgeMaterial = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uDaylight: uniforms.uDaylight,
          uTwilight: uniforms.uTwilight
        },
        vertexShader: /* glsl */ `
          varying vec2 vRidgeUv;
          void main() {
            vRidgeUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uDaylight;
          uniform float uTwilight;
          varying vec2 vRidgeUv;
          void main() {
            vec3 nightColor = vec3(0.045, 0.13, 0.16);
            vec3 dayColor = vec3(0.25, 0.4, 0.39);
            vec3 duskColor = vec3(0.29, 0.25, 0.21);
            vec3 color = mix(nightColor, dayColor, uDaylight);
            color = mix(color, duskColor, uTwilight * 0.48);
            color *= 0.82 + vRidgeUv.y * 0.18;
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        depthWrite: true,
        fog: false
      }),
    [uniforms]
  )
  const frontMaterial = useMemo(() => {
    const material = ridgeMaterial.clone()
    material.uniforms = {
      uDaylight: uniforms.uDaylight,
      uTwilight: uniforms.uTwilight
    }
    return material
  }, [ridgeMaterial, uniforms])
  const hazeMaterial = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uDaylight: uniforms.uDaylight,
          uTwilight: uniforms.uTwilight,
          uWorldTime: uniforms.uWorldTime,
          uMotionScale: uniforms.uMotionScale,
          uSunDirection: uniforms.uSunDirection,
          uLayerOpacity: { value: 0.28 },
          uLayerSeed: { value: 1.7 }
        },
        vertexShader: atmosphericLayerVertexShader,
        fragmentShader: atmosphericLayerFragmentShader,
        transparent: true,
        depthWrite: false,
        fog: false
      }),
    [uniforms]
  )
  const cloudLayers = useMemo(
    () => [
      { position: [-20, 14.5, -34] as const, size: [7.2, 3.1] as const, opacity: 0.28, seed: 1.7 },
      { position: [9, 17.5, -44] as const, size: [8.4, 3.6] as const, opacity: 0.23, seed: 3.9 },
      { position: [23, 11.5, -31] as const, size: [5.8, 2.7] as const, opacity: 0.25, seed: 5.2 },
      { position: [-3, 21, -56] as const, size: [9.2, 4] as const, opacity: 0.18, seed: 7.1 },
      { position: [28, 19.5, -62] as const, size: [7.6, 3.3] as const, opacity: 0.15, seed: 9.4 }
    ],
    []
  )
  const cloudMaterials = useMemo(
    () => cloudLayers.map((layer) => {
      const material = hazeMaterial.clone()
      material.uniforms = {
        uDaylight: uniforms.uDaylight,
        uTwilight: uniforms.uTwilight,
        uWorldTime: uniforms.uWorldTime,
        uMotionScale: uniforms.uMotionScale,
        uSunDirection: uniforms.uSunDirection,
        uLayerOpacity: { value: layer.opacity },
        uLayerSeed: { value: layer.seed }
      }
      return material
    }),
    [cloudLayers, hazeMaterial, uniforms]
  )
  useEffect(
    () => () => {
      ridgeBack.dispose()
      ridgeFront.dispose()
      ridgeMaterial.dispose()
      frontMaterial.dispose()
      hazeMaterial.dispose()
      cloudMaterials.forEach((material) => material.dispose())
    },
    [cloudMaterials, frontMaterial, hazeMaterial, ridgeBack, ridgeFront, ridgeMaterial]
  )
  return (
    <group name="layered-atmosphere">
      <mesh geometry={ridgeBack} material={ridgeMaterial} position={[0, -1.2, -43]} renderOrder={-30} />
      <mesh geometry={ridgeFront} material={frontMaterial} position={[0, -1.45, -34]} renderOrder={-20} />
      {cloudLayers.map((layer, index) => (
        <mesh
          key={`atmospheric-puff:${layer.seed}`}
          material={cloudMaterials[index]}
          position={layer.position}
          renderOrder={-15 + index}
        >
          <planeGeometry args={[layer.size[0], layer.size[1], 1, 1]} />
        </mesh>
      ))}
    </group>
  )
}

function createTerrainMaterial(uniforms: WorldShaderUniforms): MeshStandardMaterial {
  const material = createWindGardenStandardMaterial({
    color: "#ffffff",
    roughness: 0.97,
    vertexColors: false,
    fogUniforms: uniforms,
    emissive: "#36564e",
    emissiveIntensity: 0.008
  })
  const baseCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `
          #include <common>
          attribute vec4 biome;
          attribute vec2 clearance;
          attribute float slope;
          varying vec2 vTerrainWorld;
          varying float vTerrainSlope;
          varying vec4 vTerrainBiome;
          varying vec2 vTerrainClearance;
        `
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
          #include <begin_vertex>
          vec4 terrainWorldPosition = modelMatrix * vec4(transformed, 1.0);
          vTerrainWorld = terrainWorldPosition.xz;
          vTerrainSlope = slope;
          vTerrainBiome = biome;
          vTerrainClearance = clearance;
        `
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
          #include <common>
          uniform float uWorldTime;
          uniform float uMotionScale;
          uniform vec2 uWindDirection;
          uniform float uDaylight;
          uniform float uTwilight;
          uniform vec3 uSunDirection;
          varying vec2 vTerrainWorld;
          varying float vTerrainSlope;
          varying vec4 vTerrainBiome;
          varying vec2 vTerrainClearance;

          float terrainHash(vec2 value) {
            return fract(sin(dot(value, vec2(127.1, 311.7))) * 43758.5453);
          }

          float terrainNoise(vec2 value) {
            vec2 cell = floor(value);
            vec2 local = fract(value);
            local = local * local * (3.0 - 2.0 * local);
            return mix(
              mix(terrainHash(cell), terrainHash(cell + vec2(1.0, 0.0)), local.x),
              mix(terrainHash(cell + vec2(0.0, 1.0)), terrainHash(cell + vec2(1.0)), local.x),
              local.y
            );
          }

          float terrainFbm(vec2 value) {
            float total = 0.0;
            float amplitude = 0.55;
            for (int octave = 0; octave < 4; octave += 1) {
              total += terrainNoise(value) * amplitude;
              value = value * 2.06 + vec2(8.1, 5.7);
              amplitude *= 0.46;
            }
            return total;
          }
        `
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
          #include <color_fragment>
          vec2 terrainWind = normalize(uWindDirection);
          vec2 warped = vTerrainWorld * 0.075;
          warped += vec2(terrainNoise(warped * 1.7), terrainNoise(warped * 1.7 + 9.3)) * 1.25;
          float broadVariation = terrainFbm(warped);
          float fineVariation = terrainFbm(vTerrainWorld * 0.52 + broadVariation * 2.4);
          float broadWindLight = sin(dot(vTerrainWorld, terrainWind) * 0.13 - uWorldTime * 0.31 * uMotionScale);
          broadWindLight += sin(dot(vTerrainWorld, vec2(-terrainWind.y, terrainWind.x)) * 0.052 + uWorldTime * 0.11 * uMotionScale) * 0.48;
          float fiberGrain = sin(dot(vTerrainWorld, vec2(2.7, 1.4)) + broadVariation * 7.0);
          fiberGrain *= sin(dot(vTerrainWorld, vec2(-1.2, 3.1)) - broadVariation * 4.0);

          vec3 mineral = vec3(0.22, 0.31, 0.28);
          vec3 meadowLow = vec3(0.2, 0.42, 0.29);
          vec3 meadowHigh = vec3(0.53, 0.69, 0.44);
          vec3 forestFloor = vec3(0.12, 0.29, 0.22);
          vec3 pathStone = vec3(0.49, 0.46, 0.36);
          vec3 wetEdge = vec3(0.075, 0.27, 0.31);
          float macroPatch = smoothstep(0.26, 0.72, broadVariation);
          vec3 terrainColor = mix(mineral, mix(meadowLow, meadowHigh, macroPatch), vTerrainBiome.x);
          terrainColor = mix(terrainColor, forestFloor, vTerrainBiome.y * 0.82);
          terrainColor = mix(terrainColor, pathStone, vTerrainBiome.z * 0.82);
          terrainColor = mix(terrainColor, wetEdge, vTerrainBiome.w * 0.9);
          vec3 clearingLoam = vec3(0.31, 0.46, 0.31);
          terrainColor = mix(terrainColor, clearingLoam, vTerrainClearance.x * 0.2);
          float meadowWave = broadWindLight * 0.075 * vTerrainBiome.x;
          float micro = ((fineVariation - 0.5) * 0.2 + fiberGrain * 0.035) *
            (0.25 + vTerrainBiome.x * 0.75);
          float slopeShade = vTerrainSlope * 0.16;
          float warmKey = clamp(0.5 + dot(normalize(uSunDirection.xz), normalize(vTerrainWorld + vec2(0.001))) * 0.5, 0.0, 1.0);
          vec3 keyTint = mix(vec3(0.91, 0.98, 1.04), vec3(1.08, 1.015, 0.9), warmKey);
          vec3 nightTint = vec3(0.48, 0.66, 0.7);
          vec3 twilightTint = vec3(1.05, 0.86, 0.69);
          terrainColor *= keyTint;
          terrainColor *= mix(nightTint, vec3(1.0), uDaylight);
          terrainColor *= mix(vec3(1.0), twilightTint, uTwilight * 0.42);
          diffuseColor.rgb = terrainColor * (1.0 + meadowWave + micro - slopeShade);
        `
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `
          #include <roughnessmap_fragment>
          float terrainSurfaceRoughness = 0.9 + (fineVariation - 0.5) * 0.13;
          terrainSurfaceRoughness = mix(terrainSurfaceRoughness, 0.62, vTerrainBiome.w * 0.84);
          roughnessFactor = clamp(terrainSurfaceRoughness, 0.58, 0.98);
        `
      )
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `
          #include <normal_fragment_maps>
          vec2 terrainMicroNormal = vec2(fineVariation - 0.5, fiberGrain * 0.45);
          normal = normalize(normal + vec3(terrainMicroNormal * (0.045 + vTerrainBiome.w * 0.065), 0.0));
        `
      )
  }
  material.customProgramCacheKey = () => "wind-garden-terrain:v6"
  return material
}

function WindGardenTerrain({
  layout,
  quality,
  uniforms,
  daylight,
  twilight
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
  daylight: number
  twilight: number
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
      createTerrainMaterial(uniforms),
    [uniforms]
  )
  useEffect(() => {
    const night = MathUtils.clamp(1 - daylight - twilight * 0.86, 0, 1)
    material.emissive
      .set("#294b4d")
      .lerp(new Color("#36564e"), daylight)
      .lerp(new Color("#665444"), twilight * 0.54)
    material.emissiveIntensity = 0.012 + night * 0.2 + twilight * 0.13
  }, [daylight, material, twilight])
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
  uniforms,
  daylight,
  twilight
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
  daylight: number
  twilight: number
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
        color: "#f3f5e8",
        roughness: 0.96,
        vertexColors: true,
        side: DoubleSide,
        wind: { uniforms, stiffness: 0.42 },
        fogUniforms: uniforms,
        emissive: "#456b55",
        emissiveIntensity: 0.012
      }),
    [uniforms]
  )
  const depthMaterial = useMemo(
    () => createWindGardenDepthMaterial(uniforms, 0.42),
    [uniforms]
  )

  useEffect(() => {
    const night = MathUtils.clamp(1 - daylight - twilight * 0.86, 0, 1)
    material.emissive
      .set("#335b58")
      .lerp(new Color("#456b55"), daylight)
      .lerp(new Color("#69583e"), twilight * 0.5)
    material.emissiveIntensity = 0.012 + night * 0.17 + twilight * 0.06
  }, [daylight, material, twilight])

  useLayoutEffect(() => {
    const matrix = new Matrix4()
    const dummy = new Object3D()
    const low = new Color("#a6c3a7")
    const high = new Color("#d3ddb5")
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
      depthMaterial.dispose()
    },
    [depthMaterial, geometry, material]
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
          customDepthMaterial={depthMaterial}
          receiveShadow
        />
      ))}
    </group>
  )
}

function TreeBatch({
  archetype,
  transforms,
  uniforms,
  daylight,
  twilight
}: {
  archetype: TreeArchetype
  transforms: readonly TreeTransform[]
  uniforms: WorldShaderUniforms
  daylight: number
  twilight: number
}): ReactElement {
  const trunks = useRef<InstancedMesh>(null)
  const canopies = useRef<InstancedMesh>(null)
  const geometry = useMemo(() => createTreeArchetypeGeometry(archetype), [archetype])
  const trunkMaterial = useMemo(
    () =>
      createWindGardenStandardMaterial({
        color: "#d8d5c5",
        roughness: 0.94,
        vertexColors: true,
        wind: { uniforms, stiffness: 0.2 },
        fogUniforms: uniforms
      }),
    [uniforms]
  )
  const canopyMaterial = useMemo(
    () => {
      const material = createWindGardenStandardMaterial({
        color: "#e1eadf",
        roughness: 0.94,
        vertexColors: true,
        side: DoubleSide,
        wind: { uniforms, stiffness: 0.32 },
        fogUniforms: uniforms,
        emissive: "#3d6853",
        emissiveIntensity: 0.018
      })
      const baseCompile = material.onBeforeCompile
      material.onBeforeCompile = (shader, renderer) => {
        baseCompile(shader, renderer)
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform float uTwilight;"
          )
          .replace(
            "#include <emissivemap_fragment>",
            /* glsl */ `
              #include <emissivemap_fragment>
              float leafFacing = abs(dot(normalize(normal), normalize(vViewPosition)));
              float leafVelvet = pow(1.0 - leafFacing, 2.2);
              totalEmissiveRadiance += diffuseColor.rgb * leafVelvet * (0.035 + uTwilight * 0.035);
            `
          )
      }
      material.customProgramCacheKey = () => `wind-garden-canopy:${archetype}:v2`
      return material
    },
    [archetype, uniforms]
  )
  const trunkDepthMaterial = useMemo(
    () => createWindGardenDepthMaterial(uniforms, 0.2),
    [uniforms]
  )
  const canopyDepthMaterial = useMemo(
    () => createWindGardenDepthMaterial(uniforms, 0.32),
    [uniforms]
  )

  useEffect(() => {
    const night = MathUtils.clamp(1 - daylight - twilight * 0.86, 0, 1)
    trunkMaterial.emissive
      .set("#3c544d")
      .lerp(new Color("#6e5538"), daylight)
      .lerp(new Color("#78543a"), twilight * 0.68)
    canopyMaterial.emissive
      .set("#315a58")
      .lerp(new Color("#3d6853"), daylight)
      .lerp(new Color("#66513c"), twilight * 0.48)
    trunkMaterial.emissiveIntensity = 0.008 + night * 0.14 + twilight * 0.04
    canopyMaterial.emissiveIntensity = 0.085 + night * 0.22 + twilight * 0.1
  }, [canopyMaterial, daylight, trunkMaterial, twilight])

  useLayoutEffect(() => {
    const matrix = new Matrix4()
    const dummy = new Object3D()
    const barkLow = new Color("#8b7a64")
    const barkHigh = new Color("#b3a58c")
    const leafLow = new Color(
      archetype === "canopy" ? "#6f9a7d" : archetype === "garden" ? "#84a886" : "#668a77"
    )
    const leafHigh = new Color(
      archetype === "canopy" ? "#b5c99d" : archetype === "garden" ? "#c5d2a7" : "#9fb994"
    )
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
  }, [archetype, transforms])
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
  uniforms,
  daylight,
  twilight
}: {
  layout: CompiledWorldLayout
  quality: WorldQualityProfile
  uniforms: WorldShaderUniforms
  daylight: number
  twilight: number
}): ReactElement {
  const placementRevision = spatialRevision(layout)
  const trees = useMemo(
    () =>
      createTreeTransforms({
        count: Math.min(120, Math.round(quality.treeInstances * 1.5)),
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
          daylight={daylight}
          twilight={twilight}
        />
      ))}
    </group>
  )
}

function createCreekMaterial(uniforms: WorldShaderUniforms): MeshStandardMaterial {
  const material = createWindGardenStandardMaterial({
    color: "#719da0",
    roughness: 0.22,
    metalness: 0.08,
    fogUniforms: uniforms,
    emissive: "#173b43",
    emissiveIntensity: 0.025
  })
  material.transparent = false
  material.opacity = 1
  material.depthWrite = true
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
          uniform float uTwilight;
        `
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
          #include <color_fragment>
          float creekAcross = abs(vWindGardenWaterUv.x - 0.5) * 2.0;
          float creekFlowA = sin(vWindGardenWaterUv.y * 54.0 - uWorldTime * 0.72 + vWindGardenWaterUv.x * 7.0) * 0.5 + 0.5;
          float creekFlowB = sin(vWindGardenWaterUv.y * 23.0 - uWorldTime * 0.34 - vWindGardenWaterUv.x * 11.0) * 0.5 + 0.5;
          float currentBands = smoothstep(0.64, 0.96, creekFlowA * 0.68 + creekFlowB * 0.32);
          float shallowEdge = smoothstep(0.48, 0.96, creekAcross);
          float bankLine = exp(-pow((creekAcross - 0.79) * 8.5, 2.0));
          vec3 creekDeep = mix(vec3(0.018, 0.085, 0.12), vec3(0.07, 0.24, 0.3), uDaylight);
          vec3 creekShallow = mix(vec3(0.05, 0.14, 0.17), vec3(0.2, 0.4, 0.42), uDaylight);
          diffuseColor.rgb = mix(creekDeep, creekShallow, shallowEdge);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.49, 0.55, 0.47), uTwilight * 0.22);
          diffuseColor.rgb += vec3(0.18, 0.36, 0.39) *
            (currentBands * 0.055 + bankLine * 0.09) * (0.42 + uDaylight * 0.58);
          diffuseColor.a = 1.0;
        `
      )
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `
          #include <normal_fragment_maps>
          float creekRippleX = sin(vWindGardenWaterUv.y * 71.0 - uWorldTime * 0.9) * 0.5;
          float creekRippleY = sin(vWindGardenWaterUv.y * 37.0 + vWindGardenWaterUv.x * 12.0 + uWorldTime * 0.47) * 0.5;
          normal = normalize(normal + vec3(creekRippleX * 0.13, creekRippleY * 0.08, 0.0) * uMotionScale);
        `
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
          #include <emissivemap_fragment>
          float creekView = abs(dot(normalize(normal), normalize(vViewPosition)));
          float creekFresnel = pow(1.0 - creekView, 3.2);
          totalEmissiveRadiance += mix(vec3(0.045, 0.11, 0.14), vec3(0.18, 0.34, 0.38), uDaylight) *
            (0.035 + creekFresnel * 0.28);
        `
      )
  }
  material.customProgramCacheKey = () => "wind-garden-creek:v5"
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
        halfWidth: 0.96,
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
    uniforms.uSunDirection.value.set(...dayCycle.sunDirection)
    const horizontalLength = Math.hypot(
      uniforms.uSunDirection.value.x,
      uniforms.uSunDirection.value.z
    )
    if (horizontalLength > 0.0001 && uniforms.uSunDirection.value.y > 0.58) {
      uniforms.uSunDirection.value.y = 0.58
    }
    uniforms.uSunDirection.value.normalize()
    uniforms.uAtmosphereColor.value
      .set("#173545")
      .lerp(new Color("#73999d"), 0.08 + dayCycle.daylight * 0.58)
      .lerp(new Color("#9d7964"), dayCycle.twilight * 0.48)
    uniforms.uFogHeightDensity.value = 0.018 + (1 - dayCycle.daylight) * 0.01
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
      <DistantAtmosphere uniforms={uniforms} />
      <WindGardenTerrain
        layout={layout}
        quality={quality}
        uniforms={uniforms}
        daylight={dayCycle.daylight}
        twilight={dayCycle.twilight}
      />
      <Meadow
        layout={layout}
        quality={quality}
        uniforms={uniforms}
        daylight={dayCycle.daylight}
        twilight={dayCycle.twilight}
      />
      <CanopyGarden
        layout={layout}
        quality={quality}
        uniforms={uniforms}
        daylight={dayCycle.daylight}
        twilight={dayCycle.twilight}
      />
      <Creek layout={layout} uniforms={uniforms} />
    </>
  )
}

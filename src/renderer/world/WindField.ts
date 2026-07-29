import {
  Color,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  Vector2,
  Vector3,
  type IUniform,
  type Side
} from "three"

interface CompiledShader {
  uniforms: Record<string, IUniform>
  vertexShader: string
  fragmentShader: string
}

export interface WorldShaderUniforms {
  uWorldTime: IUniform<number>
  uMotionScale: IUniform<number>
  uWindDirection: IUniform<Vector2>
  uWindStrength: IUniform<number>
  uFogHeight: IUniform<number>
  uFogHeightDensity: IUniform<number>
  uAtmosphereColor: IUniform<Color>
  uSunDirection: IUniform<Vector3>
  uDaylight: IUniform<number>
  uTwilight: IUniform<number>
}

export function createWorldShaderUniforms(): WorldShaderUniforms {
  return {
    uWorldTime: { value: 0 },
    uMotionScale: { value: 1 },
    uWindDirection: { value: new Vector2(0.92, 0.38).normalize() },
    uWindStrength: { value: 1 },
    uFogHeight: { value: 4.8 },
    uFogHeightDensity: { value: 0.032 },
    uAtmosphereColor: { value: new Color("#a8b5ae") },
    uSunDirection: { value: new Vector3(0.5, 0.7, -0.4).normalize() },
    uDaylight: { value: 1 },
    uTwilight: { value: 0 }
  }
}

const WIND_VERTEX_PARS = /* glsl */ `
  attribute float windWeight;
  uniform float uWorldTime;
  uniform float uMotionScale;
  uniform vec2 uWindDirection;
  uniform float uWindStrength;

  float windGardenField(vec2 worldXZ, float phase) {
    vec2 wind = normalize(uWindDirection);
    float travel = dot(worldXZ, wind);
    float crosswind = dot(worldXZ, vec2(-wind.y, wind.x));
    float broad = sin(travel * 0.115 - uWorldTime * 0.82 + phase);
    float gust = sin(travel * 0.037 - uWorldTime * 0.31 + sin(crosswind * 0.08)) * 0.5 + 0.5;
    float detail = sin(crosswind * 0.31 + uWorldTime * 1.43 + phase * 1.7) * 0.22;
    return (broad * (0.48 + gust * 0.52) + detail) * uWindStrength * uMotionScale;
  }
`

const FOG_VERTEX_PARS = /* glsl */ `
  varying float vWindGardenWorldHeight;
`

const FOG_FRAGMENT_PARS = /* glsl */ `
  varying float vWindGardenWorldHeight;
  uniform float uFogHeight;
  uniform float uFogHeightDensity;
  uniform vec3 uAtmosphereColor;
`

function injectUniforms(shader: CompiledShader, uniforms: WorldShaderUniforms): void {
  Object.assign(shader.uniforms, uniforms)
}

function injectHeightFogVertex(vertexShader: string): string {
  return vertexShader
    .replace("#include <common>", `#include <common>\n${FOG_VERTEX_PARS}`)
    .replace(
      "#include <project_vertex>",
      /* glsl */ `
        vec4 windGardenWorldPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          windGardenWorldPosition = instanceMatrix * windGardenWorldPosition;
        #endif
        windGardenWorldPosition = modelMatrix * windGardenWorldPosition;
        vWindGardenWorldHeight = windGardenWorldPosition.y;
        #include <project_vertex>
      `
    )
}

function injectHeightFogFragment(fragmentShader: string): string {
  return fragmentShader
    .replace("#include <fog_pars_fragment>", `#include <fog_pars_fragment>\n${FOG_FRAGMENT_PARS}`)
    .replace(
      "#include <fog_fragment>",
      /* glsl */ `
        #ifdef USE_FOG
          float distanceFog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          float belowFogTop = max(0.0, uFogHeight - vWindGardenWorldHeight);
          float heightFog = 1.0 - exp(-belowFogTop * uFogHeightDensity);
          float windGardenFog = clamp(distanceFog + heightFog * (1.0 - distanceFog), 0.0, 0.96);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uAtmosphereColor, windGardenFog);
        #endif
      `
    )
}

function injectWindVertex(vertexShader: string, stiffness: number): string {
  return vertexShader
    .replace("#include <common>", `#include <common>\n${WIND_VERTEX_PARS}`)
    .replace(
      "#include <begin_vertex>",
      /* glsl */ `
        #include <begin_vertex>
        vec4 windGardenRoot = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          windGardenRoot = instanceMatrix * windGardenRoot;
        #endif
        windGardenRoot = modelMatrix * windGardenRoot;
        float windGardenPhase = dot(windGardenRoot.xz, vec2(0.173, 0.117));
        float windGardenBend = windGardenField(windGardenRoot.xz, windGardenPhase);
        float windGardenWeight = clamp(windWeight, 0.0, 1.0);
        vec2 windGardenOffset = normalize(uWindDirection) * windGardenBend * windGardenWeight * ${stiffness.toFixed(4)};
        transformed.xz += windGardenOffset;
        transformed.y -= dot(windGardenOffset, windGardenOffset) * 0.11;
      `
    )
    .replace(
      "#include <beginnormal_vertex>",
      /* glsl */ `
        #include <beginnormal_vertex>
        objectNormal.xz -= normalize(uWindDirection) * windWeight * 0.16 * ${stiffness.toFixed(4)};
        objectNormal = normalize(objectNormal);
      `
    )
}

export function createWindGardenStandardMaterial(options: {
  color: string
  roughness: number
  metalness?: number
  vertexColors?: boolean
  side?: Side
  wind?: { uniforms: WorldShaderUniforms; stiffness: number }
  fogUniforms: WorldShaderUniforms
  emissive?: string
  emissiveIntensity?: number
}): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: options.color,
    roughness: options.roughness,
    metalness: options.metalness ?? 0,
    vertexColors: options.vertexColors ?? false,
    side: options.side,
    emissive: options.emissive,
    emissiveIntensity: options.emissiveIntensity ?? 0
  })
  material.onBeforeCompile = (shader) => {
    injectUniforms(shader, options.fogUniforms)
    let vertex = injectHeightFogVertex(shader.vertexShader)
    if (options.wind) {
      vertex = injectWindVertex(vertex, options.wind.stiffness)
    }
    shader.vertexShader = vertex
    shader.fragmentShader = injectHeightFogFragment(shader.fragmentShader)
  }
  material.customProgramCacheKey = () =>
    `wind-garden-standard:${options.wind?.stiffness ?? "still"}:v3`
  return material
}

export function createWindGardenDepthMaterial(
  uniforms: WorldShaderUniforms,
  stiffness: number
): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
  material.onBeforeCompile = (shader) => {
    injectUniforms(shader, uniforms)
    shader.vertexShader = injectWindVertex(shader.vertexShader, stiffness)
  }
  material.customProgramCacheKey = () =>
    `wind-garden-depth:${stiffness.toFixed(4)}:v3`
  return material
}

import {
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  TubeGeometry,
  Vector3,
} from "three"
import type { TerrainClearance } from "./model"

const DEFAULT_WORLD_WIDTH = 96
const DEFAULT_WORLD_DEPTH = 80

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1
  const progress = clamp01((value - edge0) / (edge1 - edge0))
  return progress * progress * (3 - 2 * progress)
}

function lerp(left: number, right: number, amount: number): number {
  return left + (right - left) * amount
}

export interface FoliageTransform {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly rotation: number
  readonly scale: number
}

export interface TerrainSamplerOptions {
  readonly clearances?: readonly TerrainClearance[]
}

export interface WindGardenTerrainSample {
  readonly height: number
  /** Normalized gradient magnitude, where 0 is flat and 1 is a steep bank. */
  readonly slope: number
  readonly meadow: number
  readonly forest: number
  readonly path: number
  readonly wetness: number
  readonly siteClearance: number
  readonly panelClearance: number
}

export interface WindGardenTerrainGeometryOptions extends TerrainSamplerOptions {
  readonly width?: number
  readonly depth?: number
  readonly segmentsX?: number
  readonly segmentsZ?: number
  readonly skirtDepth?: number
}

export interface GrassTransform extends FoliageTransform {
  readonly patchIndex: number
  readonly phase: number
  readonly stiffness: number
  readonly tint: number
}

export interface GrassScatterOptions extends TerrainSamplerOptions {
  readonly count: number
  readonly seed?: number
  readonly width?: number
  readonly depth?: number
  readonly patchColumns?: number
  readonly patchRows?: number
}

export interface GrassPatch {
  readonly index: number
  readonly column: number
  readonly row: number
  readonly bounds: readonly [minX: number, minZ: number, maxX: number, maxZ: number]
  readonly transforms: readonly GrassTransform[]
}

export type TreeArchetype = "canopy" | "garden" | "ridge"

export interface TreeTransform extends FoliageTransform {
  readonly archetype: TreeArchetype
  readonly phase: number
  readonly stiffness: number
  readonly tint: number
}

export interface TreeScatterOptions extends TerrainSamplerOptions {
  readonly count: number
  readonly seed?: number
  readonly width?: number
  readonly depth?: number
}

export interface TreeArchetypeGeometry {
  readonly trunk: BufferGeometry
  readonly canopy: BufferGeometry
  readonly trunkHeight: number
}

export interface DistantRidgeGeometryOptions {
  readonly width?: number
  readonly segments?: number
  readonly height?: number
  readonly layer?: number
}

function mulberry32(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value += 0x6d2b79f5
    let result = value
    result = Math.imul(result ^ (result >>> 15), result | 1)
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61)
    return ((result ^ (result >>> 14)) >>> 0) / 4_294_967_296
  }
}

export function creekCenterAt(z: number): number {
  return Math.sin(z * 0.096) * 1.9 + Math.sin(z * 0.037 + 0.8) * 0.82
}

function pathCenterAt(z: number): number {
  const approach = smoothstep(-4, 36, z)
  return -6.2 * approach + Math.sin(z * 0.083 + 0.4) * 0.75
}

function clearanceAt(
  x: number,
  z: number,
  clearance: TerrainClearance
): number {
  const distance = Math.hypot(x - clearance.center[0], z - clearance.center[1])
  return 1 - smoothstep(clearance.radius, clearance.radius + clearance.feather, distance)
}

function terrainHeightInternal(
  x: number,
  z: number,
  options: TerrainSamplerOptions
): number {
  const radial = Math.hypot(x / (DEFAULT_WORLD_WIDTH * 0.5), z / (DEFAULT_WORLD_DEPTH * 0.5))
  const rim = smoothstep(0.3, 1.14, radial) * 3.45
  const rearRise = smoothstep(-14, 38, z) * 1.82
  const foregroundShoulders =
    smoothstep(7, 34, z) * smoothstep(4, 31, Math.abs(x)) * 1.48
  const distantFold = Math.exp(-((z - 18) * (z - 18)) / 310) *
    (0.22 + Math.sin(x * 0.083 + 0.7) * 0.2)
  const broadLandform =
    Math.sin(x * 0.048 + z * 0.027) * 1.08 +
    Math.cos(z * 0.057 - x * 0.018) * 0.82 +
    Math.sin((x + z) * 0.031 + 1.4) * 0.46
  const warpedX = x + Math.sin(z * 0.067) * 3.2
  const warpedZ = z + Math.sin(x * 0.052 - 0.7) * 2.6
  const landformDetail =
    Math.sin(warpedX * 0.145 + warpedZ * 0.058) * 0.085 +
    Math.sin(warpedZ * 0.131 - warpedX * 0.039 + 1.1) * 0.055
  const creekDistance = x - creekCenterAt(z)
  const creekCut = Math.exp(-(creekDistance * creekDistance) / 9.6) * 0.46
  let height =
    -1.02 + rim + rearRise + foregroundShoulders + distantFold + broadLandform + landformDetail - creekCut

  let combinedInfluence = 0
  let targetWeight = 0
  let weightedTarget = 0
  for (const clearance of options.clearances ?? []) {
    const influence = clearanceAt(x, z, clearance)
    combinedInfluence = 1 - (1 - combinedInfluence) * (1 - influence)
    targetWeight += influence
    weightedTarget += clearance.targetHeight * influence
  }
  if (targetWeight > 0) {
    height = lerp(height, weightedTarget / targetWeight, combinedInfluence)
  }
  return height
}

export function terrainHeightAt(
  x: number,
  z: number,
  options: TerrainSamplerOptions = {}
): number {
  return terrainHeightInternal(x, z, options)
}

export function sampleWindGardenTerrain(
  x: number,
  z: number,
  options: TerrainSamplerOptions = {}
): WindGardenTerrainSample {
  const height = terrainHeightInternal(x, z, options)
  const epsilon = 0.24
  const dx =
    (terrainHeightInternal(x + epsilon, z, options) -
      terrainHeightInternal(x - epsilon, z, options)) /
    (epsilon * 2)
  const dz =
    (terrainHeightInternal(x, z + epsilon, options) -
      terrainHeightInternal(x, z - epsilon, options)) /
    (epsilon * 2)
  const slope = clamp01(Math.hypot(dx, dz) / 1.18)
  const creekDistance = Math.abs(x - creekCenterAt(z))
  const wetness = 1 - smoothstep(1.3, 4.8, creekDistance)
  const pathDistance = Math.abs(x - pathCenterAt(z))
  const path = (1 - smoothstep(1.15, 2.65, pathDistance)) * (1 - wetness)
  let siteClearance = 0
  let panelClearance = 0

  for (const clearance of options.clearances ?? []) {
    const influence = clearanceAt(x, z, clearance)
    if (clearance.kind === "site") siteClearance = Math.max(siteClearance, influence)
    else panelClearance = Math.max(panelClearance, influence)
  }

  const radial = Math.hypot(x / (DEFAULT_WORLD_WIDTH * 0.5), z / (DEFAULT_WORLD_DEPTH * 0.5))
  const forestEdge = smoothstep(0.16, 0.78, radial)
  const lateralDensity = 0.58 + smoothstep(8, 29, Math.abs(x)) * 0.42
  const rearDensity = 0.78 + smoothstep(-4, 28, z) * 0.22
  const totalClearance = Math.max(siteClearance, panelClearance)
  const forest = clamp01(
    forestEdge *
      lateralDensity *
      rearDensity *
      (1 - path) *
      (1 - wetness) *
      (1 - totalClearance)
  )
  const meadow = clamp01(
    (1 - smoothstep(0.38, 0.94, slope)) *
      (1 - forest * 0.48) *
      (1 - wetness) *
      (1 - path * 0.74) *
      (1 - panelClearance) *
      (1 - siteClearance * 0.56)
  )

  return {
    height,
    slope,
    meadow,
    forest,
    path,
    wetness,
    siteClearance,
    panelClearance
  }
}

function terrainColor(
  sample: WindGardenTerrainSample,
  target: Color,
  x: number,
  z: number
): Color {
  const earth = new Color("#687765")
  const meadow = new Color("#6f9874")
  const forest = new Color("#426b58")
  const path = new Color("#827c68")
  const wet = new Color("#345f5b")
  const sunwardRise = clamp01(0.5 + Math.sin(x * 0.075 + z * 0.039) * 0.32)
  const meadowGrain =
    Math.sin(x * 0.37 + z * 0.16) * 0.5 +
    Math.sin(z * 0.23 - x * 0.11 + 1.7) * 0.5
  target.copy(earth)
  target.lerp(meadow, sample.meadow * (0.78 + sunwardRise * 0.12))
  target.lerp(forest, sample.forest * 0.72)
  target.lerp(path, sample.path * 0.86)
  target.lerp(wet, sample.wetness * 0.68)
  target.offsetHSL(
    meadowGrain * 0.006,
    sample.meadow * 0.025,
    meadowGrain * 0.018 - sample.slope * 0.045
  )
  return target
}

export function createWindGardenTerrainGeometry(
  options: WindGardenTerrainGeometryOptions = {}
): BufferGeometry {
  const width = Math.max(8, options.width ?? DEFAULT_WORLD_WIDTH)
  const depth = Math.max(8, options.depth ?? DEFAULT_WORLD_DEPTH)
  const segmentsX = Math.max(2, Math.round(options.segmentsX ?? 96))
  const segmentsZ = Math.max(2, Math.round(options.segmentsZ ?? 80))
  const skirtDepth = Math.max(0, options.skirtDepth ?? 5)
  const positions: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const biomes: number[] = []
  const clearances: number[] = []
  const slopes: number[] = []
  const edges: number[] = []
  const indices: number[] = []
  const color = new Color()

  const addVertex = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    sample: WindGardenTerrainSample,
    edge: number,
    shade = 1
  ): number => {
    positions.push(x, y, z)
    terrainColor(sample, color, x, z).multiplyScalar(shade)
    colors.push(color.r, color.g, color.b)
    uvs.push(u, v)
    biomes.push(sample.meadow, sample.forest, sample.path, sample.wetness)
    clearances.push(sample.siteClearance, sample.panelClearance)
    slopes.push(sample.slope)
    edges.push(edge)
    return positions.length / 3 - 1
  }

  for (let row = 0; row <= segmentsZ; row += 1) {
    const v = row / segmentsZ
    const z = (v - 0.5) * depth
    for (let column = 0; column <= segmentsX; column += 1) {
      const u = column / segmentsX
      const x = (u - 0.5) * width
      const sample = sampleWindGardenTerrain(x, z, options)
      addVertex(x, sample.height, z, u, v, sample, 0)
    }
  }

  const rowStride = segmentsX + 1
  for (let row = 0; row < segmentsZ; row += 1) {
    for (let column = 0; column < segmentsX; column += 1) {
      const topLeft = row * rowStride + column
      const topRight = topLeft + 1
      const bottomLeft = topLeft + rowStride
      const bottomRight = bottomLeft + 1
      indices.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight)
    }
  }

  if (skirtDepth > 0) {
    const addSkirtSegment = (
      ax: number,
      az: number,
      au: number,
      av: number,
      bx: number,
      bz: number,
      bu: number,
      bv: number,
      reverse: boolean
    ): void => {
      const sampleA = sampleWindGardenTerrain(ax, az, options)
      const sampleB = sampleWindGardenTerrain(bx, bz, options)
      const aTop = addVertex(ax, sampleA.height, az, au, av, sampleA, 1, 0.72)
      const bTop = addVertex(bx, sampleB.height, bz, bu, bv, sampleB, 1, 0.72)
      const aBottom = addVertex(ax, sampleA.height - skirtDepth, az, au, av, sampleA, 1, 0.46)
      const bBottom = addVertex(bx, sampleB.height - skirtDepth, bz, bu, bv, sampleB, 1, 0.46)
      if (reverse) indices.push(aTop, bTop, aBottom, bTop, bBottom, aBottom)
      else indices.push(aTop, aBottom, bTop, bTop, aBottom, bBottom)
    }

    for (let column = 0; column < segmentsX; column += 1) {
      const u0 = column / segmentsX
      const u1 = (column + 1) / segmentsX
      const x0 = (u0 - 0.5) * width
      const x1 = (u1 - 0.5) * width
      addSkirtSegment(x0, -depth / 2, u0, 0, x1, -depth / 2, u1, 0, false)
      addSkirtSegment(x0, depth / 2, u0, 1, x1, depth / 2, u1, 1, true)
    }
    for (let row = 0; row < segmentsZ; row += 1) {
      const v0 = row / segmentsZ
      const v1 = (row + 1) / segmentsZ
      const z0 = (v0 - 0.5) * depth
      const z1 = (v1 - 0.5) * depth
      addSkirtSegment(-width / 2, z0, 0, v0, -width / 2, z1, 0, v1, true)
      addSkirtSegment(width / 2, z0, 1, v0, width / 2, z1, 1, v1, false)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute("biome", new Float32BufferAttribute(biomes, 4))
  geometry.setAttribute("clearance", new Float32BufferAttribute(clearances, 2))
  geometry.setAttribute("slope", new Float32BufferAttribute(slopes, 1))
  geometry.setAttribute("edge", new Float32BufferAttribute(edges, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

export interface CreekGeometryOptions extends TerrainSamplerOptions {
  readonly length?: number
  readonly segments?: number
  readonly halfWidth?: number
}

export function createCreekGeometry(options: CreekGeometryOptions = {}): BufferGeometry {
  const length = Math.max(4, options.length ?? DEFAULT_WORLD_DEPTH)
  const segments = Math.max(2, Math.round(options.segments ?? 160))
  const halfWidth = Math.max(0.25, options.halfWidth ?? 1.34)
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const startZ = -length / 2

  const crossSegments = 6
  for (let index = 0; index <= segments; index += 1) {
    const progress = index / segments
    const z = startZ + progress * length
    const x = creekCenterAt(z)
    const tangent = creekCenterAt(z + 0.05) - creekCenterAt(z - 0.05)
    const inverseLength = 1 / Math.hypot(1, tangent)
    const normalX = inverseLength
    const normalZ = -tangent * inverseLength
    const foregroundWidth = smoothstep(0.52, 1, progress) * 0.62
    const width = halfWidth * (0.88 + foregroundWidth + Math.sin(progress * Math.PI * 3) * 0.08)
    const centerHeight = terrainHeightAt(x, z, options) + 0.21

    for (let cross = 0; cross <= crossSegments; cross += 1) {
      const across = cross / crossSegments
      const offsetAcross = (across * 2 - 1) * width
      const sampleX = x + normalX * offsetAcross
      const sampleZ = z + normalZ * offsetAcross
      const edgeLift = Math.pow(Math.abs(across * 2 - 1), 3) * 0.035
      positions.push(sampleX, centerHeight + edgeLift, sampleZ)
      uvs.push(across, progress)
    }

    if (index < segments) {
      const stride = crossSegments + 1
      const offset = index * stride
      for (let cross = 0; cross < crossSegments; cross += 1) {
        const topLeft = offset + cross
        const topRight = topLeft + 1
        const bottomLeft = topLeft + stride
        const bottomRight = bottomLeft + 1
        indices.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight)
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

export function createFoldedGrassGeometry(): BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const windWeights: number[] = []
  const bladePhases: number[] = []
  const indices: number[] = []
  // Small curved wisps break the terrain silhouette without turning the
  // meadow into a field of individually legible game-asset blades.
  const bladeCount = 9

  for (let bladeIndex = 0; bladeIndex < bladeCount; bladeIndex += 1) {
    const progress = (bladeIndex + 0.5) / bladeCount
    const angle = bladeIndex * 2.399963229728653 + 0.31
    const radius = Math.sqrt(progress) * 0.36
    const baseX = Math.cos(angle) * radius
    const baseZ = Math.sin(angle) * radius
    const height = 0.3 + ((bladeIndex * 47) % 11) / 11 * 0.24
    const width = 0.007 + ((bladeIndex * 29) % 7) / 7 * 0.009
    const facing = angle * 1.71 + bladeIndex * 0.37
    const widthX = Math.cos(facing)
    const widthZ = Math.sin(facing)
    const leanDirection = angle + 0.72 + Math.sin(bladeIndex * 1.17) * 0.44
    const leanAmount = 0.045 + ((bladeIndex * 19) % 5) * 0.015
    const leanX = Math.cos(leanDirection) * leanAmount
    const leanZ = Math.sin(leanDirection) * leanAmount
    const lowX = baseX + leanX * 0.2
    const lowZ = baseZ + leanZ * 0.2
    const midX = baseX + leanX * 0.58
    const midZ = baseZ + leanZ * 0.58
    const tipX = baseX + leanX
    const tipZ = baseZ + leanZ
    const offset = positions.length / 3

    positions.push(
      baseX - widthX * width, 0, baseZ - widthZ * width,
      baseX + widthX * width, 0, baseZ + widthZ * width,
      lowX - widthX * width * 0.86, height * 0.28, lowZ - widthZ * width * 0.86,
      lowX + widthX * width * 0.86, height * 0.28, lowZ + widthZ * width * 0.86,
      midX - widthX * width * 0.52, height * 0.66, midZ - widthZ * width * 0.52,
      midX + widthX * width * 0.52, height * 0.66, midZ + widthZ * width * 0.52,
      tipX, height, tipZ
    )
    uvs.push(0, 0, 1, 0, 0, 0.28, 1, 0.28, 0, 0.66, 1, 0.66, 0.5, 1)
    windWeights.push(0, 0, 0.2, 0.2, 0.64, 0.64, 1)
    const phase = bladeIndex / bladeCount
    bladePhases.push(phase, phase, phase, phase, phase, phase, phase)
    const bladeShade = 0.91 + ((bladeIndex * 31) % 9) / 9 * 0.14
    colors.push(
      bladeShade * 0.82, bladeShade * 0.88, bladeShade * 0.76,
      bladeShade * 0.82, bladeShade * 0.88, bladeShade * 0.76,
      bladeShade * 0.9, bladeShade * 0.95, bladeShade * 0.84,
      bladeShade * 0.9, bladeShade * 0.95, bladeShade * 0.84,
      bladeShade * 0.94, bladeShade, bladeShade * 0.86,
      bladeShade * 0.94, bladeShade, bladeShade * 0.86,
      bladeShade, Math.min(1.08, bladeShade * 1.04), bladeShade * 0.9
    )
    indices.push(
      offset, offset + 1, offset + 2,
      offset + 1, offset + 3, offset + 2,
      offset + 2, offset + 3, offset + 4,
      offset + 3, offset + 5, offset + 4,
      offset + 4, offset + 5, offset + 6
    )
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute("windWeight", new Float32BufferAttribute(windWeights, 1))
  geometry.setAttribute("bladePhase", new Float32BufferAttribute(bladePhases, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function patchIndexAt(
  x: number,
  z: number,
  width: number,
  depth: number,
  columns: number,
  rows: number
): number {
  const column = Math.min(columns - 1, Math.max(0, Math.floor(((x + width / 2) / width) * columns)))
  const row = Math.min(rows - 1, Math.max(0, Math.floor(((z + depth / 2) / depth) * rows)))
  return row * columns + column
}

export function createGrassTransforms(options: GrassScatterOptions): readonly GrassTransform[] {
  const count = Math.max(0, Math.round(options.count))
  if (count === 0) return Object.freeze([])
  const width = Math.max(8, options.width ?? DEFAULT_WORLD_WIDTH)
  const depth = Math.max(8, options.depth ?? DEFAULT_WORLD_DEPTH)
  const columns = Math.max(1, Math.round(options.patchColumns ?? 3))
  const rows = Math.max(1, Math.round(options.patchRows ?? 2))
  const random = mulberry32(options.seed ?? 0x77696e64)
  const transforms: GrassTransform[] = []
  const maxAttempts = Math.max(256, count * 80)

  for (let attempt = 0; attempt < maxAttempts && transforms.length < count; attempt += 1) {
    const x = (random() - 0.5) * width * 0.94
    const z = (random() - 0.5) * depth * 0.94
    const sample = sampleWindGardenTerrain(x, z, options)
    if (
      sample.meadow < 0.1 ||
      sample.wetness > 0.2 ||
      sample.panelClearance > 0.04 ||
      sample.siteClearance > 0.96
    ) continue
    const massField =
      Math.sin(x * 0.17 + Math.sin(z * 0.061) * 2.2) * 0.55 +
      Math.sin(z * 0.13 - x * 0.047 + 1.4) * 0.45
    const mass = smoothstep(-0.34, 0.52, massField)
    const foreground = smoothstep(7, 27, z) * (0.45 + smoothstep(5, 31, Math.abs(x)) * 0.55)
    const density = sample.meadow * (0.16 + mass * 0.84) * (0.72 + foreground * 0.42)
    if (random() > 0.06 + density * 0.94) continue
    const scale = (0.68 + random() * 0.62) * (0.92 + foreground * 0.18)
    transforms.push(
      Object.freeze({
        x,
        y: sample.height + 0.018,
        z,
        rotation: random() * Math.PI * 2,
        scale,
        patchIndex: patchIndexAt(x, z, width, depth, columns, rows),
        phase: random() * Math.PI * 2,
        stiffness: 0.72 + random() * 0.24,
        tint: random()
      })
    )
  }

  return Object.freeze(transforms)
}

export function createGrassPatches(options: GrassScatterOptions): readonly GrassPatch[] {
  const width = Math.max(8, options.width ?? DEFAULT_WORLD_WIDTH)
  const depth = Math.max(8, options.depth ?? DEFAULT_WORLD_DEPTH)
  const columns = Math.max(1, Math.round(options.patchColumns ?? 3))
  const rows = Math.max(1, Math.round(options.patchRows ?? 2))
  const transforms = createGrassTransforms({ ...options, width, depth, patchColumns: columns, patchRows: rows })
  const grouped = Array.from({ length: columns * rows }, () => [] as GrassTransform[])
  for (const transform of transforms) grouped[transform.patchIndex]?.push(transform)
  const patchWidth = width / columns
  const patchDepth = depth / rows

  return Object.freeze(
    grouped.map((members, index) => {
      const column = index % columns
      const row = Math.floor(index / columns)
      return Object.freeze({
        index,
        column,
        row,
        bounds: Object.freeze([
          -width / 2 + column * patchWidth,
          -depth / 2 + row * patchDepth,
          -width / 2 + (column + 1) * patchWidth,
          -depth / 2 + (row + 1) * patchDepth
        ]) as GrassPatch["bounds"],
        transforms: Object.freeze(members)
      })
    })
  )
}

interface TreeArchetypeSpec {
  trunkHeight: number
  trunkRadius: number
  crownBase: number
  crownHeight: number
  crownRadius: readonly [x: number, z: number]
  crownPhase: number
  lean: number
}

const TREE_ARCHETYPES: Readonly<Record<TreeArchetype, TreeArchetypeSpec>> = {
  canopy: {
    trunkHeight: 2.2,
    trunkRadius: 0.14,
    crownBase: 1.52,
    crownHeight: 1.92,
    crownRadius: [1.74, 1.3],
    crownPhase: 0.7,
    lean: 0.14
  },
  garden: {
    trunkHeight: 1.82,
    trunkRadius: 0.11,
    crownBase: 1.12,
    crownHeight: 2.42,
    crownRadius: [1.02, 0.9],
    crownPhase: 2.1,
    lean: 0.1
  },
  ridge: {
    trunkHeight: 2.72,
    trunkRadius: 0.13,
    crownBase: 1.62,
    crownHeight: 2.24,
    crownRadius: [1.52, 0.82],
    crownPhase: 4.4,
    lean: 0.11
  }
}

function createSweptCrownGeometry(
  archetype: TreeArchetype,
  spec: TreeArchetypeSpec
): BufferGeometry {
  type CrownCluster = readonly [
    x: number,
    y: number,
    z: number,
    radiusX: number,
    radiusY: number,
    radiusZ: number
  ]
  const clusters: Readonly<Record<TreeArchetype, readonly CrownCluster[]>> = {
    canopy: [
      [-0.64, 0.47, -0.08, 0.38, 0.17, 0.42],
      [-0.31, 0.61, 0.12, 0.4, 0.19, 0.4],
      [0.08, 0.57, -0.12, 0.39, 0.18, 0.42],
      [0.45, 0.52, 0.12, 0.4, 0.17, 0.38],
      [0.68, 0.36, -0.05, 0.3, 0.14, 0.34],
      [-0.5, 0.31, 0.18, 0.3, 0.13, 0.3],
      [0.12, 0.3, 0.16, 0.33, 0.14, 0.35]
    ],
    garden: [
      [-0.58, 0.34, 0.02, 0.31, 0.19, 0.34],
      [0.58, 0.34, -0.02, 0.31, 0.19, 0.34],
      [0, 0.78, 0, 0.34, 0.2, 0.36],
      [-0.29, 0.63, 0.14, 0.22, 0.15, 0.25],
      [0.3, 0.61, -0.14, 0.22, 0.15, 0.25]
    ],
    ridge: [
      [-0.55, 0.43, 0.06, 0.34, 0.14, 0.34],
      [-0.2, 0.56, -0.09, 0.36, 0.15, 0.35],
      [0.2, 0.59, 0.07, 0.38, 0.14, 0.34],
      [0.57, 0.51, -0.05, 0.34, 0.12, 0.31],
      [0.84, 0.4, 0.08, 0.23, 0.1, 0.24]
    ]
  }
  const crownClusters = clusters[archetype]
  const clusterCount = crownClusters.length
  const latitudeSegments = 10
  const longitudeSegments = 16
  const positions: number[] = []
  const colors: number[] = []
  const windWeights: number[] = []
  const branchPhases: number[] = []
  const indices: number[] = []

  for (let cluster = 0; cluster < clusterCount; cluster += 1) {
    const definition = crownClusters[cluster]
    if (!definition) continue
    const [clusterX, clusterY, clusterZ, clusterRadiusX, clusterRadiusY, clusterRadiusZ] = definition
    const centerX = clusterX * spec.crownRadius[0]
    const centerZ = clusterZ * spec.crownRadius[1]
    const centerY = spec.crownBase + clusterY * spec.crownHeight
    const radiusX = spec.crownRadius[0] * clusterRadiusX
    const radiusY = spec.crownHeight * clusterRadiusY
    const radiusZ = spec.crownRadius[1] * clusterRadiusZ
    const offset = positions.length / 3

    for (let latitude = 0; latitude <= latitudeSegments; latitude += 1) {
      const v = latitude / latitudeSegments
      const polar = v * Math.PI
      const sinPolar = Math.sin(polar)
      const cosPolar = Math.cos(polar)
      for (let longitude = 0; longitude <= longitudeSegments; longitude += 1) {
        const u = longitude / longitudeSegments
        const longitudeAngle = u * Math.PI * 2
        const contour =
          1 +
          Math.sin(longitudeAngle * 3 + cluster * 1.21) * 0.055 * sinPolar +
          Math.sin(polar * 4 + cluster * 0.77) * 0.035
        const lowerTuck = 0.88 + v * 0.12
        const x = centerX + Math.cos(longitudeAngle) * sinPolar * radiusX * contour
        const y = centerY + cosPolar * radiusY + Math.sin(longitudeAngle * 2 + cluster) * 0.025 * sinPolar
        const z = centerZ + Math.sin(longitudeAngle) * sinPolar * radiusZ * contour * lowerTuck
        positions.push(x, y, z)
        const heightTone = 0.82 + (1 - v) * 0.1
        const contourTint = 0.95 + Math.sin(cluster * 1.7 + u * 5.0) * 0.035
        colors.push(heightTone * contourTint, heightTone, heightTone * 0.965)
        windWeights.push(0.24 + Math.max(0, (y - spec.crownBase) / spec.crownHeight) * 0.72)
        branchPhases.push(cluster / clusterCount + u * 0.08)
      }
    }
    const rowWidth = longitudeSegments + 1
    for (let latitude = 0; latitude < latitudeSegments; latitude += 1) {
      for (let longitude = 0; longitude < longitudeSegments; longitude += 1) {
        const start = offset + latitude * rowWidth + longitude
        indices.push(start, start + rowWidth, start + 1, start + 1, start + rowWidth, start + rowWidth + 1)
      }
    }
  }
  const canopy = new BufferGeometry()
  canopy.setAttribute("position", new Float32BufferAttribute(positions, 3))
  canopy.setAttribute("color", new Float32BufferAttribute(colors, 3))
  canopy.setAttribute("windWeight", new Float32BufferAttribute(windWeights, 1))
  canopy.setAttribute("branchPhase", new Float32BufferAttribute(branchPhases, 1))
  canopy.setIndex(indices)
  canopy.computeVertexNormals()
  canopy.computeBoundingBox()
  canopy.computeBoundingSphere()
  return canopy
}

function createBranchingTrunkGeometry(spec: TreeArchetypeSpec): BufferGeometry {
  const sources: TubeGeometry[] = []
  sources.push(
    new TubeGeometry(
      new CatmullRomCurve3([
        new Vector3(0, 0, 0),
        new Vector3(spec.lean * 0.18, spec.trunkHeight * 0.34, 0.015),
        new Vector3(-spec.lean * 0.22, spec.trunkHeight * 0.68, spec.lean * 0.12),
        new Vector3(spec.lean * 0.42, spec.trunkHeight, 0)
      ]),
      9,
      spec.trunkRadius,
      8,
      false
    )
  )
  for (let branch = 0; branch < 5; branch += 1) {
    const azimuth = branch * 2.399963229728653 + spec.crownPhase
    const rootY = spec.trunkHeight * (0.5 + branch * 0.065)
    const reach = spec.crownRadius[0] * (0.28 + (branch % 3) * 0.055)
    const end = new Vector3(
      Math.cos(azimuth) * reach,
      spec.crownBase + spec.crownHeight * (0.38 + (branch % 2) * 0.08),
      Math.sin(azimuth) * reach * (spec.crownRadius[1] / spec.crownRadius[0])
    )
    sources.push(
      new TubeGeometry(
        new CatmullRomCurve3([
          new Vector3(0, rootY, 0),
          new Vector3(end.x * 0.36, rootY + spec.crownHeight * 0.12, end.z * 0.36),
          end
        ]),
        5,
        spec.trunkRadius * 0.44,
        7,
        false
      )
    )
  }

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (const source of sources) {
    const offset = positions.length / 3
    const sourcePosition = source.getAttribute("position")
    const sourceNormal = source.getAttribute("normal")
    const sourceUv = source.getAttribute("uv")
    for (let index = 0; index < sourcePosition.count; index += 1) {
      positions.push(sourcePosition.getX(index), sourcePosition.getY(index), sourcePosition.getZ(index))
      normals.push(sourceNormal.getX(index), sourceNormal.getY(index), sourceNormal.getZ(index))
      uvs.push(sourceUv.getX(index), sourceUv.getY(index))
    }
    const sourceIndex = source.getIndex()
    if (sourceIndex) {
      for (let index = 0; index < sourceIndex.count; index += 1) {
        indices.push(offset + sourceIndex.getX(index))
      }
    }
    source.dispose()
  }
  const trunk = new BufferGeometry()
  trunk.setAttribute("position", new Float32BufferAttribute(positions, 3))
  trunk.setAttribute("normal", new Float32BufferAttribute(normals, 3))
  trunk.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  trunk.setIndex(indices)
  trunk.computeBoundingBox()
  trunk.computeBoundingSphere()
  return trunk
}

export function createTreeArchetypeGeometry(
  archetype: TreeArchetype = "canopy"
): TreeArchetypeGeometry {
  const spec = TREE_ARCHETYPES[archetype]
  const trunk = createBranchingTrunkGeometry(spec)
  const trunkPositions = trunk.getAttribute("position")
  const trunkWindWeights = new Float32Array(trunkPositions.count)
  for (let index = 0; index < trunkPositions.count; index += 1) {
    trunkWindWeights[index] = clamp01(trunkPositions.getY(index) / spec.trunkHeight) * 0.08
  }
  trunk.setAttribute("windWeight", new Float32BufferAttribute(trunkWindWeights, 1))

  const canopy = createSweptCrownGeometry(archetype, spec)
  trunk.computeBoundingBox()
  trunk.computeBoundingSphere()
  return { trunk, canopy, trunkHeight: spec.trunkHeight }
}

export function createTreeTransforms(options: TreeScatterOptions): readonly TreeTransform[] {
  const count = Math.max(0, Math.round(options.count))
  if (count === 0) return Object.freeze([])
  const width = Math.max(8, options.width ?? DEFAULT_WORLD_WIDTH)
  const depth = Math.max(8, options.depth ?? DEFAULT_WORLD_DEPTH)
  const random = mulberry32(options.seed ?? 0x63616e6f)
  const transforms: TreeTransform[] = []
  const archetypes: readonly TreeArchetype[] = ["canopy", "canopy", "garden", "ridge"]
  const maxAttempts = Math.max(256, count * 120)

  for (let attempt = 0; attempt < maxAttempts && transforms.length < count; attempt += 1) {
    const x = (random() - 0.5) * width * 0.94
    const z = (random() - 0.5) * depth * 0.94
    const sample = sampleWindGardenTerrain(x, z, options)
    if (sample.forest < 0.1 || sample.slope > 0.88 || sample.path > 0.08) continue
    if (Math.abs(x - creekCenterAt(z)) < 4.6) continue
    if (sample.siteClearance > 0.02 || sample.panelClearance > 0.02) continue
    const groveField =
      Math.sin(x * 0.098 + z * 0.044) * 0.5 +
      Math.sin(z * 0.151 - x * 0.036 + 0.8) * 0.5
    const groveMass = smoothstep(-0.26, 0.48, groveField)
    if (random() > 0.08 + sample.forest * (0.46 + groveMass * 0.46)) continue
    const archetype = archetypes[Math.floor(random() * archetypes.length)] ?? "canopy"
    transforms.push(
      Object.freeze({
        x,
        y: sample.height + 0.018,
        z,
        rotation: archetype === "ridge" ? 0.36 + (random() - 0.5) * 0.28 : random() * Math.PI * 2,
        scale: 0.36 + random() * 0.52,
        archetype,
        phase: random() * Math.PI * 2,
        stiffness: archetype === "ridge" ? 0.9 : 0.76 + random() * 0.18,
        tint: random()
      })
    )
  }

  return Object.freeze(transforms)
}

export function createDistantRidgeGeometry(
  options: DistantRidgeGeometryOptions = {}
): BufferGeometry {
  const width = Math.max(24, options.width ?? 112)
  const segments = Math.max(12, Math.round(options.segments ?? 96))
  const height = Math.max(1, options.height ?? 5.8)
  const layer = options.layer ?? 0
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (let segment = 0; segment <= segments; segment += 1) {
    const progress = segment / segments
    const x = (progress - 0.5) * width
    const broad = Math.sin(progress * Math.PI * (1.6 + layer * 0.12) + layer * 1.7) * 0.32
    const folded = Math.sin(progress * Math.PI * 5.2 + layer * 2.3) * 0.16
    const detail = Math.sin(progress * Math.PI * 13.0 - layer * 0.9) * 0.06
    const top = 0.9 + height * (0.45 + broad + folded + detail)
    positions.push(x, -5.5, 0, x, top, 0)
    uvs.push(progress, 0, progress, 1)
    if (segment < segments) {
      const offset = segment * 2
      indices.push(offset, offset + 2, offset + 1, offset + 1, offset + 2, offset + 3)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

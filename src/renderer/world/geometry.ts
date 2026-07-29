import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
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

export type GroveTransform = FoliageTransform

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

/** @deprecated Use creekCenterAt. */
export function waterCenterAt(z: number): number {
  return creekCenterAt(z)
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
  const rim = smoothstep(0.22, 1.08, radial) * 8.4
  const broadLandform =
    Math.sin(x * 0.082 + z * 0.041) * 0.52 +
    Math.cos(z * 0.104 - x * 0.028) * 0.38
  const warpedX = x + Math.sin(z * 0.067) * 3.2
  const warpedZ = z + Math.sin(x * 0.052 - 0.7) * 2.6
  const landformDetail =
    Math.sin(warpedX * 0.19 + warpedZ * 0.071) * 0.16 +
    Math.sin(warpedZ * 0.173 - warpedX * 0.047 + 1.1) * 0.11
  const creekDistance = x - creekCenterAt(z)
  const creekCut = Math.exp(-(creekDistance * creekDistance) / 5.7) * 1.38
  let height = -0.86 + rim + broadLandform + landformDetail - creekCut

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
  const forestEdge = smoothstep(0.47, 0.9, radial)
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
    (1 - smoothstep(0.24, 0.72, slope)) *
      (1 - forest * 0.82) *
      (1 - wetness) *
      (1 - path * 0.92) *
      (1 - panelClearance) *
      (1 - siteClearance * 0.8)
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

function terrainColor(sample: WindGardenTerrainSample, target: Color): Color {
  const earth = new Color("#82765b")
  const meadow = new Color("#78926b")
  const forest = new Color("#4e6b50")
  const path = new Color("#9a896d")
  const wet = new Color("#406461")
  target.copy(earth)
  target.lerp(meadow, sample.meadow * 0.76)
  target.lerp(forest, sample.forest * 0.78)
  target.lerp(path, sample.path * 0.86)
  target.lerp(wet, sample.wetness * 0.72)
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
    terrainColor(sample, color).multiplyScalar(shade)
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

  for (let index = 0; index <= segments; index += 1) {
    const progress = index / segments
    const z = startZ + progress * length
    const x = creekCenterAt(z)
    const tangent = creekCenterAt(z + 0.05) - creekCenterAt(z - 0.05)
    const inverseLength = 1 / Math.hypot(1, tangent)
    const normalX = inverseLength
    const normalZ = -tangent * inverseLength
    const width = halfWidth * (0.92 + Math.sin(progress * Math.PI * 3) * 0.08)
    const leftX = x - normalX * width
    const leftZ = z - normalZ * width
    const rightX = x + normalX * width
    const rightZ = z + normalZ * width
    const centerHeight = terrainHeightAt(x, z, options) + 0.075

    positions.push(leftX, centerHeight, leftZ, rightX, centerHeight, rightZ)
    uvs.push(0, progress, 1, progress)

    if (index < segments) {
      const offset = index * 2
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

export function createFoldedGrassGeometry(): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const windWeights: number[] = []
  const bladePhases: number[] = []
  const indices: number[] = []
  const heights = [0.74, 0.92, 0.82]
  const widths = [0.082, 0.067, 0.075]

  heights.forEach((height, bladeIndex) => {
    const angle = bladeIndex * 2.094 + 0.28
    const width = widths[bladeIndex] ?? 0.075
    const widthX = Math.cos(angle)
    const widthZ = Math.sin(angle)
    const foldX = -widthZ
    const foldZ = widthX
    const baseOffset = (bladeIndex - 1) * 0.035
    const baseX = foldX * baseOffset
    const baseZ = foldZ * baseOffset
    const leanX = Math.cos(angle + 0.73) * 0.16
    const leanZ = Math.sin(angle + 0.73) * 0.16
    const midX = baseX + leanX * 0.5
    const midZ = baseZ + leanZ * 0.5
    const tipX = baseX + leanX
    const tipZ = baseZ + leanZ
    const fold = 0.024
    const offset = positions.length / 3

    positions.push(
      baseX - widthX * width, 0, baseZ - widthZ * width,
      baseX + foldX * fold, 0.015, baseZ + foldZ * fold,
      baseX + widthX * width, 0, baseZ + widthZ * width,
      midX - widthX * width * 0.48, height * 0.62, midZ - widthZ * width * 0.48,
      midX + foldX * fold * 0.55, height * 0.64, midZ + foldZ * fold * 0.55,
      midX + widthX * width * 0.48, height * 0.62, midZ + widthZ * width * 0.48,
      tipX, height, tipZ
    )
    uvs.push(0, 0, 0.5, 0, 1, 0, 0, 0.62, 0.5, 0.64, 1, 0.62, 0.5, 1)
    windWeights.push(0, 0, 0, 0.62, 0.64, 0.62, 1)
    const phase = bladeIndex / heights.length
    bladePhases.push(phase, phase, phase, phase, phase, phase, phase)
    indices.push(
      offset, offset + 1, offset + 3,
      offset + 1, offset + 4, offset + 3,
      offset + 1, offset + 2, offset + 4,
      offset + 2, offset + 5, offset + 4,
      offset + 3, offset + 4, offset + 6,
      offset + 4, offset + 5, offset + 6
    )
  })

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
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
    if (sample.meadow < 0.2 || sample.wetness > 0.12 || sample.panelClearance > 0.04) continue
    if (random() > 0.28 + sample.meadow * 0.72) continue
    const scale = 0.66 + random() * 0.68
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
  lobes: readonly {
    readonly offset: readonly [number, number, number]
    readonly scale: readonly [number, number, number]
  }[]
}

const TREE_ARCHETYPES: Readonly<Record<TreeArchetype, TreeArchetypeSpec>> = {
  canopy: {
    trunkHeight: 2.4,
    trunkRadius: 0.18,
    lobes: [
      { offset: [0, 2.7, 0], scale: [1.05, 1.25, 0.96] },
      { offset: [-0.55, 2.55, 0.12], scale: [0.72, 0.88, 0.7] },
      { offset: [0.52, 2.66, -0.18], scale: [0.78, 0.94, 0.73] },
      { offset: [0.08, 3.32, 0.05], scale: [0.72, 0.82, 0.68] }
    ]
  },
  garden: {
    trunkHeight: 1.55,
    trunkRadius: 0.14,
    lobes: [
      { offset: [0, 1.86, 0], scale: [0.82, 0.96, 0.78] },
      { offset: [-0.38, 1.78, 0.08], scale: [0.56, 0.66, 0.54] },
      { offset: [0.4, 1.88, -0.1], scale: [0.58, 0.7, 0.56] }
    ]
  },
  ridge: {
    trunkHeight: 3.1,
    trunkRadius: 0.2,
    lobes: [
      { offset: [0, 3.48, 0], scale: [0.9, 1.38, 0.86] },
      { offset: [-0.44, 3.25, 0.12], scale: [0.64, 0.98, 0.62] },
      { offset: [0.42, 3.42, -0.1], scale: [0.66, 1.04, 0.64] }
    ]
  }
}

export function createTreeArchetypeGeometry(
  archetype: TreeArchetype = "canopy"
): TreeArchetypeGeometry {
  const spec = TREE_ARCHETYPES[archetype]
  const trunk = new CylinderGeometry(
    spec.trunkRadius * 0.72,
    spec.trunkRadius,
    spec.trunkHeight,
    6,
    2,
    false
  )
  trunk.translate(0, spec.trunkHeight / 2, 0)
  const trunkPositions = trunk.getAttribute("position")
  const trunkWindWeights = new Float32Array(trunkPositions.count)
  for (let index = 0; index < trunkPositions.count; index += 1) {
    trunkWindWeights[index] = clamp01(trunkPositions.getY(index) / spec.trunkHeight) * 0.08
  }
  trunk.setAttribute("windWeight", new Float32BufferAttribute(trunkWindWeights, 1))

  const positions: number[] = []
  const normals: number[] = []
  const windWeights: number[] = []
  const branchPhases: number[] = []
  spec.lobes.forEach((lobe, lobeIndex) => {
    const source = new IcosahedronGeometry(1, 1)
    const position = source.getAttribute("position")
    for (let index = 0; index < position.count; index += 1) {
      const sourceX = position.getX(index)
      const sourceY = position.getY(index)
      const sourceZ = position.getZ(index)
      const x = sourceX * lobe.scale[0] + lobe.offset[0]
      const y = sourceY * lobe.scale[1] + lobe.offset[1]
      const z = sourceZ * lobe.scale[2] + lobe.offset[2]
      const normalX = sourceX / lobe.scale[0]
      const normalY = sourceY / lobe.scale[1]
      const normalZ = sourceZ / lobe.scale[2]
      const inverseNormalLength = 1 / Math.hypot(normalX, normalY, normalZ)
      positions.push(x, y, z)
      normals.push(
        normalX * inverseNormalLength,
        normalY * inverseNormalLength,
        normalZ * inverseNormalLength
      )
      windWeights.push(clamp01((y - spec.trunkHeight * 0.62) / Math.max(0.5, spec.trunkHeight)))
      branchPhases.push(lobeIndex / Math.max(1, spec.lobes.length - 1))
    }
    source.dispose()
  })
  const canopy = new BufferGeometry()
  canopy.setAttribute("position", new Float32BufferAttribute(positions, 3))
  canopy.setAttribute("normal", new Float32BufferAttribute(normals, 3))
  canopy.setAttribute("windWeight", new Float32BufferAttribute(windWeights, 1))
  canopy.setAttribute("branchPhase", new Float32BufferAttribute(branchPhases, 1))
  canopy.computeBoundingBox()
  canopy.computeBoundingSphere()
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
    if (sample.forest < 0.2 || sample.slope > 0.82 || sample.path > 0.05) continue
    if (Math.abs(x - creekCenterAt(z)) < 4.6) continue
    if (sample.siteClearance > 0.02 || sample.panelClearance > 0.02) continue
    if (random() > 0.18 + sample.forest * 0.82) continue
    const archetype = archetypes[Math.floor(random() * archetypes.length)] ?? "canopy"
    transforms.push(
      Object.freeze({
        x,
        y: sample.height + 0.018,
        z,
        rotation: random() * Math.PI * 2,
        scale: 0.78 + random() * 0.66,
        archetype,
        phase: random() * Math.PI * 2,
        stiffness: archetype === "ridge" ? 0.9 : 0.76 + random() * 0.18,
        tint: random()
      })
    )
  }

  return Object.freeze(transforms)
}

/** @deprecated Use createWindGardenTerrainGeometry. */
export function createTerracedBasinGeometry(
  width = 70,
  depth = 64,
  segments = 56
): BufferGeometry {
  const indexed = createWindGardenTerrainGeometry({
    width,
    depth,
    segmentsX: segments,
    segmentsZ: segments,
    skirtDepth: 0
  })
  const faceted = indexed.toNonIndexed()
  indexed.dispose()
  faceted.computeVertexNormals()
  faceted.computeBoundingBox()
  faceted.computeBoundingSphere()
  return faceted
}

/** @deprecated Use createCreekGeometry. */
export function createWaterRibbonGeometry(
  length = 64,
  segments = 128
): BufferGeometry {
  return createCreekGeometry({ length, segments })
}

/** @deprecated Use createFoldedGrassGeometry. */
export function createFoliageBladeGeometry(): BufferGeometry {
  return createFoldedGrassGeometry()
}

/** @deprecated Use createGrassTransforms. */
export function createFoliageTransforms(
  count: number,
  seed = 0x6e617475
): FoliageTransform[] {
  return createGrassTransforms({
    count,
    seed,
    width: 70,
    depth: 64,
    patchColumns: 3,
    patchRows: 2
  }).map(({ x, y, z, rotation, scale }) => ({ x, y, z, rotation, scale }))
}

/** @deprecated Use createTreeTransforms. */
export function createGroveTransforms(
  count: number,
  seed = 0x67726f76
): GroveTransform[] {
  return createTreeTransforms({ count, seed, width: 70, depth: 64 }).map(
    ({ x, y, z, rotation, scale }) => ({ x, y, z, rotation, scale })
  )
}

export function foliageTransformToMatrix(
  transform: FoliageTransform,
  target: Matrix4
): Matrix4 {
  const cosine = Math.cos(transform.rotation) * transform.scale
  const sine = Math.sin(transform.rotation) * transform.scale
  const verticalScale = transform.scale * (0.87 + Math.abs(Math.sin(transform.x * 2.7)) * 0.14)

  return target.set(
    cosine,
    0,
    sine,
    transform.x,
    0,
    verticalScale,
    0,
    transform.y,
    -sine,
    0,
    cosine,
    transform.z,
    0,
    0,
    0,
    1
  )
}

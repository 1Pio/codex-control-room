import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix4,
  PlaneGeometry
} from "three"

export interface FoliageTransform {
  x: number
  y: number
  z: number
  rotation: number
  scale: number
}

export type GroveTransform = FoliageTransform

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

export function waterCenterAt(z: number): number {
  return Math.sin(z * 0.115) * 1.7 + Math.sin(z * 0.041 + 0.8) * 0.75
}

export function terrainHeightAt(x: number, z: number): number {
  const radial = Math.hypot(x / 31, z / 28)
  const bowl = Math.max(0, radial - 0.16) * 10.2
  const terraced = Math.floor(bowl / 1.05) * 1.05
  const waterDistance = x - waterCenterAt(z)
  const waterCut = Math.exp(-(waterDistance * waterDistance) / 7.5) * 1.15
  const facets = Math.sin(x * 0.38 + z * 0.17) * 0.12 + Math.cos(z * 0.31) * 0.09
  return -1.05 + terraced - waterCut + facets
}

export function createTerracedBasinGeometry(
  width = 70,
  depth = 64,
  segments = 56
): BufferGeometry {
  const source = new PlaneGeometry(width, depth, segments, segments)
  source.rotateX(-Math.PI / 2)
  const positions = source.getAttribute("position")
  const colors: number[] = []
  const low = new Color("#53685e")
  const high = new Color("#9a8b6b")
  const color = new Color()

  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index)
    const z = positions.getZ(index)
    const y = terrainHeightAt(x, z)
    positions.setY(index, y)
    const blend = Math.min(1, Math.max(0, (y + 1.5) / 11))
    color.copy(low).lerp(high, blend)
    colors.push(color.r, color.g, color.b)
  }

  source.setAttribute("color", new Float32BufferAttribute(colors, 3))
  const faceted = source.toNonIndexed()
  source.dispose()
  faceted.computeVertexNormals()
  faceted.computeBoundingSphere()
  return faceted
}

export function createWaterRibbonGeometry(
  length = 64,
  segments = 128
): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const startZ = -length / 2

  for (let index = 0; index <= segments; index += 1) {
    const progress = index / segments
    const z = startZ + progress * length
    const x = waterCenterAt(z)
    const tangent = waterCenterAt(z + 0.05) - waterCenterAt(z - 0.05)
    const inverseLength = 1 / Math.hypot(1, tangent)
    const normalX = inverseLength
    const normalZ = -tangent * inverseLength
    const width = 1.25 + Math.sin(progress * Math.PI * 3) * 0.18

    positions.push(x - normalX * width, -0.77, z - normalZ * width)
    positions.push(x + normalX * width, -0.77, z + normalZ * width)
    uvs.push(0, progress, 1, progress)

    if (index < segments) {
      const offset = index * 2
      indices.push(offset, offset + 2, offset + 1)
      indices.push(offset + 1, offset + 2, offset + 3)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

export function createFoliageBladeGeometry(): BufferGeometry {
  const positions: number[] = []
  const bladeHeights = [0.62, 0.78, 0.69, 0.86]

  bladeHeights.forEach((height, index) => {
    const angle = index * 2.17 + 0.35
    const offset = index % 2 === 0 ? 0.055 : -0.04
    const centerX = Math.cos(angle + Math.PI / 2) * offset
    const centerZ = Math.sin(angle + Math.PI / 2) * offset
    const sideX = Math.cos(angle) * 0.075
    const sideZ = Math.sin(angle) * 0.075
    const leanX = Math.cos(angle + 0.7) * 0.13
    const leanZ = Math.sin(angle + 0.7) * 0.13
    const shoulderX = centerX + leanX * 0.56
    const shoulderZ = centerZ + leanZ * 0.56
    const tipX = centerX + leanX
    const tipZ = centerZ + leanZ

    positions.push(
      centerX - sideX,
      0,
      centerZ - sideZ,
      centerX + sideX,
      0,
      centerZ + sideZ,
      shoulderX - sideX * 0.42,
      height * 0.68,
      shoulderZ - sideZ * 0.42,
      centerX + sideX,
      0,
      centerZ + sideZ,
      shoulderX + sideX * 0.42,
      height * 0.68,
      shoulderZ + sideZ * 0.42,
      shoulderX - sideX * 0.42,
      height * 0.68,
      shoulderZ - sideZ * 0.42,
      shoulderX - sideX * 0.42,
      height * 0.68,
      shoulderZ - sideZ * 0.42,
      shoulderX + sideX * 0.42,
      height * 0.68,
      shoulderZ + sideZ * 0.42,
      tipX,
      height,
      tipZ
    )
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

export function createFoliageTransforms(
  count: number,
  seed = 0x6e617475
): FoliageTransform[] {
  const random = mulberry32(seed)
  const transforms: FoliageTransform[] = []
  const clusters: Array<{ x: number; z: number }> = []
  const clusterTarget = Math.max(6, Math.round(Math.sqrt(count) * 1.4))

  for (let attempt = 0; attempt < clusterTarget * 20 && clusters.length < clusterTarget; attempt += 1) {
    const x = (random() - 0.5) * 55
    const z = (random() - 0.5) * 50
    const y = terrainHeightAt(x, z)
    if (Math.abs(x - waterCenterAt(z)) < 4 || y > 8.2) continue
    clusters.push({ x, z })
  }

  const maxAttempts = Math.max(96, count * 24)

  for (let attempt = 0; attempt < maxAttempts && transforms.length < count; attempt += 1) {
    const cluster = clusters[Math.floor(random() * clusters.length)]
    if (!cluster) break
    const angle = random() * Math.PI * 2
    const radius = 0.18 + Math.pow(random(), 1.65) * (1.8 + random() * 1.9)
    const x = cluster.x + Math.cos(angle) * radius
    const z = cluster.z + Math.sin(angle) * radius * 0.78
    const streamDistance = Math.abs(x - waterCenterAt(z))
    const y = terrainHeightAt(x, z)
    if (streamDistance < 2.7 || y > 8.6) continue

    transforms.push({
      x,
      y: y + 0.025,
      z,
      rotation: random() * Math.PI,
      scale: 0.68 + random() * 0.58
    })
  }

  return transforms
}

export function createGroveTransforms(
  count: number,
  seed = 0x67726f76
): GroveTransform[] {
  const random = mulberry32(seed)
  const transforms: GroveTransform[] = []
  const anchors = [
    { x: -20, z: -9 },
    { x: 19, z: -11 },
    { x: -18, z: 12 },
    { x: 18, z: 11 }
  ] as const

  for (let attempt = 0; attempt < count * 20 && transforms.length < count; attempt += 1) {
    const anchor = anchors[transforms.length % anchors.length]
    const angle = random() * Math.PI * 2
    const radius = 0.7 + Math.sqrt(random()) * 3.6
    const x = anchor.x + Math.cos(angle) * radius
    const z = anchor.z + Math.sin(angle) * radius * 0.7
    const y = terrainHeightAt(x, z)
    if (Math.abs(x - waterCenterAt(z)) < 4.2 || y > 9.4) continue

    transforms.push({
      x,
      y: y + 0.02,
      z,
      rotation: random() * Math.PI * 2,
      scale: 0.82 + random() * 0.62
    })
  }

  return transforms
}

export function foliageTransformToMatrix(
  transform: FoliageTransform,
  target: Matrix4
): Matrix4 {
  const cosine = Math.cos(transform.rotation) * transform.scale
  const sine = Math.sin(transform.rotation) * transform.scale
  const verticalScale = transform.scale * (0.85 + ((transform.x * 17) % 7) * 0.025)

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

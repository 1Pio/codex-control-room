import { useFrame } from "@react-three/fiber"
import { useMemo, useRef, type ReactElement } from "react"
import {
  Color,
  Group,
  MathUtils,
  Path,
  Raycaster,
  Shape,
  Vector3,
  type Intersection
} from "three"
import type {
  ResolvedDayCycle,
  WorldFocus,
  WorldPanelAnchor,
  WorldPanelProjection,
  WorldPanelScreenPoint
} from "./types"

export interface PanelBridgeProps {
  focus: WorldFocus
  anchors: readonly WorldPanelAnchor[]
  dayCycle?: ResolvedDayCycle
  onProjectionChange?: (panels: readonly WorldPanelProjection[]) => void
}

function panelIsVisible(anchor: WorldPanelAnchor, focus: WorldFocus): boolean {
  return (anchor.visibleIn ?? [anchor.focus]).includes(focus)
}

const OCCLUSION_SAMPLES = [
  [0, 0],
  [-0.82, -0.82],
  [0.82, -0.82],
  [-0.82, 0.82],
  [0.82, 0.82]
] as const

const IDENTITY_MATRIX_3D = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
] as const

const ZERO_CORNERS = [
  { x: 0, y: 0, depth: 1 },
  { x: 0, y: 0, depth: 1 },
  { x: 0, y: 0, depth: 1 },
  { x: 0, y: 0, depth: 1 }
] as const

const MAX_ABSOLUTE_PROJECTION_VALUE = 1_000_000
const HOMOGRAPHY_EPSILON = 1e-8
const PANEL_CONTENT_Z = 0.04

export type PanelScreenCorners = readonly [
  WorldPanelScreenPoint,
  WorldPanelScreenPoint,
  WorldPanelScreenPoint,
  WorldPanelScreenPoint
]

function finiteProjectionNumber(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_ABSOLUTE_PROJECTION_VALUE
}

function sanitizedMatrixNumber(value: number): number {
  return Math.abs(value) < HOMOGRAPHY_EPSILON ? 0 : value
}

function signedQuadArea(corners: PanelScreenCorners): number {
  let twiceArea = 0
  for (let index = 0; index < corners.length; index += 1) {
    const current = corners[index]
    const next = corners[(index + 1) % corners.length]
    twiceArea += current.x * next.y - next.x * current.y
  }
  return twiceArea * 0.5
}

function quadIsConvex(corners: PanelScreenCorners): boolean {
  let direction = 0
  for (let index = 0; index < corners.length; index += 1) {
    const a = corners[index]
    const b = corners[(index + 1) % corners.length]
    const c = corners[(index + 2) % corners.length]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    // A cross product is measured in squared screen pixels. It can therefore
    // legitimately exceed the coordinate safety bound on a large panel even
    // when every projected corner is well within that bound.
    if (!Number.isFinite(cross) || Math.abs(cross) < HOMOGRAPHY_EPSILON) return false
    const nextDirection = Math.sign(cross)
    if (direction !== 0 && nextDirection !== direction) return false
    direction = nextDirection
  }
  return direction !== 0
}

/**
 * Solves the projective transform from a CSS border box to a screen-space quad.
 * The returned values use CSS matrix3d's column-major argument order.
 */
export function solvePanelMatrix3d(
  baseWidth: number,
  baseHeight: number,
  corners: PanelScreenCorners
): WorldPanelProjection["matrix3d"] | null {
  const area = signedQuadArea(corners)
  if (
    !finiteProjectionNumber(baseWidth) ||
    !finiteProjectionNumber(baseHeight) ||
    baseWidth <= HOMOGRAPHY_EPSILON ||
    baseHeight <= HOMOGRAPHY_EPSILON ||
    corners.some(
      (point) =>
        !finiteProjectionNumber(point.x) ||
        !finiteProjectionNumber(point.y) ||
        !finiteProjectionNumber(point.depth)
    ) ||
    !Number.isFinite(area) ||
    Math.abs(area) < HOMOGRAPHY_EPSILON ||
    !quadIsConvex(corners)
  ) {
    return null
  }

  const [topLeft, topRight, bottomRight, bottomLeft] = corners
  const deltaX1 = topRight.x - bottomRight.x
  const deltaX2 = bottomLeft.x - bottomRight.x
  const sumX = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x
  const deltaY1 = topRight.y - bottomRight.y
  const deltaY2 = bottomLeft.y - bottomRight.y
  const sumY = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y
  const denominator = deltaX1 * deltaY2 - deltaX2 * deltaY1

  // The determinant is also expressed in squared pixels, so only finiteness
  // and degeneracy matter here. Coordinate bounds are enforced above.
  if (!Number.isFinite(denominator) || Math.abs(denominator) < HOMOGRAPHY_EPSILON) {
    return null
  }

  const perspectiveX = (sumX * deltaY2 - deltaX2 * sumY) / denominator
  const perspectiveY = (deltaX1 * sumY - sumX * deltaY1) / denominator
  const scaleX = topRight.x - topLeft.x + perspectiveX * topRight.x
  const skewX = bottomLeft.x - topLeft.x + perspectiveY * bottomLeft.x
  const scaleY = topRight.y - topLeft.y + perspectiveX * topRight.y
  const skewY = bottomLeft.y - topLeft.y + perspectiveY * bottomLeft.y

  const matrix = [
    sanitizedMatrixNumber(scaleX / baseWidth),
    sanitizedMatrixNumber(scaleY / baseWidth),
    0,
    sanitizedMatrixNumber(perspectiveX / baseWidth),
    sanitizedMatrixNumber(skewX / baseHeight),
    sanitizedMatrixNumber(skewY / baseHeight),
    0,
    sanitizedMatrixNumber(perspectiveY / baseHeight),
    0,
    0,
    1,
    0,
    sanitizedMatrixNumber(topLeft.x),
    sanitizedMatrixNumber(topLeft.y),
    0,
    1
  ] as const

  if (matrix.some((value) => !finiteProjectionNumber(value))) return null
  return matrix
}

/** Applies a solved CSS matrix to a panel-local point. Exported for alignment tests. */
export function applyPanelMatrix3d(
  matrix: WorldPanelProjection["matrix3d"],
  x: number,
  y: number
): { x: number; y: number } | null {
  const divisor = matrix[3] * x + matrix[7] * y + matrix[15]
  if (!finiteProjectionNumber(divisor) || Math.abs(divisor) < HOMOGRAPHY_EPSILON) {
    return null
  }
  const projectedX = (matrix[0] * x + matrix[4] * y + matrix[12]) / divisor
  const projectedY = (matrix[1] * x + matrix[5] * y + matrix[13]) / divisor
  if (!finiteProjectionNumber(projectedX) || !finiteProjectionNumber(projectedY)) return null
  return { x: projectedX, y: projectedY }
}

function resolvePanelBaseSize(
  anchor: WorldPanelAnchor,
  viewportWidth: number
): readonly [number, number] {
  if (
    anchor.contentSize &&
    finiteProjectionNumber(anchor.contentSize[0]) &&
    finiteProjectionNumber(anchor.contentSize[1]) &&
    anchor.contentSize[0] > 0 &&
    anchor.contentSize[1] > 0
  ) {
    const [authoredWidth, authoredHeight] = anchor.contentSize
    const viewportRatio = anchor.contentViewportWidthRatio
    if (
      viewportRatio !== undefined &&
      finiteProjectionNumber(viewportRatio) &&
      viewportRatio > 0 &&
      finiteProjectionNumber(viewportWidth) &&
      viewportWidth > 0
    ) {
      const width = Math.min(authoredWidth, viewportWidth * viewportRatio)
      return [width, width * (authoredHeight / authoredWidth)]
    }
    return anchor.contentSize
  }
  const baseHeight = MathUtils.clamp(anchor.size[1] * 48, 320, 720)
  return [baseHeight * (anchor.size[0] / anchor.size[1]), baseHeight]
}

function hiddenProjection(
  anchor: WorldPanelAnchor,
  active: boolean,
  baseWidth: number,
  baseHeight: number
): WorldPanelProjection {
  return {
    id: anchor.id,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    baseWidth,
    baseHeight,
    matrix3d: IDENTITY_MATRIX_3D,
    corners: ZERO_CORNERS,
    depth: 1,
    visible: false,
    active
  }
}

function roundedRectanglePath(
  path: Shape | Path,
  width: number,
  height: number,
  radius: number
): void {
  const left = -width * 0.5
  const right = width * 0.5
  const bottom = -height * 0.5
  const top = height * 0.5
  path.moveTo(left + radius, bottom)
  path.lineTo(right - radius, bottom)
  path.quadraticCurveTo(right, bottom, right, bottom + radius)
  path.lineTo(right, top - radius)
  path.quadraticCurveTo(right, top, right - radius, top)
  path.lineTo(left + radius, top)
  path.quadraticCurveTo(left, top, left, top - radius)
  path.lineTo(left, bottom + radius)
  path.quadraticCurveTo(left, bottom, left + radius, bottom)
}

function PanelChassis({
  anchor,
  active,
  daylight
}: {
  anchor: WorldPanelAnchor
  active: boolean
  daylight: number
}): ReactElement {
  const [width, height] = anchor.size
  const rim = MathUtils.clamp(Math.min(width, height) * 0.012, 0.055, 0.1)
  const cornerRadius = MathUtils.clamp(Math.min(width, height) * 0.042, 0.18, 0.32)
  const frameShape = useMemo(() => {
    const outer = new Shape()
    roundedRectanglePath(outer, width + rim * 2.4, height + rim * 2.4, cornerRadius)
    const inner = new Path()
    roundedRectanglePath(
      inner,
      width + rim * 0.2,
      height + rim * 0.2,
      Math.max(0.04, cornerRadius - rim)
    )
    outer.holes.push(inner)
    return outer
  }, [cornerRadius, height, rim, width])
  const shell = useMemo(
    () => new Color("#101918").lerp(new Color("#42534f"), daylight * 0.38),
    [daylight]
  )
  const screen = useMemo(
    () => new Color("#13201f").lerp(new Color("#5f706b"), daylight * 0.22),
    [daylight]
  )
  const rimColor = useMemo(
    () => new Color("#70827d").lerp(new Color("#c5d0c9"), daylight * 0.62),
    [daylight]
  )

  return (
    <group name={`panel-chassis:${anchor.id}`}>
      <mesh castShadow receiveShadow position={[0, 0, -0.07]}>
        <boxGeometry args={[width + rim * 0.6, height + rim * 0.6, 0.1]} />
        <meshStandardMaterial
          color={shell}
          roughness={0.72}
          metalness={0.08}
        />
      </mesh>
      <mesh receiveShadow position={[0, 0, 0.025]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          color={screen}
          roughness={0.48}
          metalness={0.04}
          emissive={screen}
          emissiveIntensity={active ? 0.1 : 0.04}
        />
      </mesh>
      <mesh castShadow receiveShadow position={[0, 0, 0.028]}>
        <extrudeGeometry
          args={[
            frameShape,
            { depth: 0.055, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.018, bevelSegments: 3 }
          ]}
        />
        <meshPhysicalMaterial
          color={rimColor}
          roughness={0.3}
          metalness={0.18}
          clearcoat={0.38}
          clearcoatRoughness={0.5}
        />
      </mesh>
      <mesh position={[-width / 2 + rim * 1.7, height / 2 - rim * 1.6, 0.11]}>
        <sphereGeometry args={[rim * 0.22, 14, 8]} />
        <meshBasicMaterial color={active ? "#d8c584" : "#80918c"} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * width * 0.38, -height / 2 - 0.2, -0.025]}>
          <mesh castShadow receiveShadow>
            <capsuleGeometry args={[rim * 0.34, 0.28, 6, 12]} />
            <meshStandardMaterial color={rimColor} roughness={0.5} metalness={0.12} />
          </mesh>
          <mesh position={[0, -0.19, 0.02]} scale={[2.1, 0.38, 1.5]} castShadow receiveShadow>
            <sphereGeometry args={[rim * 0.72, 16, 9]} />
            <meshStandardMaterial color={shell} roughness={0.82} />
          </mesh>
        </group>
      ))}
      <mesh
        position={[0, -height / 2 - 0.39, -0.015]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[width * 0.34, height * 0.075, 1]}
        renderOrder={2}
      >
        <circleGeometry args={[1, 40]} />
        <meshBasicMaterial
          color={active ? "#b59d66" : "#6f827b"}
          transparent
          opacity={active ? 0.12 : 0.06}
          depthWrite={false}
        />
      </mesh>
      {active ? (
        <pointLight
          position={[0, -height / 2 + 0.2, 0.7]}
          color="#d7bd7a"
          intensity={0.12 + (1 - daylight) * 0.34}
          distance={5.5}
          decay={2}
        />
      ) : null}
    </group>
  )
}

export function PanelBridge({
  focus,
  anchors,
  dayCycle,
  onProjectionChange
}: PanelBridgeProps): ReactElement {
  const groups = useRef(new Map<string, Group>())
  const lastSignature = useRef("")
  const center = useMemo(() => new Vector3(), [])
  const projectedCenter = useMemo(() => new Vector3(), [])
  const corner = useMemo(() => new Vector3(), [])
  const viewCorner = useMemo(() => new Vector3(), [])
  const sample = useMemo(() => new Vector3(), [])
  const rayDirection = useMemo(() => new Vector3(), [])
  const raycaster = useMemo(() => new Raycaster(), [])
  const intersections = useMemo<Intersection[]>(() => [], [])

  useFrame(({ camera, scene, size }) => {
    if (!onProjectionChange) return
    const projections: WorldPanelProjection[] = []
    const occluder = scene.getObjectByName("world-panel-occluder")

    for (const anchor of anchors) {
      if (!panelIsVisible(anchor, focus)) continue
      const group = groups.current.get(anchor.id)
      if (!group) continue
      group.updateWorldMatrix(true, false)
      center.set(0, 0, 0).applyMatrix4(group.matrixWorld)
      projectedCenter.copy(center).project(camera)
      const [baseWidth, baseHeight] = resolvePanelBaseSize(anchor, size.width)
      const active = anchor.focus === focus
      const projectedCorners: WorldPanelScreenPoint[] = []
      let minimumX = Number.POSITIVE_INFINITY
      let maximumX = Number.NEGATIVE_INFINITY
      let minimumY = Number.POSITIVE_INFINITY
      let maximumY = Number.NEGATIVE_INFINITY
      let cornerBehindCamera = false
      for (const [horizontal, vertical] of [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1]
      ] as const) {
        corner
          .set(
            horizontal * anchor.size[0] * 0.5,
            vertical * anchor.size[1] * 0.5,
            PANEL_CONTENT_Z
          )
          .applyMatrix4(group.matrixWorld)
        viewCorner.copy(corner).applyMatrix4(camera.matrixWorldInverse)
        if (!finiteProjectionNumber(viewCorner.z) || viewCorner.z >= -camera.near) {
          cornerBehindCamera = true
        }
        corner.project(camera)
        const screenX = (corner.x * 0.5 + 0.5) * size.width
        const screenY = (-corner.y * 0.5 + 0.5) * size.height
        projectedCorners.push({ x: screenX, y: screenY, depth: corner.z })
        minimumX = Math.min(minimumX, screenX)
        maximumX = Math.max(maximumX, screenX)
        minimumY = Math.min(minimumY, screenY)
        maximumY = Math.max(maximumY, screenY)
      }
      const corners: PanelScreenCorners = [
        projectedCorners[0],
        projectedCorners[1],
        projectedCorners[2],
        projectedCorners[3]
      ]
      const matrix3d = cornerBehindCamera
        ? null
        : solvePanelMatrix3d(baseWidth, baseHeight, corners)
      if (!matrix3d) {
        projections.push(hiddenProjection(anchor, active, baseWidth, baseHeight))
        continue
      }
      const width = maximumX - minimumX
      const height = maximumY - minimumY
      const x = minimumX + width * 0.5
      const y = minimumY + height * 0.5
      let occludedSamples = 0

      if (occluder && anchor.focus !== focus) {
        for (const [horizontal, vertical] of OCCLUSION_SAMPLES) {
          sample
            .set(horizontal * anchor.size[0] * 0.5, vertical * anchor.size[1] * 0.5, 0.18)
            .applyMatrix4(group.matrixWorld)
          rayDirection.copy(sample).sub(camera.position)
          raycaster.near = 0.05
          raycaster.far = Math.max(0.05, rayDirection.length() - 0.2)
          raycaster.set(camera.position, rayDirection.normalize())
          intersections.length = 0
          raycaster.intersectObject(occluder, true, intersections)
          if (intersections.length > 0) occludedSamples += 1
        }
      }
      const occluded = occludedSamples >= 3
      const depth = projectedCorners.reduce((sum, point) => sum + point.depth, 0) / 4
      const insideDepth = projectedCorners.every(
        (point) => point.depth >= -1 && point.depth <= 1
      )
      projections.push({
        id: anchor.id,
        x,
        y,
        width,
        height,
        baseWidth,
        baseHeight,
        matrix3d,
        corners,
        depth,
        visible:
          !occluded &&
          finiteProjectionNumber(projectedCenter.z) &&
          insideDepth &&
          x + width / 2 >= 0 &&
          x - width / 2 <= size.width &&
          y + height / 2 >= 0 &&
          y - height / 2 <= size.height,
        active
      })
    }

    const signature =
      projections
        .map(
          (panel) =>
            `${panel.id}:${Math.round(panel.x / 2)}:${Math.round(panel.y / 2)}:` +
            `${Math.round(panel.width / 2)}:${Math.round(panel.height / 2)}:` +
            `${panel.corners.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(";")}:` +
            `${Math.round(panel.depth * 1000)}:${panel.visible}:${panel.active}`
        )
        .join("|") || `empty:${focus}`
    if (signature !== lastSignature.current) {
      lastSignature.current = signature
      onProjectionChange(projections)
    }
  }, -1)

  return (
    <group name="world-panels">
      {anchors.filter((anchor) => panelIsVisible(anchor, focus)).map((anchor) => (
        <group
          key={anchor.id}
          name={`panel-anchor:${anchor.id}`}
          position={anchor.position}
          rotation={anchor.rotation ?? [0, 0, 0]}
          ref={(group) => {
            if (group) groups.current.set(anchor.id, group)
            else groups.current.delete(anchor.id)
          }}
        >
          <PanelChassis
            anchor={anchor}
            active={anchor.focus === focus}
            daylight={dayCycle?.daylight ?? 0.65}
          />
        </group>
      ))}
    </group>
  )
}

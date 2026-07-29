import { useFrame } from "@react-three/fiber"
import { useMemo, useRef, type ReactElement } from "react"
import {
  Color,
  Group,
  MathUtils,
  Raycaster,
  Vector3,
  type Intersection
} from "three"
import type {
  ResolvedDayCycle,
  WorldFocus,
  WorldPanelAnchor,
  WorldPanelProjection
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
  const rim = MathUtils.clamp(Math.min(width, height) * 0.035, 0.16, 0.34)
  const shell = useMemo(
    () => new Color("#1e302c").lerp(new Color("#4c5f50"), daylight * 0.56),
    [daylight]
  )
  const screen = useMemo(
    () => new Color("#152a29").lerp(new Color("#71877a"), daylight * 0.32),
    [daylight]
  )
  const rimColor = useMemo(
    () => new Color("#9d7955").lerp(new Color("#d0c39b"), daylight * 0.5),
    [daylight]
  )

  return (
    <group name={`panel-chassis:${anchor.id}`}>
      <mesh castShadow receiveShadow position={[0, 0, -0.18]}>
        <boxGeometry args={[width + rim * 2.5, height + rim * 2.5, 0.4]} />
        <meshStandardMaterial
          color={shell}
          roughness={0.64}
          metalness={0.12}
        />
      </mesh>
      <mesh receiveShadow position={[0, 0, 0.035]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          color={screen}
          roughness={0.48}
          metalness={0.04}
          emissive={screen}
          emissiveIntensity={active ? 0.16 : 0.07}
        />
      </mesh>
      {[
        [0, height / 2 + rim * 0.72, width + rim * 1.1, rim],
        [0, -height / 2 - rim * 0.72, width + rim * 1.1, rim],
        [-width / 2 - rim * 0.72, 0, rim, height + rim * 1.1],
        [width / 2 + rim * 0.72, 0, rim, height + rim * 1.1]
      ].map(([x, y, railWidth, railHeight], index) => (
        <mesh
          key={index}
          castShadow
          receiveShadow
          position={[x, y, 0.08]}
        >
          <boxGeometry args={[railWidth, railHeight, 0.24]} />
          <meshStandardMaterial
            color={rimColor}
            roughness={0.42}
            metalness={0.28}
          />
        </mesh>
      ))}
      <mesh position={[-width / 2 + rim * 0.8, height / 2 - rim * 0.82, 0.2]}>
        <sphereGeometry args={[rim * 0.2, 10, 6]} />
        <meshBasicMaterial color={active ? "#d7bd7a" : "#72897b"} />
      </mesh>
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
  const lastEmission = useRef(Number.NEGATIVE_INFINITY)
  const lastFocus = useRef<WorldFocus>(focus)
  const center = useMemo(() => new Vector3(), [])
  const corner = useMemo(() => new Vector3(), [])
  const sample = useMemo(() => new Vector3(), [])
  const rayDirection = useMemo(() => new Vector3(), [])
  const raycaster = useMemo(() => new Raycaster(), [])
  const intersections = useMemo<Intersection[]>(() => [], [])

  useFrame(({ camera, clock, scene, size }) => {
    if (!onProjectionChange) return
    const forceEmission = lastFocus.current !== focus
    if (!forceEmission && clock.elapsedTime - lastEmission.current < 1 / 30) return
    const projections: WorldPanelProjection[] = []
    const occluder = scene.getObjectByName("world-panel-occluder")

    for (const anchor of anchors.filter((candidate) => panelIsVisible(candidate, focus))) {
      const group = groups.current.get(anchor.id)
      if (!group) continue
      group.updateWorldMatrix(true, false)
      center.set(0, 0, 0).applyMatrix4(group.matrixWorld)
      const projectedCenter = center.clone().project(camera)
      let minimumX = Number.POSITIVE_INFINITY
      let maximumX = Number.NEGATIVE_INFINITY
      let minimumY = Number.POSITIVE_INFINITY
      let maximumY = Number.NEGATIVE_INFINITY
      for (const [horizontal, vertical] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1]
      ] as const) {
        corner
          .set(horizontal * anchor.size[0] * 0.5, vertical * anchor.size[1] * 0.5, 0.1)
          .applyMatrix4(group.matrixWorld)
          .project(camera)
        minimumX = Math.min(minimumX, corner.x)
        maximumX = Math.max(maximumX, corner.x)
        minimumY = Math.min(minimumY, corner.y)
        maximumY = Math.max(maximumY, corner.y)
      }
      const width = (maximumX - minimumX) * size.width * 0.5
      const height = (maximumY - minimumY) * size.height * 0.5
      const x = (minimumX * 0.5 + 0.5) * size.width + width * 0.5
      const y = (-maximumY * 0.5 + 0.5) * size.height + height * 0.5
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
      projections.push({
        id: anchor.id,
        x,
        y,
        width,
        height,
        depth: projectedCenter.z,
        visible:
          !occluded &&
          projectedCenter.z >= -1 &&
          projectedCenter.z <= 1 &&
          x + width / 2 >= 0 &&
          x - width / 2 <= size.width &&
          y + height / 2 >= 0 &&
          y - height / 2 <= size.height,
        active: anchor.focus === focus
      })
    }

    const signature =
      projections
        .map(
          (panel) =>
            `${panel.id}:${Math.round(panel.x / 2)}:${Math.round(panel.y / 2)}:` +
            `${Math.round(panel.width / 2)}:${Math.round(panel.height / 2)}:` +
            `${Math.round(panel.depth * 1000)}:${panel.visible}:${panel.active}`
        )
        .join("|") || `empty:${focus}`
    lastEmission.current = clock.elapsedTime
    lastFocus.current = focus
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

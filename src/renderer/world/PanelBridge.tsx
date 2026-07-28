import { useFrame } from "@react-three/fiber"
import { useMemo, useRef, type ReactElement } from "react"
import { Group, Raycaster, Vector3, type Intersection } from "three"
import type {
  WorldFocus,
  WorldPanelAnchor,
  WorldPanelProjection
} from "./types"

export interface PanelBridgeProps {
  focus: WorldFocus
  anchors: readonly WorldPanelAnchor[]
  onProjectionChange?: (panels: readonly WorldPanelProjection[]) => void
}

function panelIsVisible(anchor: WorldPanelAnchor, focus: WorldFocus): boolean {
  return (anchor.visibleIn ?? [anchor.focus]).includes(focus)
}

const OCCLUSION_SAMPLES = [
  [0, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1]
] as const

export function PanelBridge({
  focus,
  anchors,
  onProjectionChange
}: PanelBridgeProps): ReactElement {
  const groups = useRef(new Map<string, Group>())
  const lastSignature = useRef("")
  const lastEmission = useRef(Number.NEGATIVE_INFINITY)
  const lastFocus = useRef<WorldFocus>(focus)
  const worldCenter = useMemo(() => new Vector3(), [])
  const projectedCenter = useMemo(() => new Vector3(), [])
  const horizontal = useMemo(() => new Vector3(), [])
  const vertical = useMemo(() => new Vector3(), [])
  const corner = useMemo(() => new Vector3(), [])
  const sample = useMemo(() => new Vector3(), [])
  const rayDirection = useMemo(() => new Vector3(), [])
  const raycaster = useMemo(() => new Raycaster(), [])
  const intersections = useMemo<Intersection[]>(() => [], [])

  useFrame(({ camera, clock, scene, size }) => {
    const visibleAnchors = anchors.filter((anchor) => panelIsVisible(anchor, focus))
    for (const anchor of visibleAnchors) {
      groups.current.get(anchor.id)?.quaternion.copy(camera.quaternion)
    }
    if (!onProjectionChange) return

    const forceEmission = lastFocus.current !== focus
    if (!forceEmission && clock.elapsedTime - lastEmission.current < 1 / 30) return
    const projections: WorldPanelProjection[] = []
    const occluder = scene.getObjectByName("world-panel-occluder")

    for (const anchor of visibleAnchors) {
      worldCenter.set(...anchor.position)
      projectedCenter.copy(worldCenter).project(camera)
      horizontal
        .set(anchor.size[0] / 2, 0, 0)
        .applyQuaternion(camera.quaternion)
      vertical
        .set(0, anchor.size[1] / 2, 0)
        .applyQuaternion(camera.quaternion)
      corner.copy(worldCenter).add(horizontal).project(camera)
      const halfWidth =
        Math.abs(corner.x - projectedCenter.x) * size.width * 0.5
      corner.copy(worldCenter).add(vertical).project(camera)
      const halfHeight =
        Math.abs(corner.y - projectedCenter.y) * size.height * 0.5
      const x = (projectedCenter.x * 0.5 + 0.5) * size.width
      const y = (-projectedCenter.y * 0.5 + 0.5) * size.height
      let occludedSamples = 0

      if (occluder) {
        for (const [horizontalSign, verticalSign] of OCCLUSION_SAMPLES) {
          sample
            .copy(worldCenter)
            .addScaledVector(horizontal, horizontalSign)
            .addScaledVector(vertical, verticalSign)
          rayDirection.copy(sample).sub(camera.position)
          raycaster.near = 0.05
          raycaster.far = Math.max(0.05, rayDirection.length() - 0.12)
          raycaster.set(camera.position, rayDirection.normalize())
          intersections.length = 0
          raycaster.intersectObject(occluder, false, intersections)
          if (intersections.length > 0) {
            occludedSamples += 1
          }
        }
      }
      const occluded = occludedSamples >= 3

      projections.push({
        id: anchor.id,
        x,
        y,
        width: halfWidth * 2,
        height: halfHeight * 2,
        depth: projectedCenter.z,
        visible:
          !occluded &&
          projectedCenter.z >= -1 &&
          projectedCenter.z <= 1 &&
          x + halfWidth >= 0 &&
          x - halfWidth <= size.width &&
          y + halfHeight >= 0 &&
          y - halfHeight <= size.height,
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
    <group name="panel-bridge">
      {anchors.filter((anchor) => panelIsVisible(anchor, focus)).map((anchor) => (
        <group
          key={anchor.id}
          name={`panel-anchor:${anchor.id}`}
          position={anchor.position}
          ref={(group) => {
            if (group) groups.current.set(anchor.id, group)
            else groups.current.delete(anchor.id)
          }}
        >
          <mesh castShadow>
            <planeGeometry args={[anchor.size[0] * 0.96, anchor.size[1] * 0.96]} />
            <meshBasicMaterial colorWrite={false} depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

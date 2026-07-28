import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef } from "react"
import { MathUtils, PerspectiveCamera, Vector3 } from "three"
import { DEFAULT_CAMERA_ANCHORS } from "./defaults"
import type { WorldCameraAnchor, WorldFocus } from "./types"

export interface CameraRigProps {
  focus: WorldFocus
  reducedMotion: boolean
  anchors?: Partial<Record<WorldFocus, WorldCameraAnchor>>
  maxPointerLookDegrees?: number
}

export function CameraRig({
  focus,
  reducedMotion,
  anchors,
  maxPointerLookDegrees = 1.6
}: CameraRigProps): null {
  const invalidate = useThree((state) => state.invalidate)
  const initialized = useRef(false)
  const currentTarget = useRef(new Vector3())
  const desiredPosition = useMemo(() => new Vector3(), [])
  const desiredTarget = useMemo(() => new Vector3(), [])
  const pointerTarget = useMemo(() => new Vector3(), [])
  const right = useMemo(() => new Vector3(), [])
  const up = useMemo(() => new Vector3(), [])
  const resolvedAnchors = useMemo(
    () => ({ ...DEFAULT_CAMERA_ANCHORS, ...anchors }),
    [anchors]
  )

  useEffect(() => invalidate(), [focus, invalidate, reducedMotion, resolvedAnchors])

  useFrame(({ camera, pointer }, delta) => {
    if (!(camera instanceof PerspectiveCamera)) return
    const anchor = resolvedAnchors[focus]
    desiredPosition.set(...anchor.position)
    desiredTarget.set(...anchor.target)

    if (!reducedMotion) {
      const degrees = Math.min(3.5, Math.max(0, maxPointerLookDegrees))
      const viewDistance = desiredPosition.distanceTo(desiredTarget)
      const offsetScale = Math.tan(MathUtils.degToRad(degrees)) * viewDistance
      right.set(1, 0, 0).applyQuaternion(camera.quaternion)
      up.set(0, 1, 0).applyQuaternion(camera.quaternion)
      pointerTarget
        .copy(desiredTarget)
        .addScaledVector(right, pointer.x * offsetScale)
        .addScaledVector(up, pointer.y * offsetScale * 0.72)
    } else {
      pointerTarget.copy(desiredTarget)
    }

    const snap = !initialized.current || reducedMotion
    const positionAlpha = snap ? 1 : 1 - Math.exp(-delta * 2.25)
    const lookAlpha = snap ? 1 : 1 - Math.exp(-delta * 5.5)
    camera.position.lerp(desiredPosition, positionAlpha)
    currentTarget.current.lerp(pointerTarget, lookAlpha)
    camera.fov = MathUtils.lerp(camera.fov, anchor.fov, positionAlpha)
    camera.updateProjectionMatrix()
    camera.lookAt(currentTarget.current)
    initialized.current = true
  }, -2)

  return null
}

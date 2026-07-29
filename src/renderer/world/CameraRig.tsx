import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef } from "react"
import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from "three"
import { DEFAULT_CAMERA_ANCHORS } from "./defaults"
import type { WorldCameraAnchor, WorldFocus } from "./types"

export interface CameraRigProps {
  focus: WorldFocus
  reducedMotion: boolean
  anchors?: Partial<Record<WorldFocus, WorldCameraAnchor>>
  /** Maximum user-driven orbit in degrees. Passive pointer movement is ignored. */
  maxPointerLookDegrees?: number
}

function smootherStep(value: number): number {
  const t = MathUtils.clamp(value, 0, 1)
  return t * t * t * (t * (t * 6 - 15) + 10)
}

export function cameraAnchorSignature(
  focus: WorldFocus,
  anchor: WorldCameraAnchor
): string {
  return [focus, ...anchor.position, ...anchor.target, anchor.fov].join("|")
}

export function CameraRig({
  focus,
  reducedMotion,
  anchors,
  maxPointerLookDegrees = 12
}: CameraRigProps): null {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  const initialized = useRef(false)
  const activeFocus = useRef<WorldFocus>(focus)
  const transitionElapsed = useRef(0)
  const transitionActive = useRef(true)
  const startPosition = useRef(new Vector3())
  const startTarget = useRef(new Vector3())
  const startFov = useRef(44)
  const currentTarget = useRef(new Vector3())
  const orbitYaw = useRef(0)
  const orbitPitch = useRef(0)
  const dolly = useRef(0)
  const basePosition = useMemo(() => new Vector3(), [])
  const baseTarget = useMemo(() => new Vector3(), [])
  const orbitOffset = useMemo(() => new Vector3(), [])
  const spherical = useMemo(() => new Spherical(), [])
  const resolvedAnchors = useMemo(
    () => ({ ...DEFAULT_CAMERA_ANCHORS, ...anchors }),
    [anchors]
  )
  const activeAnchorSignature = cameraAnchorSignature(
    focus,
    resolvedAnchors[focus]
  )

  useEffect(() => {
    const element = gl.domElement
    let dragging = false
    let armed = false
    let pointerId = -1
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastY = 0
    const maxYaw = MathUtils.degToRad(
      MathUtils.clamp(maxPointerLookDegrees, 0, 12)
    )
    const minPitch = MathUtils.degToRad(-8)
    const maxPitch = MathUtils.degToRad(6)

    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return
      armed = true
      dragging = false
      pointerId = event.pointerId
      startX = event.clientX
      startY = event.clientY
      lastX = event.clientX
      lastY = event.clientY
    }
    const onPointerMove = (event: PointerEvent): void => {
      if (!armed || event.pointerId !== pointerId) return
      if (!dragging) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return
        dragging = true
        element.setPointerCapture(pointerId)
        element.style.cursor = "grabbing"
      }
      const width = Math.max(1, element.clientWidth)
      const height = Math.max(1, element.clientHeight)
      const deltaX = event.clientX - lastX
      const deltaY = event.clientY - lastY
      lastX = event.clientX
      lastY = event.clientY
      orbitYaw.current = MathUtils.clamp(
        orbitYaw.current - (deltaX / width) * maxYaw * 2.8,
        -maxYaw,
        maxYaw
      )
      orbitPitch.current = MathUtils.clamp(
        orbitPitch.current - (deltaY / height) * maxYaw * 2.2,
        minPitch,
        maxPitch
      )
      invalidate()
    }
    const cancelDrag = (): void => {
      armed = false
      dragging = false
      if (pointerId >= 0 && element.hasPointerCapture(pointerId)) {
        element.releasePointerCapture(pointerId)
      }
      pointerId = -1
      element.style.cursor = "grab"
    }
    const endDrag = (event: PointerEvent): void => {
      if (event.pointerId !== pointerId) return
      cancelDrag()
    }
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      dolly.current = MathUtils.clamp(
        dolly.current + event.deltaY * 0.0024,
        -1.25,
        1.6
      )
      invalidate()
    }
    const eventTargetsTextControl = (event: KeyboardEvent): boolean => {
      const target = event.target
      return (
        target instanceof Element &&
        Boolean(
          target.closest(
            "input, textarea, select, button, [contenteditable='true'], .spatial-panel, [role='dialog']"
          )
        )
      )
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (eventTargetsTextControl(event)) return
      if (event.key === "Escape") {
        cancelDrag()
        return
      }
      if (event.key === "0" && !event.metaKey && !event.ctrlKey) {
        orbitYaw.current = 0
        orbitPitch.current = 0
        dolly.current = 0
        invalidate()
        return
      }
      if (!event.altKey) return
      const step = MathUtils.degToRad(2)
      if (event.key === "ArrowLeft") {
        orbitYaw.current = MathUtils.clamp(orbitYaw.current + step, -maxYaw, maxYaw)
      } else if (event.key === "ArrowRight") {
        orbitYaw.current = MathUtils.clamp(orbitYaw.current - step, -maxYaw, maxYaw)
      } else if (event.key === "ArrowUp") {
        orbitPitch.current = MathUtils.clamp(orbitPitch.current + step, minPitch, maxPitch)
      } else if (event.key === "ArrowDown") {
        orbitPitch.current = MathUtils.clamp(orbitPitch.current - step, minPitch, maxPitch)
      } else {
        return
      }
      event.preventDefault()
      invalidate()
    }

    element.style.cursor = "grab"
    element.addEventListener("pointerdown", onPointerDown)
    element.addEventListener("pointermove", onPointerMove)
    element.addEventListener("pointerup", endDrag)
    element.addEventListener("pointercancel", endDrag)
    element.addEventListener("pointerleave", cancelDrag)
    element.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("blur", cancelDrag)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      element.style.cursor = ""
      element.removeEventListener("pointerdown", onPointerDown)
      element.removeEventListener("pointermove", onPointerMove)
      element.removeEventListener("pointerup", endDrag)
      element.removeEventListener("pointercancel", endDrag)
      element.removeEventListener("pointerleave", cancelDrag)
      element.removeEventListener("wheel", onWheel)
      window.removeEventListener("blur", cancelDrag)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [gl, invalidate, maxPointerLookDegrees])

  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return
    startPosition.current.copy(camera.position)
    if (!initialized.current) {
      currentTarget.current.set(...resolvedAnchors[focus].target)
    }
    startTarget.current.copy(currentTarget.current)
    startFov.current = camera.fov
    activeFocus.current = focus
    transitionElapsed.current = 0
    transitionActive.current = true
    orbitYaw.current = 0
    orbitPitch.current = 0
    dolly.current = 0
    invalidate()
    // Anchor objects are recompiled when task evidence refreshes. Numeric
    // camera authorship, not object identity, owns transition/reset behavior.
  }, [activeAnchorSignature, camera, focus, invalidate])

  useFrame((_, delta) => {
    if (!(camera instanceof PerspectiveCamera)) return
    const anchor = resolvedAnchors[activeFocus.current]
    const duration = reducedMotion ? 0 : 0.28
    if (transitionActive.current) {
      transitionElapsed.current += delta
      const linear = duration === 0 ? 1 : transitionElapsed.current / duration
      const progress = smootherStep(linear)
      basePosition.lerpVectors(
        startPosition.current,
        basePosition.set(...anchor.position),
        progress
      )
      baseTarget.lerpVectors(
        startTarget.current,
        baseTarget.set(...anchor.target),
        progress
      )
      if (progress < 1 && !reducedMotion) {
        const arc = Math.sin(progress * Math.PI)
        basePosition.y += arc * 1.15
        basePosition.x +=
          arc * (activeFocus.current === "voice" ? -0.65 : 0.48)
      }
      camera.fov = MathUtils.lerp(startFov.current, anchor.fov, progress)
      if (linear >= 1) transitionActive.current = false
    } else {
      basePosition.set(...anchor.position)
      baseTarget.set(...anchor.target)
      camera.fov = anchor.fov
    }

    orbitOffset.copy(basePosition).sub(baseTarget)
    spherical.setFromVector3(orbitOffset)
    spherical.theta += orbitYaw.current
    spherical.phi = MathUtils.clamp(
      spherical.phi + orbitPitch.current,
      0.32,
      Math.PI - 0.32
    )
    spherical.radius = Math.max(4, spherical.radius + dolly.current)
    orbitOffset.setFromSpherical(spherical)
    camera.position.copy(baseTarget).add(orbitOffset)
    currentTarget.current.copy(baseTarget)
    camera.lookAt(currentTarget.current)
    const maxHorizontalFov = MathUtils.degToRad(72)
    const aspectLimitedVerticalFov = MathUtils.radToDeg(
      2 * Math.atan(Math.tan(maxHorizontalFov / 2) / Math.max(1, camera.aspect))
    )
    camera.fov = Math.min(camera.fov, aspectLimitedVerticalFov)
    camera.updateProjectionMatrix()
    initialized.current = true
  }, -2)

  return null
}

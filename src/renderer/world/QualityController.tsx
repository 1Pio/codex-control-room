import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useRef } from "react"
import { PCFShadowMap, Quaternion, Vector3 } from "three"
import { calculateWorldDpr } from "./quality"
import type { WorldFrameMetrics, WorldQualityProfile } from "./types"

export function QualityController({
  quality,
  reducedMotion
}: {
  quality: WorldQualityProfile
  reducedMotion: boolean
}): null {
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  const setDpr = useThree((state) => state.setDpr)
  const invalidate = useThree((state) => state.invalidate)

  useEffect(() => {
    const update = (): void => {
      setDpr(
        calculateWorldDpr(
          size.width,
          size.height,
          window.devicePixelRatio,
          quality
        )
      )
    }
    update()
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  }, [quality, setDpr, size.height, size.width])

  useEffect(() => {
    gl.shadowMap.enabled = true
    gl.shadowMap.type = PCFShadowMap
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
  }, [gl])

  useEffect(() => {
    if (reducedMotion) return
    let animationFrame: number | undefined
    let previousTime = performance.now()
    const frameInterval = 1000 / quality.animationFps
    const stop = (): void => {
      if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame)
      animationFrame = undefined
    }
    const tick = (time: number): void => {
      const elapsed = time - previousTime
      if (elapsed >= frameInterval) {
        previousTime = time - (elapsed % frameInterval)
        invalidate()
      }
      animationFrame = window.requestAnimationFrame(tick)
    }
    const start = (): void => {
      stop()
      if (document.visibilityState === "visible") {
        previousTime = performance.now()
        animationFrame = window.requestAnimationFrame(tick)
      }
    }
    const handleVisibility = (): void =>
      document.visibilityState === "visible" ? start() : stop()
    start()
    document.addEventListener("visibilitychange", handleVisibility)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", handleVisibility)
    }
  }, [invalidate, quality.animationFps, reducedMotion])

  return null
}

export function ShadowInvalidator({
  revision,
  active
}: {
  revision: string
  active: boolean
}): null {
  const gl = useThree((state) => state.gl)
  const previousPosition = useRef(new Vector3(Number.POSITIVE_INFINITY, 0, 0))
  const previousQuaternion = useRef(new Quaternion())

  useEffect(() => {
    if (active) gl.shadowMap.needsUpdate = true
  }, [active, gl, revision])

  useFrame(({ camera }) => {
    if (!active) return
    const moved = previousPosition.current.distanceToSquared(camera.position) > 0.0036
    const turned = previousQuaternion.current.angleTo(camera.quaternion) > 0.006
    if (!moved && !turned) return
    previousPosition.current.copy(camera.position)
    previousQuaternion.current.copy(camera.quaternion)
    gl.shadowMap.needsUpdate = true
  }, -0.5)

  return null
}

export function FrameMetrics({
  quality,
  onMetrics
}: {
  quality: WorldQualityProfile
  onMetrics?: (metrics: WorldFrameMetrics) => void
}): null {
  const samples = useRef<number[]>([])

  useFrame(({ gl }, delta) => {
    if (!onMetrics) return
    samples.current.push(delta * 1000)
    if (samples.current.length < 120) return

    const sorted = [...samples.current].sort((left, right) => left - right)
    const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
    onMetrics({
      targetFps: quality.animationFps,
      p95FrameIntervalMs: sorted[p95Index] ?? 0,
      drawCalls: gl.info.render.calls,
      triangles: gl.info.render.triangles
    })
    samples.current = []
  })

  return null
}

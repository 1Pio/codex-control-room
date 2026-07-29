import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useRef } from "react"
import { PCFShadowMap } from "three"
import { calculateWorldDpr } from "./quality"
import type { WorldFrameMetrics, WorldQualityProfile } from "./types"

export function nextScheduledFrameTime(
  previousTime: number,
  currentTime: number,
  targetFps: 30 | 60
): number | null {
  const frameInterval = 1000 / targetFps
  const elapsed = currentTime - previousTime
  if (elapsed < frameInterval) return null
  return currentTime - (elapsed % frameInterval)
}

export function shadowRefreshIsDue(
  previousTime: number,
  currentTime: number,
  refreshHz: 0 | 4 | 8 | 15
): boolean {
  if (refreshHz === 0 || !Number.isFinite(previousTime)) return false
  return currentTime - previousTime >= 1 / refreshHz
}

export function percentile(samples: readonly number[], quantile: number): number {
  if (samples.length === 0) return 0
  const sorted = [...samples].sort((left, right) => left - right)
  const boundedQuantile = Math.min(1, Math.max(0, quantile))
  const index = Math.ceil((sorted.length - 1) * boundedQuantile)
  return sorted[index] ?? 0
}

function observeDisplayScale(onChange: () => void): () => void {
  let resolutionQuery: MediaQueryList | undefined

  const handleResolutionChange = (): void => {
    resolutionQuery?.removeEventListener("change", handleResolutionChange)
    resolutionQuery = undefined
    onChange()
    bindResolutionQuery()
  }
  const bindResolutionQuery = (): void => {
    if (typeof window.matchMedia !== "function") return
    resolutionQuery = window.matchMedia(
      `(resolution: ${window.devicePixelRatio}dppx)`
    )
    resolutionQuery.addEventListener("change", handleResolutionChange)
  }

  bindResolutionQuery()
  window.addEventListener("resize", onChange)
  window.visualViewport?.addEventListener("resize", onChange)
  return () => {
    resolutionQuery?.removeEventListener("change", handleResolutionChange)
    window.removeEventListener("resize", onChange)
    window.visualViewport?.removeEventListener("resize", onChange)
  }
}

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
    return observeDisplayScale(update)
  }, [quality, setDpr, size.height, size.width])

  useEffect(() => {
    gl.shadowMap.enabled = true
    gl.shadowMap.type = PCFShadowMap
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
  }, [gl])

  useEffect(() => {
    let animationFrame: number | undefined
    let previousTime = performance.now()
    const stop = (): void => {
      if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame)
      animationFrame = undefined
    }
    const tick = (time: number): void => {
      const nextTime = nextScheduledFrameTime(
        previousTime,
        time,
        quality.animationFps
      )
      if (nextTime !== null) {
        previousTime = nextTime
        invalidate()
      }
      animationFrame = window.requestAnimationFrame(tick)
    }
    const start = (): void => {
      stop()
      if (document.visibilityState === "visible") {
        previousTime = performance.now()
        invalidate()
        animationFrame = window.requestAnimationFrame(tick)
      }
    }
    const handleVisibility = (): void => {
      if (document.visibilityState !== "visible") {
        stop()
        return
      }
      if (reducedMotion) {
        invalidate()
        return
      }
      start()
    }
    if (reducedMotion) {
      invalidate()
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = undefined
        invalidate()
      })
    } else {
      start()
    }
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
  active,
  refreshHz = 0
}: {
  revision: string
  active: boolean
  refreshHz?: 0 | 4 | 8 | 15
}): null {
  const gl = useThree((state) => state.gl)
  const previousRefresh = useRef(Number.NaN)

  useEffect(() => {
    if (active) gl.shadowMap.needsUpdate = true
    previousRefresh.current = Number.NaN
  }, [active, gl, refreshHz, revision])

  useFrame(({ clock }) => {
    if (!active || refreshHz === 0) return
    const currentTime = clock.elapsedTime
    if (!Number.isFinite(previousRefresh.current)) {
      previousRefresh.current = currentTime
      return
    }
    if (!shadowRefreshIsDue(previousRefresh.current, currentTime, refreshHz)) {
      return
    }
    previousRefresh.current = currentTime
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
  const maximumDrawCalls = useRef(0)
  const maximumTriangles = useRef(0)

  useFrame(({ gl }, delta) => {
    if (!onMetrics) return
    samples.current.push(delta * 1000)
    maximumDrawCalls.current = Math.max(
      maximumDrawCalls.current,
      gl.info.render.calls
    )
    maximumTriangles.current = Math.max(
      maximumTriangles.current,
      gl.info.render.triangles
    )
    if (samples.current.length < quality.animationFps * 2) return

    onMetrics({
      targetFps: quality.animationFps,
      p95FrameIntervalMs: percentile(samples.current, 0.95),
      drawCalls: maximumDrawCalls.current,
      triangles: maximumTriangles.current
    })
    samples.current = []
    maximumDrawCalls.current = 0
    maximumTriangles.current = 0
  })

  return null
}

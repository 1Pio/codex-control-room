import { Canvas } from "@react-three/fiber"
import { useEffect, useMemo, useState, type ReactElement } from "react"
import { DEFAULT_CAMERA_ANCHORS } from "./defaults"
import { resolveDayCycle } from "./dayCycle"
import { calculateWorldDpr, resolveWorldQuality } from "./quality"
import type { WorldCanvasProps } from "./types"
import { useWorldReducedMotion } from "./useReducedMotion"
import { WorldScene } from "./WorldScene"

export function WorldCanvas({
  focus,
  timezone,
  worldModel,
  instant,
  dayPhaseOverride,
  reducedMotion: reducedMotionOverride,
  quality: qualitySetting,
  cameraAnchors,
  panelAnchors,
  maxPointerLookDegrees,
  className,
  style,
  onPanelProjectionChange,
  onInstrumentProjectionChange,
  onFrameMetrics,
  onSelectSession
}: WorldCanvasProps): ReactElement {
  const reducedMotion = useWorldReducedMotion(reducedMotionOverride)
  const quality = useMemo(
    () => resolveWorldQuality(qualitySetting),
    [qualitySetting]
  )
  const safeInitialDpr =
    typeof window === "undefined"
      ? Math.min(1, quality.dprCap)
      : calculateWorldDpr(
          window.innerWidth,
          window.innerHeight,
          window.devicePixelRatio,
          quality
        )
  const [clockTick, setClockTick] = useState(0)

  useEffect(() => {
    if (instant !== undefined || dayPhaseOverride !== undefined) return
    const timer = window.setInterval(() => setClockTick((tick) => tick + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [dayPhaseOverride, instant])

  const dayCycle = useMemo(
    () =>
      resolveDayCycle({
        timezone,
        instant,
        phaseOverride: dayPhaseOverride
      }),
    [clockTick, dayPhaseOverride, instant, timezone]
  )
  const camera = cameraAnchors?.[focus] ?? DEFAULT_CAMERA_ANCHORS[focus]
  return (
    <Canvas
      className={className}
      style={{ width: "100%", height: "100%", background: "#101c20", ...style }}
      camera={{ position: [...camera.position], fov: camera.fov, near: 0.1, far: 130 }}
      dpr={safeInitialDpr}
      frameloop="demand"
      shadows="percentage"
      gl={{
        alpha: false,
        antialias: quality.antialias,
        powerPreference: "high-performance"
      }}
    >
      <WorldScene
        focus={focus}
        worldModel={worldModel}
        dayCycle={dayCycle}
        quality={quality}
        reducedMotion={reducedMotion}
        cameraAnchors={cameraAnchors}
        panelAnchors={panelAnchors}
        maxPointerLookDegrees={maxPointerLookDegrees}
        onPanelProjectionChange={onPanelProjectionChange}
        onInstrumentProjectionChange={onInstrumentProjectionChange}
        onFrameMetrics={onFrameMetrics}
        onSelectSession={onSelectSession}
      />
    </Canvas>
  )
}

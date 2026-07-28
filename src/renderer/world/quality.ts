import type {
  WorldQualityName,
  WorldQualityProfile,
  WorldQualitySetting
} from "./types"

export const WORLD_QUALITY_PROFILES: Readonly<
  Record<WorldQualityName, WorldQualityProfile>
> = {
  high: {
    name: "high",
    dprCap: 1.5,
    maxDrawingBufferPixels: 3_700_000,
    shadowMapSize: 1024,
    foliageInstances: 720,
    animationFps: 60,
    antialias: true
  },
  balanced: {
    name: "balanced",
    dprCap: 1.35,
    maxDrawingBufferPixels: 3_000_000,
    shadowMapSize: 1024,
    foliageInstances: 560,
    animationFps: 60,
    antialias: true
  },
  remote: {
    name: "remote",
    dprCap: 1,
    maxDrawingBufferPixels: 2_100_000,
    shadowMapSize: 512,
    foliageInstances: 360,
    animationFps: 30,
    antialias: false
  },
  low: {
    name: "low",
    dprCap: 1,
    maxDrawingBufferPixels: 1_500_000,
    shadowMapSize: 512,
    foliageInstances: 240,
    animationFps: 30,
    antialias: false
  }
}

export function resolveWorldQuality(
  setting: WorldQualitySetting = "balanced"
): WorldQualityProfile {
  if (typeof setting === "string") {
    return { ...WORLD_QUALITY_PROFILES[setting] }
  }

  const custom: WorldQualityProfile = {
    ...WORLD_QUALITY_PROFILES.balanced,
    ...setting,
    name: "custom"
  }
  custom.dprCap = Math.min(1.5, Math.max(0.5, custom.dprCap))
  custom.maxDrawingBufferPixels = Math.min(
    3_700_000,
    Math.max(900_000, custom.maxDrawingBufferPixels)
  )
  custom.foliageInstances = Math.round(
    Math.min(900, Math.max(0, custom.foliageInstances))
  )
  custom.shadowMapSize = custom.shadowMapSize === 512 ? 512 : 1024
  custom.animationFps = custom.animationFps === 30 ? 30 : 60
  return custom
}

export function calculateWorldDpr(
  width: number,
  height: number,
  deviceDpr: number,
  quality: WorldQualityProfile
): number {
  const cssPixels = Math.max(1, width * height)
  const pixelLimitedDpr = Math.sqrt(
    quality.maxDrawingBufferPixels / cssPixels
  )
  return Math.max(0.05, Math.min(deviceDpr, quality.dprCap, pixelLimitedDpr))
}

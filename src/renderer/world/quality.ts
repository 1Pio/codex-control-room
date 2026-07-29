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
    terrainSegments: [128, 112],
    meadowInstances: 3_600,
    foliageInstances: 3_600,
    treeInstances: 120,
    shadowMapSize: 2048,
    shadowRefreshHz: 15,
    atmosphereSteps: 8,
    atmosphereScale: 0.5,
    animationFps: 60,
    antialias: true
  },
  balanced: {
    name: "balanced",
    dprCap: 1.35,
    maxDrawingBufferPixels: 3_000_000,
    terrainSegments: [96, 80],
    meadowInstances: 2_200,
    foliageInstances: 2_200,
    treeInstances: 80,
    shadowMapSize: 1024,
    shadowRefreshHz: 8,
    atmosphereSteps: 0,
    atmosphereScale: 1,
    animationFps: 60,
    antialias: true
  },
  remote: {
    name: "remote",
    dprCap: 1,
    maxDrawingBufferPixels: 2_100_000,
    terrainSegments: [72, 60],
    meadowInstances: 1_000,
    foliageInstances: 1_000,
    treeInstances: 48,
    shadowMapSize: 512,
    shadowRefreshHz: 4,
    atmosphereSteps: 0,
    atmosphereScale: 1,
    animationFps: 30,
    antialias: false
  },
  low: {
    name: "low",
    dprCap: 1,
    maxDrawingBufferPixels: 1_500_000,
    terrainSegments: [48, 40],
    meadowInstances: 400,
    foliageInstances: 400,
    treeInstances: 24,
    shadowMapSize: 512,
    shadowRefreshHz: 0,
    atmosphereSteps: 0,
    atmosphereScale: 1,
    animationFps: 30,
    antialias: false
  }
}

const SHADOW_REFRESH_RATES = [0, 4, 8, 15] as const

function clampInteger(value: number, minimum: number, maximum: number): number {
  return Math.round(Math.min(maximum, Math.max(minimum, value)))
}

function closestShadowRefreshRate(value: number): 0 | 4 | 8 | 15 {
  return SHADOW_REFRESH_RATES.reduce((closest, candidate) =>
    Math.abs(candidate - value) < Math.abs(closest - value)
      ? candidate
      : closest
  )
}

export function resolveWorldQuality(
  setting: WorldQualitySetting = "balanced"
): WorldQualityProfile {
  if (typeof setting === "string") {
    const profile = WORLD_QUALITY_PROFILES[setting]
    return {
      ...profile,
      terrainSegments: [...profile.terrainSegments]
    }
  }

  const requestedMeadowInstances =
    setting.meadowInstances ??
    setting.foliageInstances ??
    WORLD_QUALITY_PROFILES.balanced.meadowInstances
  const custom: WorldQualityProfile = {
    ...WORLD_QUALITY_PROFILES.balanced,
    ...setting,
    terrainSegments: setting.terrainSegments
      ? [...setting.terrainSegments]
      : [...WORLD_QUALITY_PROFILES.balanced.terrainSegments],
    meadowInstances: requestedMeadowInstances,
    foliageInstances: requestedMeadowInstances,
    name: "custom"
  }
  custom.dprCap = Math.min(1.5, Math.max(0.5, custom.dprCap))
  custom.maxDrawingBufferPixels = Math.min(
    3_700_000,
    Math.max(900_000, custom.maxDrawingBufferPixels)
  )
  custom.terrainSegments = [
    clampInteger(custom.terrainSegments[0], 32, 128),
    clampInteger(custom.terrainSegments[1], 32, 112)
  ]
  custom.meadowInstances = clampInteger(
    custom.meadowInstances,
    0,
    WORLD_QUALITY_PROFILES.high.meadowInstances
  )
  custom.foliageInstances = custom.meadowInstances
  custom.treeInstances = clampInteger(
    custom.treeInstances,
    0,
    WORLD_QUALITY_PROFILES.high.treeInstances
  )
  custom.shadowMapSize =
    custom.shadowMapSize >= 2048
      ? 2048
      : custom.shadowMapSize >= 1024
        ? 1024
        : 512
  custom.shadowRefreshHz = closestShadowRefreshRate(custom.shadowRefreshHz)
  custom.atmosphereSteps = custom.atmosphereSteps === 8 ? 8 : 0
  custom.atmosphereScale = custom.atmosphereScale === 0.5 ? 0.5 : 1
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

import { describe, expect, it } from "vitest"
import {
  WORLD_QUALITY_PROFILES,
  calculateWorldDpr,
  resolveWorldQuality
} from "./quality"

describe("Wind Garden quality profiles", () => {
  it("exposes the complete renderer budget for each public profile", () => {
    expect(WORLD_QUALITY_PROFILES.high).toMatchObject({
      terrainSegments: [128, 112],
      meadowInstances: 3_600,
      foliageInstances: 3_600,
      treeInstances: 120,
      shadowMapSize: 2048,
      shadowRefreshHz: 15,
      atmosphereSteps: 8,
      atmosphereScale: 0.5,
      animationFps: 60,
      dprCap: 1.5,
      maxDrawingBufferPixels: 3_700_000
    })
    expect(WORLD_QUALITY_PROFILES.balanced).toMatchObject({
      terrainSegments: [96, 80],
      meadowInstances: 2_200,
      treeInstances: 80,
      shadowMapSize: 1024,
      shadowRefreshHz: 8,
      atmosphereSteps: 0
    })
    expect(WORLD_QUALITY_PROFILES.remote).toMatchObject({
      terrainSegments: [72, 60],
      meadowInstances: 1_000,
      treeInstances: 48,
      shadowMapSize: 512,
      shadowRefreshHz: 4,
      animationFps: 30
    })
    expect(WORLD_QUALITY_PROFILES.low).toMatchObject({
      terrainSegments: [48, 40],
      meadowInstances: 400,
      treeInstances: 24,
      shadowMapSize: 512,
      shadowRefreshHz: 0,
      animationFps: 30
    })
  })

  it("keeps the legacy foliage alias synchronized with meadow overrides", () => {
    const legacy = resolveWorldQuality({ foliageInstances: 740 })
    const preferred = resolveWorldQuality({
      foliageInstances: 740,
      meadowInstances: 1_280
    })

    expect(legacy.meadowInstances).toBe(740)
    expect(legacy.foliageInstances).toBe(740)
    expect(preferred.meadowInstances).toBe(1_280)
    expect(preferred.foliageInstances).toBe(1_280)
  })

  it("normalizes custom budgets to supported renderer limits", () => {
    const quality = resolveWorldQuality({
      terrainSegments: [999, 4],
      meadowInstances: 12_000,
      treeInstances: 800,
      shadowMapSize: 2048,
      shadowRefreshHz: 15,
      atmosphereSteps: 8,
      atmosphereScale: 0.5,
      animationFps: 60
    })

    expect(quality.terrainSegments).toEqual([128, 32])
    expect(quality.meadowInstances).toBe(3_600)
    expect(quality.foliageInstances).toBe(3_600)
    expect(quality.treeInstances).toBe(120)
    expect(quality.shadowMapSize).toBe(2048)
    expect(quality.shadowRefreshHz).toBe(15)
    expect(quality.atmosphereSteps).toBe(8)
    expect(quality.atmosphereScale).toBe(0.5)
  })

  it("preserves the drawing-buffer cap on Mac Virtual Display ultrawide", () => {
    const quality = resolveWorldQuality("remote")
    const dpr = calculateWorldDpr(5_120, 1_440, 2, quality)

    expect(5_120 * 1_440 * dpr * dpr).toBeLessThanOrEqual(
      quality.maxDrawingBufferPixels + 1
    )
    expect(dpr).toBeCloseTo(0.5337, 3)
  })
})

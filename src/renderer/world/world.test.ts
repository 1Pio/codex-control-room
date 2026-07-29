import { describe, expect, it } from "vitest"
import { resolveDayCycle } from "./dayCycle"
import {
  createFoliageBladeGeometry,
  createFoliageTransforms,
  createGroveTransforms,
  createTerracedBasinGeometry,
  createWaterRibbonGeometry,
  waterCenterAt
} from "./geometry"
import { calculateWorldDpr, resolveWorldQuality } from "./quality"
import { WorldCanvas, WorldScene } from "./index"

describe("public world slice", () => {
  it("exports both the canvas wrapper and embeddable scene", () => {
    expect(WorldCanvas).toBeTypeOf("function")
    expect(WorldScene).toBeTypeOf("function")
  })
})

describe("day cycle", () => {
  it("uses the configured civil timezone", () => {
    const cycle = resolveDayCycle({
      timezone: "Asia/Dubai",
      instant: "2026-07-29T00:00:00.000Z"
    })

    expect(cycle.localTimeLabel).toBe("04:00")
    expect(cycle.phase).toBeCloseTo(1 / 6, 5)
  })

  it("wraps deterministic phase overrides", () => {
    const cycle = resolveDayCycle({
      timezone: "UTC",
      phaseOverride: 1.25,
      instant: 0
    })

    expect(cycle.phase).toBeCloseTo(0.25, 8)
    expect(cycle.sunElevation).toBeCloseTo(0, 8)
  })
})

describe("quality budget", () => {
  it("caps both DPR and drawing-buffer area", () => {
    const quality = resolveWorldQuality("high")
    const dpr = calculateWorldDpr(3024, 1964, 2, quality)

    expect(dpr).toBeLessThanOrEqual(quality.dprCap)
    expect(3024 * 1964 * dpr * dpr).toBeLessThanOrEqual(
      quality.maxDrawingBufferPixels + 1
    )
  })

  it("can drop below quarter DPR on an ultrawide buffer", () => {
    const quality = resolveWorldQuality("low")
    const dpr = calculateWorldDpr(10_240, 2_880, 2, quality)

    expect(dpr).toBeLessThan(0.25)
    expect(10_240 * 2_880 * dpr * dpr).toBeLessThanOrEqual(
      quality.maxDrawingBufferPixels + 1
    )
  })

  it("does not let custom hooks exceed the renderer hard caps", () => {
    const quality = resolveWorldQuality({
      dprCap: 3,
      maxDrawingBufferPixels: 12_000_000,
      foliageInstances: 4_000
    })

    expect(quality.dprCap).toBe(1.5)
    expect(quality.maxDrawingBufferPixels).toBe(3_700_000)
    expect(quality.foliageInstances).toBe(3_600)
  })
})

describe("procedural world geometry", () => {
  it("stays inside the lean baseline triangle budget", () => {
    const terrain = createTerracedBasinGeometry()
    const water = createWaterRibbonGeometry()
    const foliage = createFoliageBladeGeometry()
    const terrainTriangles = terrain.getAttribute("position").count / 3
    const waterTriangles = (water.index?.count ?? 0) / 3
    const foliageTriangles =
      (foliage.getAttribute("position").count / 3) * 560

    expect(terrainTriangles + waterTriangles + foliageTriangles).toBeLessThan(
      20_000
    )
    terrain.dispose()
    water.dispose()
    foliage.dispose()
  })

  it("places the requested deterministic foliage away from the water", () => {
    const first = createFoliageTransforms(560)
    const second = createFoliageTransforms(560)

    expect(first).toHaveLength(560)
    expect(second).toEqual(first)
    expect(
      first.every((plant) => Math.abs(plant.x - waterCenterAt(plant.z)) >= 2.7)
    ).toBe(true)
  })

  it("builds deterministic grove anchors away from the water", () => {
    const first = createGroveTransforms(24)
    const second = createGroveTransforms(24)

    expect(first).toHaveLength(24)
    expect(second).toEqual(first)
    expect(
      first.every((tree) => Math.abs(tree.x - waterCenterAt(tree.z)) >= 4.2)
    ).toBe(true)
  })
})

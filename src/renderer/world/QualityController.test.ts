import { describe, expect, it } from "vitest"
import {
  nextScheduledFrameTime,
  percentile,
  shadowRefreshIsDue
} from "./QualityController"

describe("quality frame scheduling", () => {
  it("paces 60 Hz invalidation without accumulating delayed-frame drift", () => {
    expect(nextScheduledFrameTime(0, 10, 60)).toBeNull()
    expect(nextScheduledFrameTime(0, 16.7, 60)).toBeCloseTo(16.6667, 3)
    expect(nextScheduledFrameTime(16.6667, 50.2, 60)).toBeCloseTo(50, 3)
  })

  it("paces 30 Hz invalidation independently from display refresh", () => {
    expect(nextScheduledFrameTime(0, 32, 30)).toBeNull()
    expect(nextScheduledFrameTime(0, 34, 30)).toBeCloseTo(33.3333, 3)
  })
})

describe("shadow refresh scheduling", () => {
  it("uses an explicit canopy cadence rather than view-camera movement", () => {
    expect(shadowRefreshIsDue(1, 1.06, 15)).toBe(false)
    expect(shadowRefreshIsDue(1, 1.07, 15)).toBe(true)
    expect(shadowRefreshIsDue(1, 2, 0)).toBe(false)
    expect(shadowRefreshIsDue(Number.NaN, 2, 8)).toBe(false)
  })
})

describe("frame metrics", () => {
  it("calculates a stable percentile without mutating its samples", () => {
    const samples = [24, 8, 16, 12]

    expect(percentile(samples, 0.95)).toBe(24)
    expect(percentile(samples, 0.5)).toBe(16)
    expect(percentile([], 0.95)).toBe(0)
    expect(samples).toEqual([24, 8, 16, 12])
  })
})

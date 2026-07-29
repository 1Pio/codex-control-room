import { describe, expect, it } from "vitest"
import {
  applyPanelMatrix3d,
  solvePanelMatrix3d,
  type PanelScreenCorners
} from "./PanelBridge"

function corners(
  points: readonly [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number]
  ]
): PanelScreenCorners {
  return points.map(([x, y]) => ({ x, y, depth: 0.2 })) as unknown as PanelScreenCorners
}

function expectCornerAlignment(
  width: number,
  height: number,
  target: PanelScreenCorners,
  tolerance = 1.5
): void {
  const matrix = solvePanelMatrix3d(width, height, target)
  expect(matrix).not.toBeNull()
  if (!matrix) return
  const localCorners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height]
  ] as const
  localCorners.forEach(([x, y], index) => {
    const actual = applyPanelMatrix3d(matrix, x, y)
    expect(actual).not.toBeNull()
    if (!actual) return
    expect(Math.hypot(actual.x - target[index].x, actual.y - target[index].y)).toBeLessThanOrEqual(
      tolerance
    )
  })
}

describe("PanelBridge projective mapping", () => {
  it("keeps a front-parallel panel at identity", () => {
    const target = corners([
      [0, 0],
      [800, 0],
      [800, 500],
      [0, 500]
    ])
    const matrix = solvePanelMatrix3d(800, 500, target)

    expect(matrix).toEqual([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ])
    expectCornerAlignment(800, 500, target)
  })

  it("maps a translated front-parallel panel", () => {
    const target = corners([
      [137.25, 82.5],
      [937.25, 82.5],
      [937.25, 582.5],
      [137.25, 582.5]
    ])
    const matrix = solvePanelMatrix3d(800, 500, target)

    expect(matrix?.[12]).toBeCloseTo(137.25)
    expect(matrix?.[13]).toBeCloseTo(82.5)
    expectCornerAlignment(800, 500, target)
  })

  it("maps a perspective-narrowed yawed panel without reducing it to a bounding box", () => {
    const target = corners([
      [184, 112],
      [812, 155],
      [790, 608],
      [124, 674]
    ])
    const matrix = solvePanelMatrix3d(960, 620, target)

    expect(matrix).not.toBeNull()
    expect(Math.abs(matrix?.[3] ?? 0) + Math.abs(matrix?.[7] ?? 0)).toBeGreaterThan(0)
    expectCornerAlignment(960, 620, target)
  })

  it("aligns every corner of a strong but valid projective quad within 1.5 pixels", () => {
    const target = corners([
      [48.4, 96.1],
      [1208.7, 38.8],
      [1050.2, 741.9],
      [164.6, 650.3]
    ])

    expectCornerAlignment(1080, 640, target, 1.5)
  })

  it("accepts a large settled Electron detail quad", () => {
    const target = corners([
      [480.4894592716613, 216.50033772664167],
      [1951.5105407283386, 216.50033772664167],
      [1951.5105407283386, 1087.4996622733584],
      [480.4894592716613, 1087.4996622733584]
    ])

    expectCornerAlignment(1400, 829, target, 0.5)
  })

  it("rejects degenerate, folded, non-finite, and invalid source geometry", () => {
    const collinear = corners([
      [0, 0],
      [100, 0],
      [200, 0],
      [300, 0]
    ])
    const folded = corners([
      [0, 0],
      [100, 100],
      [0, 100],
      [100, 0]
    ])
    const nonFinite = corners([
      [0, 0],
      [100, 0],
      [100, Number.NaN],
      [0, 100]
    ])

    expect(solvePanelMatrix3d(800, 500, collinear)).toBeNull()
    expect(solvePanelMatrix3d(800, 500, folded)).toBeNull()
    expect(solvePanelMatrix3d(800, 500, nonFinite)).toBeNull()
    expect(solvePanelMatrix3d(0, 500, corners([[0, 0], [1, 0], [1, 1], [0, 1]]))).toBeNull()
  })
})

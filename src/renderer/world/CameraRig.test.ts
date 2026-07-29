import { describe, expect, it } from "vitest"
import { cameraAnchorSignature } from "./CameraRig"

describe("CameraRig authored anchor identity", () => {
  it("ignores new object identity when the authored camera is unchanged", () => {
    const first = {
      position: [0, 7, 18] as const,
      target: [0, 4, -2] as const,
      fov: 40
    }
    const refreshed = {
      position: [...first.position] as readonly [number, number, number],
      target: [...first.target] as readonly [number, number, number],
      fov: first.fov
    }

    expect(cameraAnchorSignature("overview", first)).toBe(
      cameraAnchorSignature("overview", refreshed)
    )
  })

  it("changes only for a new focus or authored numeric camera", () => {
    const anchor = {
      position: [0, 7, 18] as const,
      target: [0, 4, -2] as const,
      fov: 40
    }

    expect(cameraAnchorSignature("project", anchor)).not.toBe(
      cameraAnchorSignature("overview", anchor)
    )
    expect(cameraAnchorSignature("overview", anchor)).not.toBe(
      cameraAnchorSignature("overview", { ...anchor, fov: 41 })
    )
  })
})

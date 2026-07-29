import type {
  WorldCameraAnchor,
  WorldFocus,
  WorldPanelAnchor
} from "./types"

export const DEFAULT_CAMERA_ANCHORS: Readonly<
  Record<WorldFocus, WorldCameraAnchor>
> = {
  overview: {
    position: [0, 8.2, 24],
    target: [0, 5, -2.1],
    fov: 42
  },
  project: {
    position: [0, 5.8, 17],
    target: [0, 4.9, -2.1],
    fov: 38
  },
  voice: {
    position: [0, 7.5, 15.5],
    target: [0, 7.4, -0.3],
    fov: 35
  }
}

export const DEFAULT_PANEL_ANCHORS: readonly WorldPanelAnchor[] = [
  {
    id: "overview-attention",
    focus: "overview",
    position: [0, 5, -2.2],
    size: [15.2, 9.6],
    rotation: [0, 0, 0],
    visibleIn: ["overview"]
  },
  {
    id: "project-thread",
    focus: "project",
    position: [0, 4.9, -2.1],
    size: [20, 11],
    rotation: [0, 0, 0],
    visibleIn: ["project"]
  },
  {
    id: "voice-source",
    focus: "project",
    position: [7.3, 4.2, -1.2],
    size: [8.5, 1.7],
    rotation: [0, -0.18, 0],
    visibleIn: ["voice"]
  },
  {
    id: "voice-exchange",
    focus: "voice",
    position: [0, 7.4, -0.3],
    size: [10.2, 6.1],
    rotation: [0, 0, 0],
    visibleIn: ["voice"]
  }
]

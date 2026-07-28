import type {
  WorldCameraAnchor,
  WorldFocus,
  WorldPanelAnchor
} from "./types"

export const DEFAULT_CAMERA_ANCHORS: Readonly<
  Record<WorldFocus, WorldCameraAnchor>
> = {
  overview: {
    position: [0, 18.5, 30],
    target: [0, 1.3, -1],
    fov: 44
  },
  project: {
    position: [8.5, 10.5, 17.5],
    target: [0, 3.8, -2],
    fov: 40
  },
  voice: {
    position: [-4.2, 11.5, 15.5],
    target: [0, 6.2, -0.5],
    fov: 36
  }
}

export const DEFAULT_PANEL_ANCHORS: readonly WorldPanelAnchor[] = [
  {
    id: "overview-attention",
    focus: "overview",
    position: [-4.8, 5.1, -2.2],
    size: [16, 15],
    visibleIn: ["overview"]
  },
  {
    id: "project-thread",
    focus: "project",
    position: [0, 4.25, -2.1],
    size: [20, 11],
    visibleIn: ["project"]
  },
  {
    id: "voice-source",
    focus: "project",
    position: [1.8, 2.75, -0.9],
    size: [8.5, 1.7],
    visibleIn: ["voice"]
  },
  {
    id: "voice-exchange",
    focus: "voice",
    position: [0, 7.65, -0.25],
    size: [10.2, 6.1],
    visibleIn: ["voice"]
  }
]

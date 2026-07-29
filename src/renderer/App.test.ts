import { describe, expect, it } from "vitest";

import { resizedPanelPlacement, translatedPanelPlacement } from "./App";
import type { WorldPanelAnchor, WorldPanelProjection } from "./world";

describe("spatial panel arrangement math", () => {
  const anchor: WorldPanelAnchor = {
    id: "project-thread",
    focus: "project",
    position: [0, 0, 0],
    size: [10, 5],
  };
  const projection: WorldPanelProjection = {
    id: "project-thread",
    x: 500,
    y: 300,
    width: 400,
    height: 200,
    baseWidth: 800,
    baseHeight: 400,
    matrix3d: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    corners: [
      { x: 300, y: 200, depth: 0 },
      { x: 700, y: 200, depth: 0 },
      { x: 700, y: 400, depth: 0 },
      { x: 300, y: 400, depth: 0 },
    ],
    depth: 0,
    visible: true,
    active: true,
  };

  it("converts screen drag into panel-local world translation", () => {
    expect(translatedPanelPlacement(
      { offsetX: 0, offsetY: 0, scale: 1 },
      anchor,
      projection,
      80,
      -40,
    )).toEqual({ offsetX: 2, offsetY: 1, scale: 1 });
  });

  it("scales along the projected bottom-right diagonal", () => {
    expect(resizedPanelPlacement(
      { offsetX: 0, offsetY: 0, scale: 1 },
      projection,
      40,
      20,
    ).scale).toBeCloseTo(1.2, 8);
  });
});

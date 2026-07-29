import { describe, expect, it } from "vitest";

import type { WorldPanelAnchor } from "./types";
import { arrangeWorldPanelAnchor } from "./panelArrangement";

const anchor: WorldPanelAnchor = {
  id: "project-thread",
  focus: "project",
  position: [10, 4, -3],
  size: [8, 5],
  contentSize: [960, 600],
  rotation: [0, Math.PI / 2, 0],
};

describe("arrangeWorldPanelAnchor", () => {
  it("moves in panel-local axes and uniformly scales the physical quad", () => {
    const arranged = arrangeWorldPanelAnchor(anchor, {
      offsetX: 2,
      offsetY: -1,
      scale: 1.25,
    });

    expect(arranged.position[0]).toBeCloseTo(10, 8);
    expect(arranged.position[1]).toBeCloseTo(3, 8);
    expect(arranged.position[2]).toBeCloseTo(-5, 8);
    expect(arranged.size).toEqual([10, 6.25]);
    expect(arranged.contentSize).toEqual([960, 600]);
  });

  it("clamps extreme placement before changing the anchor", () => {
    const arranged = arrangeWorldPanelAnchor(
      { ...anchor, rotation: [0, 0, 0] },
      { offsetX: 100, offsetY: -100, scale: 100 },
    );

    expect(arranged.position).toEqual([16, 0, -3]);
    expect(arranged.size[0]).toBeCloseTo(10.24, 8);
    expect(arranged.size[1]).toBeCloseTo(6.4, 8);
  });
});

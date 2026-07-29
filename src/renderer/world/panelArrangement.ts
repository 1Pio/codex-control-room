import { Euler, Vector3 } from "three";

import {
  clampSpatialPanelPlacement,
  type SpatialPanelPlacement,
} from "../../shared";
import type { WorldPanelAnchor } from "./types";

/**
 * Applies app-owned placement to the physical world quad. DOM placement still
 * comes exclusively from PanelBridge's projection of this adjusted anchor.
 */
export function arrangeWorldPanelAnchor(
  anchor: WorldPanelAnchor,
  input: SpatialPanelPlacement,
): WorldPanelAnchor {
  const placement = clampSpatialPanelPlacement(input);
  const rotation = anchor.rotation ?? [0, 0, 0];
  const localOffset = new Vector3(placement.offsetX, placement.offsetY, 0)
    .applyEuler(new Euler(rotation[0], rotation[1], rotation[2]));
  const contentSize = anchor.contentSize ?? authoredContentSize(anchor);
  return {
    ...anchor,
    position: [
      anchor.position[0] + localOffset.x,
      anchor.position[1] + localOffset.y,
      anchor.position[2] + localOffset.z,
    ],
    size: [anchor.size[0] * placement.scale, anchor.size[1] * placement.scale],
    contentSize,
  };
}

function authoredContentSize(
  anchor: WorldPanelAnchor,
): readonly [widthCssPixels: number, heightCssPixels: number] {
  const height = Math.min(720, Math.max(320, anchor.size[1] * 48));
  return [height * (anchor.size[0] / anchor.size[1]), height];
}

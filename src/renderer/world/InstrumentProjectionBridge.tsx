import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { Vector3 } from "three";

import type { CompiledWorldLayout } from "./model";
import type { WorldInstrumentProjection } from "./types";

export function InstrumentProjectionBridge({
  layout,
  onProjectionChange,
}: {
  layout: CompiledWorldLayout;
  onProjectionChange?: (
    projections: readonly WorldInstrumentProjection[],
  ) => void;
}): null {
  const point = useMemo(() => new Vector3(), []);
  const lastSignature = useRef("");

  useFrame(({ camera, size }) => {
    if (!onProjectionChange) return;
    const projections = layout.sites.flatMap((site) =>
      site.instruments.map((instrument): WorldInstrumentProjection => {
        point.set(
          instrument.position[0],
          instrument.position[1] + 0.7 * instrument.scale,
          instrument.position[2],
        ).project(camera);
        const x = (point.x * 0.5 + 0.5) * size.width;
        const y = (-point.y * 0.5 + 0.5) * size.height;
        return {
          sessionId: instrument.sessionId,
          x,
          y,
          depth: point.z,
          visible:
            Number.isFinite(x) &&
            Number.isFinite(y) &&
            point.z >= -1 &&
            point.z <= 1 &&
            x >= -24 &&
            x <= size.width + 24 &&
            y >= -24 &&
            y <= size.height + 24,
        };
      }),
    );
    const signature = projections.map((projection) =>
      `${projection.sessionId}:${Math.round(projection.x)}:${Math.round(projection.y)}:${projection.visible}`,
    ).join("|");
    if (signature === lastSignature.current) return;
    lastSignature.current = signature;
    onProjectionChange(projections);
  }, -1);

  return null;
}

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_SPATIAL_PANEL_PLACEMENT,
  SPATIAL_PANEL_PLACEMENT_LIMITS,
} from "../shared";
import { PreferencesStore, normalizePreferences } from "./preferences-store";

describe("PreferencesStore", () => {
  it("serializes concurrent patches without losing either change", async () => {
    const directory = await mkdtemp(join(tmpdir(), "control-room-preferences-"));
    const store = new PreferencesStore(directory);

    await Promise.all([
      store.update({ selectedThreadId: "11111111-1111-4111-8111-111111111111" }),
      store.update({ voiceRolloutFollowerEnabled: false }),
    ]);

    await expect(store.get()).resolves.toMatchObject({
      layout: { selectedThreadId: "11111111-1111-4111-8111-111111111111" },
      voiceRolloutFollowerEnabled: false,
    });
  });

  it("migrates version 1 preferences without inventing spatial state", () => {
    const migrated = normalizePreferences({
      version: 1,
      layout: {
        projectOrder: ["project-a"],
        threadOrderByProjectId: { "project-a": ["thread-a"] },
        selectedThreadId: "thread-a",
      },
      rendering: { quality: "remote" },
      time: { timezone: "UTC", mode: "static", phaseOverride: 0.25 },
      voiceRolloutFollowerEnabled: false,
    });

    expect(migrated).toMatchObject({
      version: 2,
      layout: {
        selectedThreadId: "thread-a",
        panelPlacements: {
          overview: DEFAULT_SPATIAL_PANEL_PLACEMENT,
          project: DEFAULT_SPATIAL_PANEL_PLACEMENT,
          voice: DEFAULT_SPATIAL_PANEL_PLACEMENT,
        },
      },
      rendering: { quality: "remote" },
      voiceRolloutFollowerEnabled: false,
    });
    expect(migrated.layout).not.toHaveProperty("projectOrder");
    expect(migrated.layout).not.toHaveProperty("threadOrderByProjectId");
  });

  it("clamps persisted placement numbers and discards content-like fields", () => {
    const normalized = normalizePreferences({
      version: 2,
      layout: {
        panelPlacements: {
          project: {
            offsetX: 99,
            offsetY: -99,
            scale: Number.POSITIVE_INFINITY,
            transcript: "must not persist",
          },
        },
      },
    });

    expect(normalized.layout.panelPlacements.project).toEqual({
      offsetX: SPATIAL_PANEL_PLACEMENT_LIMITS.offsetX.max,
      offsetY: SPATIAL_PANEL_PLACEMENT_LIMITS.offsetY.min,
      scale: DEFAULT_SPATIAL_PANEL_PLACEMENT.scale,
    });
    expect(normalized.layout.panelPlacements.project).not.toHaveProperty("transcript");
  });

  it("persists only the selected focus placement and clamps it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "control-room-preferences-"));
    const store = new PreferencesStore(directory);

    const next = await store.update({
      panelPlacement: {
        focus: "voice",
        placement: { offsetX: 2.4, offsetY: -1.2, scale: 9 },
      },
    });

    expect(next.layout.panelPlacements.voice).toEqual({
      offsetX: 2.4,
      offsetY: -1.2,
      scale: SPATIAL_PANEL_PLACEMENT_LIMITS.scale.max,
    });
    expect(next.layout.panelPlacements.project).toEqual(DEFAULT_SPATIAL_PANEL_PLACEMENT);
  });
});

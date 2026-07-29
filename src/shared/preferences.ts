import type {
  ProjectId,
  ThreadId,
  UnixMilliseconds,
} from "./domain";

export type RenderQualityPreference = "auto" | "baseline" | "remote";
export type AccessibilityPreference = "system" | "enabled" | "disabled";
export type SpatialPanelFocus = "overview" | "project" | "voice";

export interface SpatialPanelPlacement {
  /** Panel-local horizontal translation in world units. */
  offsetX: number;
  /** Panel-local vertical translation in world units. */
  offsetY: number;
  /** Uniform physical and projected scale. */
  scale: number;
}

export const SPATIAL_PANEL_PLACEMENT_LIMITS = Object.freeze({
  offsetX: Object.freeze({ min: -6, max: 6 }),
  offsetY: Object.freeze({ min: -4, max: 4 }),
  scale: Object.freeze({ min: 0.72, max: 1.28 }),
});

export const DEFAULT_SPATIAL_PANEL_PLACEMENT: Readonly<SpatialPanelPlacement> =
  Object.freeze({ offsetX: 0, offsetY: 0, scale: 1 });

export type SpatialPanelPlacements = Record<
  SpatialPanelFocus,
  SpatialPanelPlacement
>;

/**
 * The complete persisted application-owned state. It may refer to Codex IDs,
 * but must never contain thread titles, messages, transcripts, or tool output.
 */
export interface AppPreferencesV2 {
  version: 2;
  layout: {
    projectOrder: ProjectId[];
    threadOrderByProjectId: Record<ProjectId, ThreadId[]>;
    selectedThreadId: ThreadId | null;
    /** Bounded numeric placement only. No Codex content is persisted here. */
    panelPlacements: SpatialPanelPlacements;
  };
  rendering: {
    quality: RenderQualityPreference;
    reducedMotion: AccessibilityPreference;
    increasedContrast: AccessibilityPreference;
    reducedTransparency: AccessibilityPreference;
  };
  time: {
    timezone: string;
    mode: "automatic" | "static";
    /** Civil-day phase in the range 0..1 when mode is static. */
    phaseOverride: number;
  };
  voiceRolloutFollowerEnabled: boolean;
}

export type AppPreferences = AppPreferencesV2;

export const DEFAULT_APP_PREFERENCES: Readonly<AppPreferencesV2> = {
  version: 2,
  layout: {
    projectOrder: [],
    threadOrderByProjectId: {},
    selectedThreadId: null,
    panelPlacements: {
      overview: { ...DEFAULT_SPATIAL_PANEL_PLACEMENT },
      project: { ...DEFAULT_SPATIAL_PANEL_PLACEMENT },
      voice: { ...DEFAULT_SPATIAL_PANEL_PLACEMENT },
    },
  },
  rendering: {
    quality: "auto",
    reducedMotion: "system",
    increasedContrast: "system",
    reducedTransparency: "system",
  },
  time: {
    timezone: "Asia/Dubai",
    mode: "automatic",
    phaseOverride: 0.5,
  },
  voiceRolloutFollowerEnabled: true,
};

export function clampSpatialPanelPlacement(
  value: Partial<SpatialPanelPlacement> | null | undefined,
): SpatialPanelPlacement {
  return {
    offsetX: finiteClamped(
      value?.offsetX,
      SPATIAL_PANEL_PLACEMENT_LIMITS.offsetX.min,
      SPATIAL_PANEL_PLACEMENT_LIMITS.offsetX.max,
      DEFAULT_SPATIAL_PANEL_PLACEMENT.offsetX,
    ),
    offsetY: finiteClamped(
      value?.offsetY,
      SPATIAL_PANEL_PLACEMENT_LIMITS.offsetY.min,
      SPATIAL_PANEL_PLACEMENT_LIMITS.offsetY.max,
      DEFAULT_SPATIAL_PANEL_PLACEMENT.offsetY,
    ),
    scale: finiteClamped(
      value?.scale,
      SPATIAL_PANEL_PLACEMENT_LIMITS.scale.min,
      SPATIAL_PANEL_PLACEMENT_LIMITS.scale.max,
      DEFAULT_SPATIAL_PANEL_PLACEMENT.scale,
    ),
  };
}

function finiteClamped(
  value: number | undefined,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, value))
    : fallback;
}

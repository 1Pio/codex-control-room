import type {
  ProjectId,
  ThreadId,
  UnixMilliseconds,
} from "./domain";

export type RenderQualityPreference = "auto" | "baseline" | "remote";
export type AccessibilityPreference = "system" | "enabled" | "disabled";

/**
 * The complete persisted application-owned state. It may refer to Codex IDs,
 * but must never contain thread titles, messages, transcripts, or tool output.
 */
export interface AppPreferencesV1 {
  version: 1;
  layout: {
    projectOrder: ProjectId[];
    threadOrderByProjectId: Record<ProjectId, ThreadId[]>;
    selectedThreadId: ThreadId | null;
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

export type AppPreferences = AppPreferencesV1;

export const DEFAULT_APP_PREFERENCES: Readonly<AppPreferencesV1> = {
  version: 1,
  layout: {
    projectOrder: [],
    threadOrderByProjectId: {},
    selectedThreadId: null,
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

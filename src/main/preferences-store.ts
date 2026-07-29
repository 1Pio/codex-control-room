import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

import {
  DEFAULT_APP_PREFERENCES,
  clampSpatialPanelPlacement,
  type AppPreferences,
  type PreferencesPatch,
} from "../shared";

export class PreferencesStore {
  private readonly path: string;
  private current: AppPreferences | null = null;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(userDataPath: string) {
    this.path = join(userDataPath, "preferences.json");
  }

  async get(): Promise<AppPreferences> {
    if (this.current) return structuredClone(this.current);
    try {
      const parsed = JSON.parse(await readFile(this.path, "utf8")) as unknown;
      this.current = normalizePreferences(parsed);
    } catch {
      this.current = structuredClone(DEFAULT_APP_PREFERENCES);
    }
    return structuredClone(this.current);
  }

  async update(patch: PreferencesPatch): Promise<AppPreferences> {
    const mutation = this.mutationQueue.then(() => this.commitUpdate(patch));
    this.mutationQueue = mutation.then(() => undefined, () => undefined);
    return mutation;
  }

  private async commitUpdate(patch: PreferencesPatch): Promise<AppPreferences> {
    const previous = await this.get();
    const next = normalizePreferences({
      ...previous,
      rendering: patch.rendering ?? previous.rendering,
      time: patch.time ?? previous.time,
      voiceRolloutFollowerEnabled:
        patch.voiceRolloutFollowerEnabled ?? previous.voiceRolloutFollowerEnabled,
      layout: {
        ...previous.layout,
        selectedThreadId:
          patch.selectedThreadId === undefined
            ? previous.layout.selectedThreadId
            : patch.selectedThreadId,
        panelPlacements: patch.panelPlacement
          ? {
              ...previous.layout.panelPlacements,
              [patch.panelPlacement.focus]: clampSpatialPanelPlacement(
                patch.panelPlacement.placement,
              ),
            }
          : previous.layout.panelPlacements,
      },
    });
    await mkdir(dirname(this.path), { recursive: true });
    const temporaryPath = `${this.path}.${process.pid}.${randomUUID()}.next`;
    await writeFile(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporaryPath, this.path);
    this.current = next;
    return structuredClone(next);
  }
}

export function normalizePreferences(value: unknown): AppPreferences {
  const defaults = structuredClone(DEFAULT_APP_PREFERENCES);
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2)) return defaults;
  const rendering = isRecord(value.rendering) ? value.rendering : {};
  const time = isRecord(value.time) ? value.time : {};
  const layout = isRecord(value.layout) ? value.layout : {};
  const placements = isRecord(layout.panelPlacements)
    ? layout.panelPlacements
    : {};
  return {
    ...defaults,
    layout: {
      ...defaults.layout,
      projectOrder: stringArray(layout.projectOrder),
      threadOrderByProjectId: stringArrayRecord(layout.threadOrderByProjectId),
      selectedThreadId:
        typeof layout.selectedThreadId === "string" ||
        layout.selectedThreadId === null
          ? layout.selectedThreadId
          : null,
      panelPlacements: Object.fromEntries(
        (["overview", "project", "voice"] as const).map((focus) => [
          focus,
          clampSpatialPanelPlacement(
            isRecord(placements[focus]) ? placements[focus] : undefined,
          ),
        ]),
      ) as AppPreferences["layout"]["panelPlacements"],
    },
    rendering: {
      quality: isOneOf(rendering.quality, ["auto", "baseline", "remote"])
        ? rendering.quality
        : defaults.rendering.quality,
      reducedMotion: accessibilityValue(
        rendering.reducedMotion,
        defaults.rendering.reducedMotion,
      ),
      increasedContrast: accessibilityValue(
        rendering.increasedContrast,
        defaults.rendering.increasedContrast,
      ),
      reducedTransparency: accessibilityValue(
        rendering.reducedTransparency,
        defaults.rendering.reducedTransparency,
      ),
    },
    time: {
      timezone:
        typeof time.timezone === "string" && validTimezone(time.timezone)
          ? time.timezone
          : defaults.time.timezone,
      mode: isOneOf(time.mode, ["automatic", "static"])
        ? time.mode
        : defaults.time.mode,
      phaseOverride:
        typeof time.phaseOverride === "number" &&
        Number.isFinite(time.phaseOverride)
          ? Math.min(1, Math.max(0, time.phaseOverride))
          : defaults.time.phaseOverride,
    },
    voiceRolloutFollowerEnabled:
      typeof value.voiceRolloutFollowerEnabled === "boolean"
        ? value.voiceRolloutFollowerEnabled
        : defaults.voiceRolloutFollowerEnabled,
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").slice(0, 5_000)
    : [];
}

function stringArrayRecord(value: unknown): Record<string, string[]> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key.length > 0 && key.length <= 4_096)
      .slice(0, 1_000)
      .map(([key, items]) => [key, stringArray(items)]),
  );
}

function accessibilityValue(
  value: unknown,
  fallback: "system" | "enabled" | "disabled",
) {
  return isOneOf(value, ["system", "enabled", "disabled"])
    ? value
    : fallback;
}

function validTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function isOneOf<const T extends string>(
  value: unknown,
  values: readonly T[],
): value is T {
  return typeof value === "string" && values.includes(value as T);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

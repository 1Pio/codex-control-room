import type { AppPreferences } from "./preferences";
import type {
  CodexThread,
  CodexThreadListResponse,
  CodexThreadReadResponse,
} from "./protocol";

export const CONTROL_ROOM_CHANNELS = {
  refresh: "control-room:refresh",
  readThread: "control-room:read-thread",
  voiceSnapshot: "control-room:voice-snapshot",
  voiceSnapshotChanged: "control-room:voice-snapshot-changed",
  preferences: "control-room:preferences",
  updatePreferences: "control-room:update-preferences",
  openThread: "control-room:open-thread",
} as const;

export interface RuntimeSummary {
  executableSource: "chatgpt-bundle" | "configured" | "path";
  version: string | null;
}

export interface ControlRoomSnapshot {
  threadList: CodexThreadListResponse;
  observedAt: number;
  adapterState: "connected" | "error";
  error: string | null;
  runtime: RuntimeSummary | null;
  scope: {
    loadedThreads: number;
    truncated: boolean;
    ceiling: number;
  };
  capabilities: {
    readThreads: true;
    sendToDesktopOwnedThread: false;
    sendReason: string;
  };
}

export type ThreadReadResponse =
  | { ok: true; data: CodexThreadReadResponse }
  | { ok: false; error: string };

export interface VoiceEvidenceMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestampMs: number;
}

export type VoiceEvidenceSnapshot =
  | {
      availability: "unavailable";
      reason: string;
      source: null;
      messages: [];
    }
  | {
      availability: "available";
      reason: null;
      source: {
        sourceId: string;
        threadId: string | null;
        modifiedAtMs: number;
        observedAtMs: number;
      };
      messages: VoiceEvidenceMessage[];
    };

export type PreferencesPatch = Partial<
  Pick<AppPreferences, "rendering" | "time" | "voiceRolloutFollowerEnabled">
> & {
  selectedThreadId?: string | null;
};

export interface ControlRoomBridge {
  refresh(): Promise<ControlRoomSnapshot>;
  readThread(threadId: string): Promise<ThreadReadResponse>;
  getVoiceSnapshot(): Promise<VoiceEvidenceSnapshot>;
  onVoiceSnapshot(
    listener: (snapshot: VoiceEvidenceSnapshot) => void,
  ): () => void;
  getPreferences(): Promise<AppPreferences>;
  updatePreferences(patch: PreferencesPatch): Promise<AppPreferences>;
  openThreadInCodex(threadId: string): Promise<{ ok: boolean; error?: string }>;
}

export function emptyThreadList(): CodexThreadListResponse {
  return { data: [] satisfies CodexThread[], nextCursor: null };
}

import type {
  AppPreferences,
  SpatialPanelFocus,
  SpatialPanelPlacement,
} from "./preferences";
import type {
  CodexDoctorReport,
  HookRelaySnapshot,
  HookSessionView,
  OwnedPendingRequestView,
  OwnedTurnView,
  SessionCapabilityMatrix,
} from "./domain";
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
  hookSnapshot: "control-room:hook-snapshot",
  hookSnapshotChanged: "control-room:hook-snapshot-changed",
  doctor: "control-room:doctor",
  repairHooks: "control-room:repair-hooks",
  uninstallHooks: "control-room:uninstall-hooks",
  decideHookPermission: "control-room:decide-hook-permission",
  startColdTurn: "control-room:start-cold-turn",
  steerOwnedTurn: "control-room:steer-owned-turn",
  answerOwnedRequest: "control-room:answer-owned-request",
  releaseLostOwnedTurn: "control-room:release-lost-owned-turn",
} as const;

export interface RuntimeSummary {
  executableSource: "chatgpt-bundle" | "configured" | "path";
  version: string | null;
  executablePath?: string;
  serverUserAgent?: string;
  processId?: number | null;
  processState?: "connected-idle-grace";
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
    sourceKinds?: readonly string[];
  };
  capabilities: {
    readThreads: true;
    sendToDesktopOwnedThread: false;
    sendReason: string;
  };
  hookSessions?: readonly HookSessionView[];
  sessionCapabilities?: Readonly<Record<string, SessionCapabilityMatrix>>;
  ownedTurn?: OwnedTurnView | null;
  ownedRequests?: readonly OwnedPendingRequestView[];
  desktopProcess?: {
    state: "observed" | "error";
    running: boolean;
    count: number;
    observedAt: number;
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
  panelPlacement?: {
    focus: SpatialPanelFocus;
    placement: SpatialPanelPlacement;
  };
};

export type MutationResponse =
  | { ok: true; changed: boolean; doctor?: CodexDoctorReport }
  | { ok: false; error: string };

export type TurnCommandResponse =
  | { ok: true; ownedTurn: OwnedTurnView }
  | { ok: false; code: string; error: string };

export type HookPermissionDecision =
  | { behavior: "allow" }
  | { behavior: "deny"; message: string };

export type OwnedRequestAnswer =
  | {
      kind: "approval";
      decision: "accept" | "acceptForSession" | "decline" | "cancel";
    }
  | { kind: "permissions"; grant: boolean; scope: "turn" | "session" }
  | { kind: "userInput"; answers: Record<string, string[]> }
  | { kind: "mcpElicitation"; action: "decline" | "cancel" };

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
  getHookSnapshot?(): Promise<HookRelaySnapshot>;
  onHookSnapshot?(listener: (snapshot: HookRelaySnapshot) => void): () => void;
  runDoctor?(): Promise<CodexDoctorReport>;
  repairCodexHooks?(expectedRevision: string | null): Promise<MutationResponse>;
  uninstallCodexHooks?(expectedRevision: string): Promise<MutationResponse>;
  decideHookPermission?(
    actionId: string,
    decision: HookPermissionDecision,
  ): Promise<{ ok: boolean; error?: string }>;
  startColdTurn?(
    threadId: string,
    text: string,
    confirmedDesktopClosedAndTaskStopped: true,
  ): Promise<TurnCommandResponse>;
  steerOwnedTurn?(
    threadId: string,
    turnId: string,
    text: string,
  ): Promise<TurnCommandResponse>;
  answerOwnedRequest?(
    requestId: string,
    threadId: string,
    turnId: string,
    answer: OwnedRequestAnswer,
  ): Promise<{ ok: boolean; status?: "submitted"; error?: string }>;
  releaseLostOwnedTurn?(
    threadId: string,
    turnId: string,
  ): Promise<{ ok: boolean; error?: string }>;
}

export function emptyThreadList(): CodexThreadListResponse {
  return { data: [] satisfies CodexThread[], nextCursor: null };
}

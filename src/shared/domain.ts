export type ProjectId = string;
export type ThreadId = string;
export type UnixMilliseconds = number;

export type ThreadAuthority =
  | "persisted"
  | "adapter-live"
  | "rollout-evidence";

export type ThreadActivity =
  | "working"
  | "quiet"
  | "unavailable"
  | "failed";

export type ThreadAttention = "needs-you" | "none";

export type FreshnessState =
  | "live"
  | "persisted"
  | "stale"
  | "unavailable";

export interface FreshnessTruth {
  state: FreshnessState;
  label: string;
  observedAt: UnixMilliseconds | null;
  explanation: string;
}

export interface ThreadSummary {
  id: ThreadId;
  title: string;
  projectId: ProjectId;
  updatedAt: UnixMilliseconds;
  authority: ThreadAuthority;
  activity: ThreadActivity;
  attention: ThreadAttention;
  reason: string;
  freshness: FreshnessTruth;
}

export interface ProjectView {
  id: ProjectId;
  name: string;
  path: string | null;
  threads: readonly ThreadSummary[];
}

export interface SmartInboxView {
  projects: readonly ProjectView[];
  generatedAt: UnixMilliseconds;
}

export type ThreadStatusKind =
  | "needs-you"
  | "failed"
  | "working"
  | "quiet"
  | "unavailable";

export const THREAD_STATUS_LABELS: Readonly<Record<ThreadStatusKind, string>> = {
  "needs-you": "Needs you",
  failed: "Failed",
  working: "Working",
  quiet: "Quiet",
  unavailable: "Unavailable",
};

export const FRESHNESS_LABELS: Readonly<Record<FreshnessState, string>> = {
  live: "Live adapter state",
  persisted: "Persisted Codex state",
  stale: "Stale adapter state",
  unavailable: "Live state unavailable",
};

export function threadStatusKind(
  thread: Pick<ThreadSummary, "activity" | "attention">,
): ThreadStatusKind {
  if (thread.attention === "needs-you") return "needs-you";
  if (thread.activity === "failed") return "failed";
  if (thread.activity === "working") return "working";
  if (thread.activity === "unavailable") return "unavailable";
  return "quiet";
}

export interface TranscriptMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  text: string;
  authorLabel?: string;
  createdAt?: UnixMilliseconds;
  scrollAnchor?: boolean;
  isStreaming?: boolean;
}

export interface VoiceTranscriptMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt?: UnixMilliseconds;
}

export interface VoiceTranscriptView {
  threadId: ThreadId;
  messages: readonly VoiceTranscriptMessage[];
  freshness: FreshnessTruth;
}

export interface CapabilityDecision {
  enabled: boolean;
  reason: string;
}

export interface SessionCapabilityMatrix {
  observe: CapabilityDecision;
  readTranscript: CapabilityDecision;
  openInCodex: CapabilityDecision;
  followUpHere: CapabilityDecision;
  steerOwnedTurn: CapabilityDecision;
  answerPermission: CapabilityDecision;
}

export interface HookEventView {
  id: string;
  eventName: string;
  turnId: string | null;
  agentId: string | null;
  agentType: string | null;
  toolName: string | null;
  label: string;
  observedAt: UnixMilliseconds;
  late: boolean;
  provenance: "codex-hook-relay";
}

export interface HookSubagentView {
  agentId: string;
  agentType: string | null;
  turnId: string | null;
  lifecycle: "working" | "stopped";
  observedAt: UnixMilliseconds;
}

export interface PendingHookPermissionView {
  id: string;
  sessionId: string;
  turnId: string | null;
  agentId: string | null;
  toolName: string;
  cwd: string | null;
  inputSummary: string;
  inputComplete: boolean;
  allowEligible: boolean;
  configRevision: string | null;
  observedAt: UnixMilliseconds;
  expiresAt: UnixMilliseconds;
}

export interface HookSessionView {
  sessionId: string;
  lifecycle: "working" | "idle" | "ended";
  attention: "needs-you" | "none";
  activeTurnId: string | null;
  lastStoppedTurnId: string | null;
  lastEvent: string;
  pendingActions: readonly PendingHookPermissionView[];
  recentEvents: readonly HookEventView[];
  subagents: readonly HookSubagentView[];
  stopEvidence: {
    event: "Stop";
    turnId: string | null;
    agentId: null;
    observedAt: UnixMilliseconds;
    expiresAt: UnixMilliseconds;
    fresh: boolean;
  } | null;
  shutdownEvidence: {
    stopTurnId: string | null;
    stopAgentId: null;
    stopObservedAt: UnixMilliseconds;
    sessionEndObservedAt: UnixMilliseconds;
    configRevision: string;
  } | null;
  provenance: {
    source: "codex-hook-relay";
    trust: "unverified";
    observedAt: UnixMilliseconds;
    freshUntil: UnixMilliseconds;
    fresh: boolean;
    configRevision: string | null;
    controlEligible: boolean;
  };
}

export interface HookRelaySnapshot {
  observedAt: UnixMilliseconds;
  relayState: "listening" | "stopped" | "error";
  sessions: readonly HookSessionView[];
  ownedTurn: OwnedTurnView | null;
  ownedRequests: readonly OwnedPendingRequestView[];
}

export type OwnedTurnView =
  | {
      state: "active";
      threadId: string;
      turnId: string;
      startedAt: UnixMilliseconds;
    }
  | {
      state: "lost";
      threadId: string;
      turnId: string;
      startedAt: UnixMilliseconds;
      reason: string;
      transportActive: boolean;
    };

export type OwnedRequestAllowedDecision =
  | "accept"
  | "acceptForSession"
  | "decline"
  | "cancel"
  | "grantTurn"
  | "grantSession"
  | "deny"
  | "submit";

export type OwnedRequestPresentation =
  | {
      kind: "command";
      command: string | null;
      cwd: string | null;
      reason: string | null;
      environmentId: string | null;
      approvalId: string | null;
      networkApprovalContext: Record<string, unknown> | null;
      commandActions: readonly Record<string, unknown>[] | null;
      additionalPermissions: Record<string, unknown> | null;
      proposedExecpolicyAmendment: Record<string, unknown> | null;
      proposedNetworkPolicyAmendments: readonly Record<string, unknown>[] | null;
    }
  | {
      kind: "file-change";
      reason: string | null;
      grantRoot: string | null;
    }
  | {
      kind: "permissions";
      cwd: string | null;
      reason: string | null;
      environmentId: string | null;
      permissions: Record<string, unknown> | null;
    }
  | {
      kind: "user-input";
      questions: readonly {
        id: string;
        header: string;
        question: string;
        isOther: boolean;
        isSecret: boolean;
        options: readonly { label: string; description: string }[] | null;
      }[];
      autoResolutionMs: number | null;
    }
  | {
      kind: "mcp-elicitation";
      serverName: string | null;
      mode: string | null;
      message: string | null;
      url: string | null;
    }
  | { kind: "unavailable"; reason: string };

export interface OwnedPendingRequestView {
  requestId: string;
  kind:
    | "commandApproval"
    | "fileChangeApproval"
    | "permissionsApproval"
    | "userInput"
    | "mcpElicitation";
  threadId: string;
  turnId: string;
  itemId: string | null;
  observedAt: UnixMilliseconds;
  status: "pending" | "answering";
  securityContextComplete: boolean;
  answerable: boolean;
  allowedDecisions: readonly OwnedRequestAllowedDecision[];
  answerabilityReason: string;
  presentation: OwnedRequestPresentation;
  details: Record<string, unknown>;
}

export interface CodexDoctorReport {
  observedAt: UnixMilliseconds;
  overall: "ready" | "attention" | "partial" | "unavailable";
  localConfig: {
    state: "not-installed" | "installed" | "needs-repair" | "invalid";
    revision: string | null;
    missingEvents: readonly string[];
    modifiedEvents: readonly string[];
    duplicateEvents: readonly string[];
    error: string | null;
  };
  runtime: {
    state: "available" | "unsupported" | "error";
    executablePath: string | null;
    executableSource: "chatgpt-bundle" | "configured" | "path" | null;
    version: string | null;
    processId: number | null;
    sampledCwds: readonly string[];
    /** Every exact requested CWD was returned once and passed exact hook trust. */
    allScopesTrusted: boolean;
    trustedEvents: readonly string[];
    untrustedEvents: readonly string[];
    warnings: readonly string[];
    errors: readonly string[];
  };
  relay: {
    state: "listening" | "stopped" | "error";
    startedAt: UnixMilliseconds | null;
    error: string | null;
  };
  desktopProcess: {
    state: "observed" | "error";
    running: boolean;
    count: number;
    observedAt: UnixMilliseconds;
  };
  discovery: {
    observedAt: UnixMilliseconds | null;
    loadedThreads: number;
    ceiling: number;
    nextCursor: string | null;
    truncated: boolean;
    sourceKinds: readonly string[];
  };
  trustGuidance: string;
  restartGuidance: string;
}

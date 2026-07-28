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

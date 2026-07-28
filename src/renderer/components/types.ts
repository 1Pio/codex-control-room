export type {
  FreshnessState,
  FreshnessTruth,
  ProjectView,
  ThreadActivity,
  ThreadAttention,
  ThreadAuthority,
  ThreadStatusKind,
  ThreadSummary,
  TranscriptMessage,
  VoiceTranscriptMessage,
  VoiceTranscriptView,
} from "../../shared/domain";

export type ConnectionState =
  | "live"
  | "connecting"
  | "persisted"
  | "stale"
  | "unavailable"
  | "error";

export interface CommandItem {
  id: string;
  label: string;
  description?: string;
  shortcut?: readonly string[];
  disabled?: boolean;
}

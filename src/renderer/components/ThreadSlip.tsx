import type { FocusEventHandler } from "react";
import { formatAbsoluteTime, formatRelativeTime } from "./format";
import { FreshnessStatus } from "./SourceStatus";
import { StatusGlyph } from "./StatusGlyph";
import type {
  ThreadActivity,
  ThreadStatusKind,
  ThreadSummary,
} from "../../shared/domain";
import "./control-room.css";

const ACTIVITY_STATUS: Readonly<Record<ThreadActivity, ThreadStatusKind>> = {
  failed: "failed",
  working: "working",
  quiet: "quiet",
  unavailable: "unavailable",
};

export interface ThreadSlipProps {
  thread: ThreadSummary;
  selected?: boolean;
  voiceEvidence?: boolean;
  now?: number;
  onSelect?: (threadId: string) => void;
  onFocus?: (threadId: string) => void;
  onOpenInCodex?: (threadId: string) => void;
}

export function ThreadSlip({
  thread,
  selected = false,
  voiceEvidence = false,
  now,
  onSelect,
  onFocus,
  onOpenInCodex,
}: ThreadSlipProps) {
  const updatedLabel = formatRelativeTime(thread.updatedAt, now);
  const descriptionId = `thread-${thread.id}-description`;
  const handleFocus: FocusEventHandler<HTMLButtonElement> = () => {
    onFocus?.(thread.id);
  };

  return (
    <li
      className={`cr-thread-slip ${selected ? "cr-thread-slip--selected" : ""}`.trim()}
      data-thread-id={thread.id}
    >
      <button
        className="cr-thread-slip__select"
        type="button"
        aria-label={thread.title}
        aria-describedby={descriptionId}
        aria-pressed={selected}
        onClick={() => onSelect?.(thread.id)}
        onFocus={handleFocus}
      >
        <span className="cr-thread-slip__title-row">
          <span className="cr-thread-slip__title">{thread.title}</span>
          <time
            className="cr-thread-slip__time"
            dateTime={new Date(thread.updatedAt).toISOString()}
            title={formatAbsoluteTime(thread.updatedAt)}
          >
            {updatedLabel}
          </time>
        </span>
        <span id={descriptionId} className="cr-thread-slip__reason">
          <span className="cr-thread-slip__states">
            {thread.attention !== "none" ? (
              <StatusGlyph kind={thread.attention} />
            ) : null}
            {thread.attention === "none" ||
            thread.activity === "failed" ||
            thread.activity === "unavailable" ? (
              <StatusGlyph kind={ACTIVITY_STATUS[thread.activity]} />
            ) : null}
          </span>
          <span>{thread.reason}</span>
        </span>
        <FreshnessStatus
          authority={thread.authority}
          freshness={thread.freshness}
          now={now}
        />
        {voiceEvidence ? (
          <span className="cr-thread-slip__voice">Recent voice transcript</span>
        ) : null}
      </button>
      {onOpenInCodex ? (
        <button
          className="cr-text-action cr-thread-slip__open"
          type="button"
          onClick={() => onOpenInCodex(thread.id)}
          aria-label={`Open ${thread.title} in Codex`}
        >
          Open in Codex
        </button>
      ) : null}
    </li>
  );
}

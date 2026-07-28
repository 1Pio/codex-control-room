import { useId } from "react";
import { FreshnessStatus } from "./SourceStatus";
import type {
  FreshnessTruth,
  ThreadAuthority,
  VoiceTranscriptMessage,
} from "../../shared/domain";
import "./control-room.css";

const MAX_USER_EXCERPT = 180;
const MAX_ASSISTANT_EXCERPT = 420;

export interface VoicePlaneProps {
  available: boolean;
  unavailableReason?: string;
  projectName?: string;
  threadTitle?: string;
  latestUser?: VoiceTranscriptMessage;
  latestAssistant?: VoiceTranscriptMessage;
  authority?: ThreadAuthority;
  freshness?: FreshnessTruth;
  updatedAt?: number;
  stale?: boolean;
  now?: number;
  onOpenInCodex?: () => void;
}

export function VoicePlane({
  available,
  unavailableReason = "Voice state is only available in Codex.",
  projectName,
  threadTitle,
  latestUser,
  latestAssistant,
  authority = "rollout-evidence",
  freshness,
  updatedAt,
  stale = false,
  now,
  onOpenInCodex,
}: VoicePlaneProps) {
  const hasTarget = Boolean(projectName && threadTitle);
  const titleId = useId();
  const userExcerpt = excerpt(latestUser?.text, MAX_USER_EXCERPT);
  const assistantExcerpt = excerpt(latestAssistant?.text, MAX_ASSISTANT_EXCERPT);
  const isExcerpt = userExcerpt.truncated || assistantExcerpt.truncated;

  return (
    <section className="cr-voice-plane" aria-labelledby={titleId}>
      <header className="cr-plane-header cr-voice-plane__header">
        <div className="cr-plane-header__identity">
          <p className="cr-eyebrow">Recent voice transcript</p>
          <h2 id={titleId} className="cr-voice-plane__target">
            {available && hasTarget
              ? `${projectName} / ${threadTitle}`
              : "No verified voice task"}
          </h2>
          {available ? (
            <FreshnessStatus
              authority={authority}
              freshness={freshness}
              updatedAt={updatedAt}
              stale={stale}
              now={now}
            />
          ) : null}
        </div>
        {available && onOpenInCodex ? (
          <button className="cr-text-action" type="button" onClick={onOpenInCodex}>
            {isExcerpt ? "Continue in Codex" : "Open in Codex"}
          </button>
        ) : null}
      </header>

      {available ? (
        <div className="cr-voice-exchange" aria-live="polite" aria-atomic="false">
          {latestUser ? (
            <article className="cr-voice-message cr-voice-message--user">
              <h3>You</h3>
              <p>{userExcerpt.text}</p>
            </article>
          ) : null}
          {latestAssistant ? (
            <article className="cr-voice-message cr-voice-message--assistant">
              <h3>Codex</h3>
              <p>{assistantExcerpt.text}</p>
            </article>
          ) : null}
          {!latestUser && !latestAssistant ? (
            <p className="cr-voice-plane__empty">No completed voice exchange is available yet.</p>
          ) : null}
          {isExcerpt ? (
            <p className="cr-voice-excerpt-note">Excerpt shown. Continue in Codex for the full exchange.</p>
          ) : null}
        </div>
      ) : (
        <div className="cr-voice-plane__unavailable" role="status">
          <p>{unavailableReason}</p>
          <p>Use the Codex global shortcut to start or control voice.</p>
        </div>
      )}
    </section>
  );
}

function excerpt(text: string | undefined, limit: number): { text: string; truncated: boolean } {
  if (!text) return { text: "", truncated: false };
  const normalized = text.trim();
  if (normalized.length <= limit) return { text: normalized, truncated: false };
  const candidate = normalized.slice(0, limit + 1);
  const lastBoundary = candidate.lastIndexOf(" ");
  const end = lastBoundary >= Math.floor(limit * 0.72) ? lastBoundary : limit;
  return { text: `${candidate.slice(0, end).trimEnd()}…`, truncated: true };
}

import { useId } from "react";

import { SourceIndicator, type SourceIndicatorProps } from "./LiveIndicators";
import { LiveSurfaceState } from "./LiveSurfaceState";
import "./control-room.css";

export interface RecentVoiceEvidenceMessage {
  id: string;
  speaker: "user" | "assistant";
  speakerLabel: string;
  text: string;
  timestampLabel?: string;
  timestampDateTime?: string;
}

interface RecentVoiceEvidenceCommonProps {
  title?: string;
  className?: string;
}

export interface AvailableRecentVoiceEvidenceProps extends RecentVoiceEvidenceCommonProps {
  state: "available" | "partial";
  projectName?: string;
  sessionTitle?: string;
  source: SourceIndicatorProps;
  latestUser?: RecentVoiceEvidenceMessage;
  latestAssistant?: RecentVoiceEvidenceMessage;
  partialReason?: string;
  onOpenSession?: () => void;
  openLabel?: string;
}

export interface UnavailableRecentVoiceEvidenceProps extends RecentVoiceEvidenceCommonProps {
  state: "unavailable" | "loading" | "error" | "empty";
  reason: string;
}

export type RecentVoiceEvidenceLayerProps =
  | AvailableRecentVoiceEvidenceProps
  | UnavailableRecentVoiceEvidenceProps;

export function RecentVoiceEvidenceLayer(props: RecentVoiceEvidenceLayerProps) {
  const titleId = useId();

  if ("reason" in props) {
    return (
      <aside className={joinClassNames("lr-voice-evidence", props.className)} aria-labelledby={titleId}>
        <header className="lr-voice-evidence__heading">
          <p className="lr-kicker">Recent voice evidence</p>
          <h2 id={titleId}>{props.title ?? "Voice transcript"}</h2>
        </header>
        <LiveSurfaceState
          kind={props.state}
          title={voiceStateTitle(props.state)}
          description={props.reason}
        />
      </aside>
    );
  }

  const messages = [props.latestUser, props.latestAssistant].filter(
    (message): message is RecentVoiceEvidenceMessage => Boolean(message),
  );

  return (
    <aside className={joinClassNames("lr-voice-evidence", props.className)} aria-labelledby={titleId}>
      <header className="lr-voice-evidence__heading">
        <div>
          <p className="lr-kicker">Recent voice evidence</p>
          <h2 id={titleId}>{props.title ?? "Latest observed exchange"}</h2>
          {(props.projectName || props.sessionTitle) ? (
            <p className="lr-voice-evidence__target">
              {[props.projectName, props.sessionTitle].filter(Boolean).join(" / ")}
            </p>
          ) : null}
        </div>
        <SourceIndicator {...props.source} />
      </header>

      {props.state === "partial" ? (
        <LiveSurfaceState
          compact
          kind="partial"
          title="Partial voice record"
          description={props.partialReason ?? "Only a bounded recent excerpt is available."}
        />
      ) : null}

      {messages.length ? (
        <div className="lr-voice-evidence__exchange">
          {messages.map((message) => (
            <article className="lr-voice-evidence__message" data-speaker={message.speaker} key={message.id}>
              <header>
                <h3>{message.speakerLabel}</h3>
                {message.timestampLabel ? (
                  <time dateTime={message.timestampDateTime}>{message.timestampLabel}</time>
                ) : null}
              </header>
              <p>{message.text}</p>
            </article>
          ))}
        </div>
      ) : (
        <LiveSurfaceState
          kind="empty"
          title="No completed exchange"
          description="The source is known, but it contains no completed user or assistant message to show."
        />
      )}

      <footer className="lr-voice-evidence__footer">
        <p>Transcript evidence does not prove that voice is active, listening, or speaking now.</p>
        {props.onOpenSession ? (
          <button className="lr-button lr-button--secondary" type="button" onClick={props.onOpenSession}>
            {props.openLabel ?? "Open source session"}
          </button>
        ) : null}
      </footer>
    </aside>
  );
}

function voiceStateTitle(state: UnavailableRecentVoiceEvidenceProps["state"]): string {
  switch (state) {
    case "loading":
      return "Looking for recent evidence";
    case "unavailable":
      return "Voice evidence unavailable";
    case "error":
      return "Voice evidence could not be read";
    case "empty":
      return "No recent voice evidence";
  }
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

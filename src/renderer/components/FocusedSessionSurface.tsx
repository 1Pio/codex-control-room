import { MessageScroller, useMessageScroller } from "@shadcn/react/message-scroller";
import type { ReactNode } from "react";

import {
  ActivityTimeline,
  type ActivityTimelineItem,
} from "./ActivityTimeline";
import { LiveSurfaceState } from "./LiveSurfaceState";
import {
  SessionActionShelf,
  SessionInstrument,
  type SessionAction,
  type SessionInstrumentProps,
} from "./SessionInstrument";
import { SteeringComposer, type SteeringComposerProps } from "./SteeringComposer";
import "./control-room.css";

export type SessionTranscriptRole = "user" | "assistant" | "system" | "tool";

export interface SessionTranscriptEntry {
  id: string;
  kind: "message" | "activity";
  role: SessionTranscriptRole;
  authorLabel: string;
  content: ReactNode;
  timestampLabel?: string;
  timestampDateTime?: string;
  scrollAnchor?: boolean;
  streaming?: boolean;
  stateLabel?: string;
  announce?: boolean;
}

export type FocusedSessionLoadState =
  | "ready"
  | "loading"
  | "empty"
  | "unavailable"
  | "error";

export interface FocusedSessionSurfaceProps {
  instrument: SessionInstrumentProps;
  entries: readonly SessionTranscriptEntry[];
  timeline: readonly ActivityTimelineItem[];
  currentTimelineItemId?: string | null;
  loadState?: FocusedSessionLoadState;
  loadMessage?: string;
  partialMessage?: string;
  viewOnlyMessage?: string;
  streaming?: boolean;
  transcriptLabel?: string;
  actionDescription?: ReactNode;
  actions?: readonly SessionAction[];
  steering?: SteeringComposerProps;
  onTimelineSelect?: (item: ActivityTimelineItem) => void;
  className?: string;
}

export function FocusedSessionSurface({
  instrument,
  entries,
  timeline,
  currentTimelineItemId,
  loadState = entries.length ? "ready" : "empty",
  loadMessage,
  partialMessage,
  viewOnlyMessage,
  streaming = false,
  transcriptLabel,
  actionDescription,
  actions = [],
  steering,
  onTimelineSelect,
  className,
}: FocusedSessionSurfaceProps) {
  return (
    <section
      className={joinClassNames("lr-focused-session", className)}
      aria-label={`${instrument.sessionTitle} session`}
      data-load-state={loadState}
    >
      <SessionInstrument {...instrument} />

      <MessageScroller.Provider
        autoScroll
        defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={72}
      >
        <FocusedSessionBody
          entries={entries}
          timeline={timeline}
          currentTimelineItemId={currentTimelineItemId}
          loadState={loadState}
          loadMessage={loadMessage}
          partialMessage={partialMessage}
          streaming={streaming}
          transcriptLabel={transcriptLabel ?? `${instrument.sessionTitle} transcript`}
          onTimelineSelect={onTimelineSelect}
        />
      </MessageScroller.Provider>

      {viewOnlyMessage ? (
        <LiveSurfaceState
          compact
          kind="view-only"
          title="View-only session"
          description={viewOnlyMessage}
        />
      ) : null}

      <SessionActionShelf description={actionDescription} actions={actions} />
      {steering ? <SteeringComposer {...steering} /> : null}
    </section>
  );
}

interface FocusedSessionBodyProps {
  entries: readonly SessionTranscriptEntry[];
  timeline: readonly ActivityTimelineItem[];
  currentTimelineItemId?: string | null;
  loadState: FocusedSessionLoadState;
  loadMessage?: string;
  partialMessage?: string;
  streaming: boolean;
  transcriptLabel: string;
  onTimelineSelect?: (item: ActivityTimelineItem) => void;
}

function FocusedSessionBody({
  entries,
  timeline,
  currentTimelineItemId,
  loadState,
  loadMessage,
  partialMessage,
  streaming,
  transcriptLabel,
  onTimelineSelect,
}: FocusedSessionBodyProps) {
  const scroller = useMessageScroller();
  const showTranscript = loadState === "ready" && entries.length > 0;

  const selectTimelineItem = (item: ActivityTimelineItem) => {
    onTimelineSelect?.(item);
    if (item.messageId) {
      scroller.scrollToMessage(item.messageId, {
        align: "start",
        behavior: "smooth",
        scrollMargin: 24,
      });
    }
  };

  return (
    <div className="lr-focused-session__body">
      <ActivityTimeline
        items={timeline}
        currentItemId={currentTimelineItemId}
        onSelect={timeline.length ? selectTimelineItem : undefined}
      />

      <div className="lr-focused-session__transcript-column">
        {partialMessage ? (
          <LiveSurfaceState
            compact
            kind="partial"
            title="Partial transcript"
            description={partialMessage}
          />
        ) : null}

        {showTranscript ? (
          <MessageScroller.Root className="lr-transcript">
            <MessageScroller.Viewport
              className="lr-transcript__viewport"
              aria-label={transcriptLabel}
              preserveScrollOnPrepend
            >
              <MessageScroller.Content
                className="lr-transcript__content"
                aria-busy={streaming}
              >
                {entries.map((entry) => (
                  <MessageScroller.Item
                    className="lr-transcript-entry"
                    data-kind={entry.kind}
                    data-role={entry.role}
                    key={entry.id}
                    messageId={entry.id}
                    scrollAnchor={entry.scrollAnchor}
                  >
                    <TranscriptEntry entry={entry} />
                  </MessageScroller.Item>
                ))}
              </MessageScroller.Content>
            </MessageScroller.Viewport>
            <MessageScroller.Button
              className="lr-transcript__latest"
              direction="end"
              behavior="smooth"
            >
              Jump to latest
            </MessageScroller.Button>
          </MessageScroller.Root>
        ) : (
          <LiveSurfaceState
            className="lr-focused-session__state"
            kind={loadState === "ready" ? "empty" : loadState}
            title={loadStateTitle(loadState)}
            description={loadMessage ?? loadStateDescription(loadState)}
          />
        )}
      </div>
    </div>
  );
}

function TranscriptEntry({ entry }: { entry: SessionTranscriptEntry }) {
  if (entry.kind === "activity") {
    return (
      <section
        className="lr-transcript-activity"
        role={entry.announce ? "status" : undefined}
        aria-live={entry.announce ? "polite" : undefined}
        aria-label={`${entry.authorLabel} activity`}
      >
        <header>
          <span>{entry.authorLabel}</span>
          {entry.stateLabel ? <span>{entry.stateLabel}</span> : null}
          {entry.timestampLabel ? (
            <time dateTime={entry.timestampDateTime}>{entry.timestampLabel}</time>
          ) : null}
        </header>
        <div className="lr-transcript-entry__body">{entry.content}</div>
      </section>
    );
  }

  return (
    <article className="lr-transcript-message" aria-label={`${entry.authorLabel} message`}>
      <header>
        <span>{entry.authorLabel}</span>
        {entry.timestampLabel ? (
          <time dateTime={entry.timestampDateTime}>{entry.timestampLabel}</time>
        ) : null}
      </header>
      <div className="lr-transcript-entry__body">{entry.content}</div>
      {entry.streaming ? <span className="lr-transcript-entry__streaming">Updating</span> : null}
    </article>
  );
}

function loadStateTitle(state: FocusedSessionLoadState): string {
  switch (state) {
    case "loading":
      return "Loading transcript";
    case "empty":
    case "ready":
      return "No transcript content";
    case "unavailable":
      return "Transcript unavailable";
    case "error":
      return "Transcript could not be read";
  }
}

function loadStateDescription(state: FocusedSessionLoadState): string {
  switch (state) {
    case "loading":
      return "Waiting for the selected session read.";
    case "empty":
    case "ready":
      return "The selected source returned no transcript entries.";
    case "unavailable":
      return "The authoritative source cannot currently provide this transcript.";
    case "error":
      return "The latest transcript read failed. No stale content is presented as current.";
  }
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

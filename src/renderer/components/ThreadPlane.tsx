import { MessageScroller } from "@shadcn/react/message-scroller";
import { useId, type ReactNode } from "react";
import type {
  FreshnessTruth,
  ThreadAuthority,
  TranscriptMessage,
} from "../../shared/domain";
import { formatAbsoluteTime } from "./format";
import { FreshnessStatus } from "./SourceStatus";
import "./control-room.css";

const ROLE_LABELS: Record<TranscriptMessage["role"], string> = {
  user: "You",
  assistant: "Codex",
  system: "System",
  tool: "Tool",
};

export interface ThreadPlaneProps {
  title: string;
  projectName: string;
  messages: readonly TranscriptMessage[];
  authority: ThreadAuthority;
  freshness?: FreshnessTruth;
  updatedAt?: number;
  stale?: boolean;
  streaming?: boolean;
  now?: number;
  emptyMessage?: string;
  footer?: ReactNode;
  onOpenInCodex?: () => void;
}

export function ThreadPlane({
  title,
  projectName,
  messages,
  authority,
  freshness,
  updatedAt,
  stale = false,
  streaming = false,
  now,
  emptyMessage = "No transcript content is available for this task.",
  footer,
  onOpenInCodex,
}: ThreadPlaneProps) {
  const titleId = useId();

  return (
    <section className="cr-thread-plane" aria-labelledby={titleId}>
      <header className="cr-plane-header">
        <div className="cr-plane-header__identity">
          <p className="cr-eyebrow">{projectName}</p>
          <h2 id={titleId} className="cr-plane-title">
            {title}
          </h2>
          <FreshnessStatus
            authority={authority}
            freshness={freshness}
            updatedAt={updatedAt}
            stale={stale}
            now={now}
          />
        </div>
        {onOpenInCodex ? (
          <button className="cr-text-action" type="button" onClick={onOpenInCodex}>
            Open in Codex
          </button>
        ) : null}
      </header>

      <MessageScroller.Provider
        autoScroll
        defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={64}
      >
        <MessageScroller.Root className="cr-thread-transcript">
          <MessageScroller.Viewport
            className="cr-thread-transcript__viewport"
            aria-label={`${title} transcript`}
            preserveScrollOnPrepend
          >
            <MessageScroller.Content
              className="cr-thread-transcript__content"
              aria-busy={streaming}
            >
              {messages.length ? (
                messages.map((message) => {
                  const roleLabel = message.authorLabel ?? ROLE_LABELS[message.role];
                  const isMarker = message.role === "system" || message.role === "tool";

                  return (
                    <MessageScroller.Item
                      key={message.id}
                      className={`cr-transcript-message cr-transcript-message--${message.role}`}
                      messageId={message.id}
                      scrollAnchor={message.scrollAnchor}
                    >
                      {isMarker ? (
                        <p className="cr-transcript-marker">
                          <span>{roleLabel}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{message.text}</span>
                        </p>
                      ) : (
                        <article aria-label={`${roleLabel} message`}>
                          <header className="cr-transcript-message__header">
                            <span>{roleLabel}</span>
                            {message.createdAt ? (
                              <time
                                dateTime={new Date(message.createdAt).toISOString()}
                                title={formatAbsoluteTime(message.createdAt)}
                              >
                                {new Date(message.createdAt).toLocaleTimeString([], {
                                  hour: "numeric",
                                  minute: "2-digit",
                                })}
                              </time>
                            ) : null}
                          </header>
                          <p className="cr-transcript-message__text">{message.text}</p>
                          {message.isStreaming ? (
                            <span className="cr-streaming-label">Updating</span>
                          ) : null}
                        </article>
                      )}
                    </MessageScroller.Item>
                  );
                })
              ) : (
                <p className="cr-thread-transcript__empty">{emptyMessage}</p>
              )}
            </MessageScroller.Content>
          </MessageScroller.Viewport>
          <MessageScroller.Button
            className="cr-jump-latest"
            direction="end"
            behavior="auto"
          >
            Jump to latest
          </MessageScroller.Button>
        </MessageScroller.Root>
      </MessageScroller.Provider>

      {footer ? <footer className="cr-thread-plane__footer">{footer}</footer> : null}
    </section>
  );
}

import { useId } from "react";

import "./control-room.css";

export type ActivityTimelineState =
  | "complete"
  | "current"
  | "waiting"
  | "failed"
  | "unknown";

export interface ActivityTimelineItem {
  id: string;
  label: string;
  state: ActivityTimelineState;
  stateLabel: string;
  summary?: string;
  timestampLabel?: string;
  timestampDateTime?: string;
  messageId?: string;
}

export interface ActivityTimelineProps {
  items: readonly ActivityTimelineItem[];
  currentItemId?: string | null;
  ariaLabel?: string;
  emptyMessage?: string;
  onSelect?: (item: ActivityTimelineItem) => void;
  className?: string;
}

export function ActivityTimeline({
  items,
  currentItemId,
  ariaLabel = "Session activity timeline",
  emptyMessage = "No explicit activity events are available.",
  onSelect,
  className,
}: ActivityTimelineProps) {
  const descriptionId = useId();

  return (
    <nav
      className={joinClassNames("lr-activity-timeline", className)}
      aria-label={ariaLabel}
      aria-describedby={descriptionId}
    >
      <header className="lr-activity-timeline__heading">
        <span>Activity</span>
        <small id={descriptionId}>Observed session events</small>
      </header>
      {items.length ? (
        <ol className="lr-activity-timeline__list">
          {items.map((item) => {
            const current = item.id === currentItemId || item.state === "current";
            const content = (
              <>
                <span className="lr-activity-timeline__mark" aria-hidden="true" />
                <span className="lr-activity-timeline__copy">
                  <span className="lr-activity-timeline__title-row">
                    <strong>{item.label}</strong>
                    {item.timestampLabel ? (
                      <time dateTime={item.timestampDateTime}>{item.timestampLabel}</time>
                    ) : null}
                  </span>
                  {item.summary ? <span>{item.summary}</span> : null}
                  <small>{item.stateLabel}</small>
                </span>
              </>
            );

            return (
              <li key={item.id} data-state={item.state}>
                {onSelect ? (
                  <button
                    type="button"
                    aria-current={current ? "step" : undefined}
                    onClick={() => onSelect(item)}
                  >
                    {content}
                  </button>
                ) : (
                  <div aria-current={current ? "step" : undefined}>{content}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="lr-activity-timeline__empty">{emptyMessage}</p>
      )}
    </nav>
  );
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

import { useId, type ReactNode } from "react";

import {
  ConnectionIndicator,
  SourceIndicator,
  type ConnectionIndicatorProps,
  type SourceIndicatorProps,
} from "./LiveIndicators";
import "./control-room.css";

export interface SessionAction {
  id: string;
  label: string;
  onInvoke: () => void;
  description?: string;
  shortcut?: string;
  variant?: "primary" | "secondary" | "quiet" | "danger";
  disabled?: boolean;
  disabledReason?: string;
}

export interface SessionInstrumentProps {
  projectName: string;
  sessionTitle: string;
  sessionLabel?: string;
  detail?: string;
  source?: SourceIndicatorProps;
  connection?: ConnectionIndicatorProps;
  actions?: readonly SessionAction[];
  className?: string;
}

export function SessionInstrument({
  projectName,
  sessionTitle,
  sessionLabel = "Focused session",
  detail,
  source,
  connection,
  actions = [],
  className,
}: SessionInstrumentProps) {
  const titleId = useId();

  return (
    <header className={joinClassNames("lr-session-instrument", className)}>
      <div className="lr-session-instrument__identity">
        <p className="lr-kicker">{sessionLabel}</p>
        <h1 id={titleId}>{sessionTitle}</h1>
        <p className="lr-session-instrument__project">{projectName}</p>
        {detail ? <p className="lr-session-instrument__detail">{detail}</p> : null}
      </div>
      <div className="lr-session-instrument__status" aria-label="Session source status">
        {connection ? <ConnectionIndicator {...connection} /> : null}
        {source ? <SourceIndicator {...source} /> : null}
      </div>
      {actions.length ? (
        <div className="lr-session-instrument__actions" aria-label="Session actions">
          {actions.map((action) => <SessionActionButton action={action} key={action.id} />)}
        </div>
      ) : null}
    </header>
  );
}

export interface SessionActionShelfProps {
  label?: string;
  description?: ReactNode;
  actions?: readonly SessionAction[];
  children?: ReactNode;
  className?: string;
}

export function SessionActionShelf({
  label = "Session actions",
  description,
  actions = [],
  children,
  className,
}: SessionActionShelfProps) {
  if (!description && !actions.length && !children) return null;

  return (
    <section className={joinClassNames("lr-session-shelf", className)} aria-label={label}>
      <div className="lr-session-shelf__copy">
        {description ? <div className="lr-session-shelf__description">{description}</div> : null}
        {children}
      </div>
      {actions.length ? (
        <div className="lr-session-shelf__actions">
          {actions.map((action) => <SessionActionButton action={action} key={action.id} />)}
        </div>
      ) : null}
    </section>
  );
}

function SessionActionButton({ action }: { action: SessionAction }) {
  const descriptionId = useId();
  const hasDescription = Boolean(action.disabled && action.disabledReason);

  return (
    <span className="lr-action-wrap">
      <button
        className={`lr-button lr-button--${action.variant ?? "secondary"}`}
        type="button"
        disabled={action.disabled}
        aria-describedby={hasDescription ? descriptionId : undefined}
        title={action.description}
        onClick={action.onInvoke}
      >
        <span>{action.label}</span>
        {action.shortcut ? <kbd>{action.shortcut}</kbd> : null}
      </button>
      {hasDescription ? (
        <span id={descriptionId} className="lr-visually-hidden">
          {action.disabledReason}
        </span>
      ) : null}
    </span>
  );
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

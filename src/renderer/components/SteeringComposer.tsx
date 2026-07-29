import { useId, type FormEvent, type KeyboardEvent } from "react";

import { LiveSurfaceState } from "./LiveSurfaceState";
import "./control-room.css";

interface SteeringComposerCommonProps {
  targetLabel: string;
  heading?: string;
  className?: string;
}

interface InteractiveSteeringComposerProps extends SteeringComposerCommonProps {
  value: string;
  sending?: boolean;
  maxLength?: number;
  error?: string | null;
  description?: string;
  onValueChange: (value: string) => void;
  onEscape?: () => void;
}

export interface OwnedSteeringComposerProps extends InteractiveSteeringComposerProps {
  capability: "owned";
  mode?: "steer" | "follow-up";
  onSubmit: (value: string) => void | Promise<void>;
}

export interface TakeoverSteeringComposerProps extends InteractiveSteeringComposerProps {
  capability: "takeover";
  desktopClosedAndTaskStopped: boolean;
  onDesktopClosedAndTaskStoppedChange: (confirmed: boolean) => void;
  onTakeoverAndContinue: (value: string) => void | Promise<void>;
  takeoverReason?: string;
}

export interface ViewOnlySteeringComposerProps extends SteeringComposerCommonProps {
  capability: "view-only";
  reason: string;
  handoffLabel?: string;
  onHandoff?: () => void;
}

export interface UnavailableSteeringComposerProps extends SteeringComposerCommonProps {
  capability: "unavailable";
  reason: string;
}

export interface LoadingSteeringComposerProps extends SteeringComposerCommonProps {
  capability: "loading";
  reason?: string;
}

export type SteeringComposerProps =
  | OwnedSteeringComposerProps
  | TakeoverSteeringComposerProps
  | ViewOnlySteeringComposerProps
  | UnavailableSteeringComposerProps
  | LoadingSteeringComposerProps;

export function SteeringComposer(props: SteeringComposerProps) {
  if (props.capability === "loading") {
    return (
      <LiveSurfaceState
        compact
        className={props.className}
        kind="loading"
        title="Checking steering capability"
        description={props.reason ?? `Waiting for the current capability for ${props.targetLabel}.`}
      />
    );
  }

  if (props.capability === "view-only") {
    return (
      <LiveSurfaceState
        compact
        className={props.className}
        kind="view-only"
        title={props.heading ?? "View-only session"}
        description={props.reason}
        action={props.onHandoff ? {
          label: props.handoffLabel ?? "Open in Codex",
          onAction: props.onHandoff,
        } : undefined}
      />
    );
  }

  if (props.capability === "unavailable") {
    return (
      <LiveSurfaceState
        compact
        className={props.className}
        kind="unavailable"
        title={props.heading ?? "Steering unavailable"}
        description={props.reason}
      />
    );
  }

  return <InteractiveComposer {...props} />;
}

function InteractiveComposer(props: OwnedSteeringComposerProps | TakeoverSteeringComposerProps) {
  const {
    targetLabel,
    heading,
    value,
    sending = false,
    maxLength,
    error,
    description,
    onValueChange,
    onEscape,
    className,
  } = props;
  const inputId = useId();
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const confirmationId = `${inputId}-takeover-confirmation`;
  const takeover = props.capability === "takeover";
  const mode = takeover ? "continue" : props.mode ?? "steer";
  const confirmed = !takeover || props.desktopClosedAndTaskStopped;
  const cannotSend = sending || !value.trim() || !confirmed;
  const resolvedHeading = heading ?? (
    takeover
      ? "Take over and continue"
      : mode === "follow-up"
        ? "Send a follow-up"
        : "Steer this owned session"
  );
  const placeholder = takeover
    ? `Continue ${targetLabel} after takeover`
    : mode === "follow-up"
      ? `Follow up with ${targetLabel}`
      : `Steer ${targetLabel}`;

  const submit = () => {
    const nextValue = value.trim();
    if (cannotSend || !nextValue) return;
    if (props.capability === "takeover") {
      void props.onTakeoverAndContinue(nextValue);
    } else {
      void props.onSubmit(nextValue);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.currentTarget.blur();
      onEscape?.();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className={joinClassNames("lr-steering-composer", className)}
      aria-label={resolvedHeading}
      aria-busy={sending}
      onSubmit={handleSubmit}
    >
      <div className="lr-steering-composer__heading">
        <label htmlFor={inputId}>{resolvedHeading}</label>
        <span>To {targetLabel}</span>
      </div>
      {takeover ? (
        <div className="lr-steering-composer__takeover">
          <p>
            {props.takeoverReason ??
              "A resumable task ID does not prove that taking control is safe."}
          </p>
          <label htmlFor={confirmationId}>
            <input
              id={confirmationId}
              type="checkbox"
              checked={props.desktopClosedAndTaskStopped}
              disabled={sending}
              onChange={(event) => props.onDesktopClosedAndTaskStoppedChange(event.target.checked)}
            />
            <span>Desktop is closed and this task is stopped</span>
          </label>
        </div>
      ) : null}
      <div className="lr-steering-composer__controls">
        <textarea
          id={inputId}
          rows={1}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={sending}
          aria-invalid={Boolean(error)}
          aria-describedby={`${descriptionId}${error ? ` ${errorId}` : ""}`}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button className="lr-button lr-button--primary" type="submit" disabled={cannotSend}>
          {sending
            ? takeover ? "Taking over" : "Sending"
            : takeover ? "Take over and continue" : mode === "follow-up" ? "Follow up" : "Send"}
        </button>
      </div>
      <div className="lr-steering-composer__meta">
        <p id={descriptionId}>
          {description ?? (takeover
            ? "Confirmation permits this app-server to resume the stopped task and send this continuation."
            : "Enter sends. Shift Enter adds a line. Escape leaves the composer.")}
        </p>
        {maxLength ? <span>{value.length} / {maxLength}</span> : null}
      </div>
      {error ? <p id={errorId} className="lr-steering-composer__error" role="alert">{error}</p> : null}
    </form>
  );
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

import "./control-room.css";

export type LiveConnectionState =
  | "connected"
  | "connecting"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface ConnectionIndicatorProps {
  state: LiveConnectionState;
  label: string;
  detail?: string;
  className?: string;
}

export function ConnectionIndicator({
  state,
  label,
  detail,
  className,
}: ConnectionIndicatorProps) {
  return (
    <span
      className={joinClassNames("lr-indicator", className)}
      data-connection={state}
      role="status"
      aria-live="polite"
      title={detail}
    >
      <span className="lr-indicator__mark" aria-hidden="true" />
      <span>{label}</span>
      {detail ? <span className="lr-indicator__detail">{detail}</span> : null}
    </span>
  );
}

export type LiveSourceAuthority =
  | "live"
  | "persisted"
  | "rollout-evidence"
  | "partial"
  | "stale"
  | "unavailable";

export interface SourceIndicatorProps {
  authority: LiveSourceAuthority;
  label: string;
  detail?: string;
  observedLabel?: string;
  className?: string;
}

export function SourceIndicator({
  authority,
  label,
  detail,
  observedLabel,
  className,
}: SourceIndicatorProps) {
  return (
    <span
      className={joinClassNames("lr-indicator", className)}
      data-source={authority}
      title={detail}
    >
      <span className="lr-indicator__mark" aria-hidden="true" />
      <span>{label}</span>
      {observedLabel ? (
        <span className="lr-indicator__detail">{observedLabel}</span>
      ) : null}
    </span>
  );
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

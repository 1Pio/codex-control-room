import { formatAbsoluteTime, formatRelativeTime } from "./format";
import type { FreshnessTruth, ThreadAuthority } from "../../shared/domain";
import type { ConnectionState } from "./types";
import "./control-room.css";

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  live: "Live connection",
  connecting: "Connecting",
  persisted: "Persisted state",
  stale: "Stale state",
  unavailable: "Live state unavailable",
  error: "Connection failed",
};

const AUTHORITY_LABELS: Record<ThreadAuthority, string> = {
  "adapter-live": "Adapter live",
  persisted: "Persisted Codex state",
  "rollout-evidence": "Rollout evidence",
};

export interface ConnectionStatusProps {
  state: ConnectionState;
  detail?: string;
  announce?: boolean;
  className?: string;
}

export function ConnectionStatus({
  state,
  detail,
  announce = false,
  className = "",
}: ConnectionStatusProps) {
  const label = CONNECTION_LABELS[state];

  return (
    <span
      className={`cr-source-status cr-source-status--${state} ${className}`.trim()}
      data-connection-state={state}
      role={announce ? "status" : undefined}
    >
      <span className="cr-source-status__mark" aria-hidden="true" />
      <span>{label}</span>
      {detail ? <span className="cr-source-status__detail">{detail}</span> : null}
    </span>
  );
}

export interface FreshnessStatusProps {
  authority: ThreadAuthority;
  freshness?: FreshnessTruth;
  updatedAt?: number;
  now?: number;
  stale?: boolean;
  className?: string;
}

export function FreshnessStatus({
  authority,
  freshness,
  updatedAt,
  now,
  stale = false,
  className = "",
}: FreshnessStatusProps) {
  const observedAt = freshness?.observedAt ?? updatedAt;
  const age = observedAt
    ? formatRelativeTime(observedAt, now)
    : "update time unknown";
  const isStale = stale || freshness?.state === "stale";
  const isCaution = isStale || freshness?.state === "unavailable";
  const title = [
    observedAt ? formatAbsoluteTime(observedAt) : null,
    freshness?.explanation,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <span
      className={`cr-freshness ${isCaution ? "cr-freshness--stale" : ""} ${className}`.trim()}
      data-authority={authority}
      data-freshness={freshness?.state}
      data-stale={isStale || undefined}
      title={title || undefined}
    >
      <span>{freshness?.label ?? AUTHORITY_LABELS[authority]}</span>
      <span aria-hidden="true"> · </span>
      <span>{isStale ? `last seen ${age}` : `updated ${age}`}</span>
      {freshness?.explanation ? (
        <span className="cr-visually-hidden">. {freshness.explanation}</span>
      ) : null}
    </span>
  );
}

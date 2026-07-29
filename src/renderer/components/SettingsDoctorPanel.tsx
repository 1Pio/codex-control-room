import { useId } from "react";

import {
  ConnectionIndicator,
  SourceIndicator,
  type ConnectionIndicatorProps,
  type SourceIndicatorProps,
} from "./LiveIndicators";
import { LiveSurfaceState } from "./LiveSurfaceState";
import "./control-room.css";

export type SettingsDoctorCheckState =
  | "ready"
  | "attention"
  | "failed"
  | "checking"
  | "unknown";

export interface SettingsDoctorCheck {
  id: string;
  label: string;
  state: SettingsDoctorCheckState;
  stateLabel: string;
  summary: string;
  detail?: string;
  actionLabel?: string;
}

export interface SettingsDoctorPanelProps {
  state: "ready" | "loading" | "partial" | "unavailable" | "error";
  statement: string;
  checks: readonly SettingsDoctorCheck[];
  title?: string;
  description?: string;
  source?: SourceIndicatorProps;
  connection?: ConnectionIndicatorProps;
  observedLabel?: string;
  runLabel?: string;
  running?: boolean;
  onRun?: () => void;
  onCheckAction?: (checkId: string) => void;
  className?: string;
}

export function SettingsDoctorPanel({
  state,
  statement,
  checks,
  title = "Settings Doctor",
  description = "Checks the visible Control Room configuration without changing provider state.",
  source,
  connection,
  observedLabel,
  runLabel = "Run checks",
  running = false,
  onRun,
  onCheckAction,
  className,
}: SettingsDoctorPanelProps) {
  const titleId = useId();

  return (
    <section
      className={joinClassNames("lr-settings-doctor", className)}
      aria-labelledby={titleId}
      aria-busy={state === "loading" || running}
    >
      <header className="lr-settings-doctor__heading">
        <div>
          <p className="lr-kicker">Environment checks</p>
          <h2 id={titleId}>{title}</h2>
          <p>{description}</p>
        </div>
        <div className="lr-settings-doctor__indicators">
          {connection ? <ConnectionIndicator {...connection} /> : null}
          {source ? <SourceIndicator {...source} /> : null}
        </div>
      </header>

      <div className="lr-settings-doctor__summary" data-state={state} role="status" aria-live="polite">
        <span className="lr-state-mark" data-state={state} aria-hidden="true" />
        <div>
          <strong>{statement}</strong>
          {observedLabel ? <small>{observedLabel}</small> : null}
        </div>
        {onRun ? (
          <button className="lr-button lr-button--secondary" type="button" disabled={running} onClick={onRun}>
            {running ? "Checking" : runLabel}
          </button>
        ) : null}
      </div>

      {checks.length ? (
        <ul className="lr-settings-doctor__checks">
          {checks.map((check) => (
            <li key={check.id} data-state={check.state}>
              <span className="lr-doctor-check__mark" aria-hidden="true" />
              <div className="lr-doctor-check__copy">
                <span className="lr-doctor-check__title-row">
                  <strong>{check.label}</strong>
                  <span>{check.stateLabel}</span>
                </span>
                <p>{check.summary}</p>
                {check.detail ? <small>{check.detail}</small> : null}
              </div>
              {check.actionLabel && onCheckAction ? (
                <button
                  className="lr-button lr-button--quiet"
                  type="button"
                  onClick={() => onCheckAction(check.id)}
                >
                  {check.actionLabel}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <LiveSurfaceState
          kind={state === "ready" ? "empty" : state}
          title={state === "loading" ? "Waiting for checks" : "No checks available"}
          description={state === "loading"
            ? "The current environment has not returned check results yet."
            : "No configuration checks were supplied for this environment."}
        />
      )}
    </section>
  );
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

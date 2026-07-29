import type { ReactNode } from "react";

import "./control-room.css";

export type LiveSurfaceStateKind =
  | "loading"
  | "empty"
  | "partial"
  | "view-only"
  | "unavailable"
  | "error";

export interface LiveSurfaceStateAction {
  label: string;
  onAction: () => void;
}

export interface LiveSurfaceStateProps {
  kind: LiveSurfaceStateKind;
  title: string;
  description: string;
  action?: LiveSurfaceStateAction;
  compact?: boolean;
  children?: ReactNode;
  className?: string;
}

export function LiveSurfaceState({
  kind,
  title,
  description,
  action,
  compact = false,
  children,
  className,
}: LiveSurfaceStateProps) {
  const role = kind === "error" ? "alert" : kind === "loading" ? "status" : undefined;

  return (
    <section
      className={joinClassNames(
        "lr-surface-state",
        compact && "lr-surface-state--compact",
        className,
      )}
      data-state={kind}
      role={role}
      aria-live={kind === "loading" ? "polite" : undefined}
    >
      <span className="lr-state-mark" data-state={kind} aria-hidden="true" />
      <div className="lr-surface-state__copy">
        <strong>{title}</strong>
        <p>{description}</p>
        {children}
      </div>
      {action ? (
        <button className="lr-button lr-button--quiet" type="button" onClick={action.onAction}>
          {action.label}
        </button>
      ) : null}
    </section>
  );
}

function joinClassNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

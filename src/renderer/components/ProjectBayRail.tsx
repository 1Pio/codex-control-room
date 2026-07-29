import { useEffect, useId, useRef } from "react";

import { LiveSurfaceState, type LiveSurfaceStateKind } from "./LiveSurfaceState";
import "./control-room.css";

export type ProjectBaySessionState =
  | "needs-you"
  | "failed"
  | "working"
  | "quiet"
  | "unavailable";

export interface ProjectBaySessionItem {
  id: string;
  title: string;
  state: ProjectBaySessionState;
  stateLabel: string;
  reason: string;
  updatedLabel?: string;
  sourceLabel?: string;
  partial?: boolean;
}

export interface ProjectBayGroup {
  id: string;
  name: string;
  path?: string;
  summary?: string;
  sessions: readonly ProjectBaySessionItem[];
}

export interface ProjectBayRailProps {
  projects: readonly ProjectBayGroup[];
  countLabel?: string;
  selectedProjectId?: string | null;
  selectedSessionId?: string | null;
  state?: "ready" | Extract<LiveSurfaceStateKind, "loading" | "empty" | "partial" | "unavailable" | "error">;
  stateMessage?: string;
  ariaLabel?: string;
  onSelectProject?: (projectId: string) => void;
  onSelectSession?: (projectId: string, sessionId: string) => void;
  className?: string;
}

export function ProjectBayRail({
  projects,
  countLabel,
  selectedProjectId,
  selectedSessionId,
  state = projects.length ? "ready" : "empty",
  stateMessage,
  ariaLabel = "Project bays",
  onSelectProject,
  onSelectSession,
  className,
}: ProjectBayRailProps) {
  const headingId = useId();
  const railRef = useRef<HTMLElement>(null);
  const selectedSessionRef = useRef<HTMLButtonElement>(null);
  const isLoading = state === "loading";
  const showContent = projects.length > 0 && state !== "loading" && state !== "error";

  useEffect(() => {
    if (!showContent || !selectedSessionId || !railRef.current?.closest("[data-active='true']")) return;
    const frame = window.requestAnimationFrame(() => {
      selectedSessionRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
      selectedSessionRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedSessionId, showContent]);

  return (
    <nav
      ref={railRef}
      className={joinClassNames("lr-project-bay", className)}
      aria-label={ariaLabel}
      aria-busy={isLoading}
    >
      <header className="lr-project-bay__heading">
        <div>
          <p className="lr-kicker">Project bays</p>
          <h2 id={headingId}>Sessions</h2>
        </div>
        <span className="lr-project-bay__count">
          {countLabel ?? `${projects.reduce((count, project) => count + project.sessions.length, 0)} shown`}
        </span>
      </header>

      {state !== "ready" && state !== "empty" && showContent ? (
        <LiveSurfaceState
          compact
          kind={state}
          title={stateTitle(state)}
          description={stateMessage ?? stateDescription(state)}
        />
      ) : null}

      {showContent ? (
        <div className="lr-project-bay__scroll">
          {projects.map((project) => {
            const projectSelected = project.id === selectedProjectId;
            const projectHeadingId = `${headingId}-${safeId(project.id)}`;

            return (
              <section
                className="lr-project-bay__group"
                data-selected={projectSelected ? "true" : "false"}
                aria-labelledby={projectHeadingId}
                key={project.id}
              >
                <header className="lr-project-bay__group-heading">
                  {onSelectProject ? (
                    <button
                      id={projectHeadingId}
                      className="lr-project-bay__project-action"
                      type="button"
                      aria-current={projectSelected ? "true" : undefined}
                      onClick={() => onSelectProject(project.id)}
                    >
                      <strong>{project.name}</strong>
                      {project.summary ? <span>{project.summary}</span> : null}
                    </button>
                  ) : (
                    <div id={projectHeadingId} className="lr-project-bay__project-label">
                      <strong>{project.name}</strong>
                      {project.summary ? <span>{project.summary}</span> : null}
                    </div>
                  )}
                  {project.path ? <p title={project.path}>{project.path}</p> : null}
                </header>

                {project.sessions.length ? (
                  <ul className="lr-project-bay__sessions">
                    {project.sessions.map((session) => {
                      const selected = session.id === selectedSessionId;
                      const content = (
                        <>
                          <span className="lr-session-state-mark" aria-hidden="true" />
                          <span className="lr-project-bay__session-copy">
                            <span className="lr-project-bay__session-title-row">
                              <strong>{session.title}</strong>
                              {session.updatedLabel ? <time>{session.updatedLabel}</time> : null}
                            </span>
                            <span className="lr-project-bay__session-reason">{session.reason}</span>
                            <span className="lr-project-bay__session-meta">
                              <span>{session.stateLabel}</span>
                              {session.sourceLabel ? <span>{session.sourceLabel}</span> : null}
                              {session.partial ? <span>Partial record</span> : null}
                            </span>
                          </span>
                        </>
                      );
                      return (
                        <li key={session.id}>
                          {onSelectSession ? (
                            <button
                              ref={selected ? selectedSessionRef : undefined}
                              className="lr-project-bay__session"
                              type="button"
                              data-state={session.state}
                              aria-current={selected ? "page" : undefined}
                              onClick={() => onSelectSession(project.id, session.id)}
                            >
                              {content}
                            </button>
                          ) : (
                            <div
                              className="lr-project-bay__session"
                              data-state={session.state}
                              aria-current={selected ? "page" : undefined}
                            >
                              {content}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="lr-project-bay__group-empty">No sessions are available in this project.</p>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <LiveSurfaceState
          kind={state === "ready" ? "empty" : state}
          title={stateTitle(state === "ready" ? "empty" : state)}
          description={stateMessage ?? stateDescription(state === "ready" ? "empty" : state)}
        />
      )}
    </nav>
  );
}

function stateTitle(state: Exclude<ProjectBayRailProps["state"], undefined | "ready">): string {
  switch (state) {
    case "loading":
      return "Loading Codex sessions";
    case "partial":
      return "Some sessions are not shown";
    case "unavailable":
      return "Session source unavailable";
    case "error":
      return "Sessions could not be loaded";
    case "empty":
      return "No sessions found";
  }
}

function stateDescription(state: Exclude<ProjectBayRailProps["state"], undefined | "ready">): string {
  switch (state) {
    case "loading":
      return "Waiting for the current Codex session list.";
    case "partial":
      return "The visible list is bounded or incomplete. No missing session state is inferred.";
    case "unavailable":
      return "The authoritative session source cannot currently be reached.";
    case "error":
      return "The last read failed. Existing items are not treated as current.";
    case "empty":
      return "The current source returned no sessions.";
  }
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function joinClassNames(...values: Array<string | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

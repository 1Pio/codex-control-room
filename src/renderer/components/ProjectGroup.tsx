import { StatusGlyph } from "./StatusGlyph";
import { ThreadSlip } from "./ThreadSlip";
import {
  threadStatusKind,
  type ProjectView,
  type ThreadStatusKind,
} from "../../shared/domain";
import "./control-room.css";

const STATUS_PRIORITY: Record<ThreadStatusKind, number> = {
  "needs-you": 0,
  failed: 1,
  working: 2,
  unavailable: 3,
  quiet: 4,
};

function highestStatus(project: ProjectView): ThreadStatusKind {
  if (!project.threads.length) return "unavailable";
  return project.threads.reduce<ThreadStatusKind>((highest, thread) => {
    const current = threadStatusKind(thread);
    return STATUS_PRIORITY[current] < STATUS_PRIORITY[highest] ? current : highest;
  }, "quiet");
}

export interface ProjectGroupProps {
  project: ProjectView;
  selected?: boolean;
  selectedThreadId?: string | null;
  voiceThreadId?: string | null;
  now?: number;
  onSelectProject?: (projectId: string) => void;
  onSelectThread?: (threadId: string) => void;
  onFocusThread?: (threadId: string) => void;
  onOpenThreadInCodex?: (threadId: string) => void;
}

export function ProjectGroup({
  project,
  selected = false,
  selectedThreadId,
  voiceThreadId,
  now,
  onSelectProject,
  onSelectThread,
  onFocusThread,
  onOpenThreadInCodex,
}: ProjectGroupProps) {
  const counts = project.threads.reduce(
    (next, thread) => {
      if (thread.attention === "needs-you") next.needsYou += 1;
      if (thread.activity === "working") next.working += 1;
      if (thread.activity === "failed") next.failed += 1;
      if (thread.activity === "unavailable") next.unavailable += 1;
      return next;
    },
    { needsYou: 0, working: 0, failed: 0, unavailable: 0 },
  );

  const status = highestStatus(project);
  const titleId = `project-${project.id}-title`;
  const summary = [
    counts.needsYou ? `${counts.needsYou} need you` : null,
    counts.working ? `${counts.working} working` : null,
    counts.failed ? `${counts.failed} failed` : null,
    counts.unavailable ? `${counts.unavailable} live status unavailable` : null,
  ].filter(Boolean);

  return (
    <section
      className={`cr-project-group ${selected ? "cr-project-group--selected" : ""}`.trim()}
      aria-labelledby={titleId}
      data-project-id={project.id}
    >
      <header className="cr-project-group__header">
        <div className="cr-project-group__identity">
          <StatusGlyph kind={status} showLabel={false} />
          <div>
            <h2 id={titleId} className="cr-project-group__title">
              {onSelectProject ? (
                <button
                  type="button"
                  className="cr-project-group__focus"
                  aria-pressed={selected}
                  onClick={() => onSelectProject(project.id)}
                >
                  {project.name}
                </button>
              ) : (
                project.name
              )}
            </h2>
            {project.path ? (
              <p className="cr-project-group__path" title={project.path}>
                {project.path}
              </p>
            ) : null}
          </div>
        </div>
        <p className="cr-project-group__counts" aria-label={summary.join(", ") || "Quiet"}>
          {summary.length ? summary.join(" · ") : "Quiet"}
        </p>
      </header>

      {project.threads.length ? (
        <ul className="cr-project-group__threads" aria-label={`${project.name} tasks`}>
          {project.threads.map((thread) => (
            <ThreadSlip
              key={thread.id}
              thread={thread}
              selected={thread.id === selectedThreadId}
              voiceEvidence={thread.id === voiceThreadId}
              now={now}
              onSelect={onSelectThread}
              onFocus={onFocusThread}
              onOpenInCodex={onOpenThreadInCodex}
            />
          ))}
        </ul>
      ) : (
        <p className="cr-project-group__empty">No known tasks in this project.</p>
      )}
    </section>
  );
}

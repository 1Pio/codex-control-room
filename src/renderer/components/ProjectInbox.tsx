import type { KeyboardEvent } from "react";
import { ProjectGroup } from "./ProjectGroup";
import type { ProjectView } from "../../shared/domain";
import "./control-room.css";

export type InboxNavigation =
  | "previous-thread"
  | "next-thread"
  | "previous-project"
  | "next-project";

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT")
  );
}

export interface ProjectInboxProps {
  projects: readonly ProjectView[];
  selectedProjectId?: string | null;
  selectedThreadId?: string | null;
  voiceThreadId?: string | null;
  now?: number;
  label?: string;
  onNavigate?: (direction: InboxNavigation) => void;
  onSelectProject?: (projectId: string) => void;
  onSelectThread?: (threadId: string) => void;
  onFocusThread?: (threadId: string) => void;
  onOpenThreadInCodex?: (threadId: string) => void;
}

export function ProjectInbox({
  projects,
  selectedProjectId,
  selectedThreadId,
  voiceThreadId,
  now,
  label = "Project inbox",
  onNavigate,
  onSelectProject,
  onSelectThread,
  onFocusThread,
  onOpenThreadInCodex,
}: ProjectInboxProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!onNavigate || isEditableTarget(event.target)) return;

    const key = event.key.toLowerCase();
    const direction =
      key === "j" || key === "arrowdown"
        ? "next-thread"
        : key === "k" || key === "arrowup"
          ? "previous-thread"
          : key === "h" || key === "arrowleft"
            ? "previous-project"
            : key === "l" || key === "arrowright"
              ? "next-project"
              : null;

    if (direction) {
      event.preventDefault();
      onNavigate(direction);
    }
  };

  return (
    <section
      className="cr-project-inbox"
      aria-label={label}
      onKeyDown={handleKeyDown}
    >
      {projects.length ? (
        <div className="cr-project-inbox__groups">
          {projects.map((project) => (
            <ProjectGroup
              key={project.id}
              project={project}
              selected={project.id === selectedProjectId}
              selectedThreadId={selectedThreadId}
              voiceThreadId={voiceThreadId}
              now={now}
              onSelectProject={onSelectProject}
              onSelectThread={onSelectThread}
              onFocusThread={onFocusThread}
              onOpenThreadInCodex={onOpenThreadInCodex}
            />
          ))}
        </div>
      ) : (
        <div className="cr-project-inbox__empty">
          <h2>No projects yet</h2>
          <p>Refresh persisted Codex state to discover tasks.</p>
        </div>
      )}
    </section>
  );
}

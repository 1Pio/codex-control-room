import type { ProjectView, ThreadId } from "../../shared/domain";

export type FocusState = "overview" | "project" | "voice";

export interface SelectionState {
  focus: FocusState;
  projectIds: readonly string[];
  threadIdsByProjectId: Readonly<Record<string, readonly ThreadId[]>>;
  selectedProjectId: string | null;
  selectedThreadId: ThreadId | null;
  voiceAvailable: boolean;
}

export type SelectionAction =
  | {
      type: "replace-projects";
      projects: readonly ProjectView[];
      voiceAvailable?: boolean;
    }
  | { type: "move-project"; delta: -1 | 1 }
  | { type: "move-thread"; delta: -1 | 1 }
  | { type: "select-thread"; projectId: string; threadId: ThreadId }
  | { type: "focus-selection" }
  | { type: "step-back" }
  | { type: "set-focus"; focus: FocusState };

export type KeyboardIntent =
  | { type: "selection"; action: SelectionAction }
  | { type: "open-selected-thread" }
  | { type: "open-commands" }
  | { type: "refresh" };

export interface KeyboardInput {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isTextInput?: boolean;
}

export function createSelectionState(
  projects: readonly ProjectView[] = [],
  voiceAvailable = false,
): SelectionState {
  return selectionReducer(
    {
      focus: "overview",
      projectIds: [],
      threadIdsByProjectId: {},
      selectedProjectId: null,
      selectedThreadId: null,
      voiceAvailable,
    },
    { type: "replace-projects", projects, voiceAvailable },
  );
}

export function selectionReducer(
  state: SelectionState,
  action: SelectionAction,
): SelectionState {
  switch (action.type) {
    case "replace-projects":
      return replaceProjects(state, action.projects, action.voiceAvailable);
    case "move-project":
      return moveProject(state, action.delta);
    case "move-thread":
      return moveThread(state, action.delta);
    case "select-thread":
      return selectThread(state, action.projectId, action.threadId);
    case "focus-selection":
      return state.selectedProjectId ? { ...state, focus: "project" } : state;
    case "step-back":
      if (state.focus === "voice") return { ...state, focus: "project" };
      if (state.focus === "project") return { ...state, focus: "overview" };
      return state;
    case "set-focus":
      if (action.focus === "voice" && !state.voiceAvailable) return state;
      if (action.focus === "project" && !state.selectedProjectId) return state;
      return { ...state, focus: action.focus };
  }
}

export function keyboardIntent(input: KeyboardInput): KeyboardIntent | null {
  const key = input.key.toLowerCase();
  if (input.metaKey && !input.ctrlKey && !input.altKey && key === "k") {
    return { type: "open-commands" };
  }
  if (input.metaKey || input.ctrlKey || input.altKey || input.isTextInput) {
    return null;
  }

  switch (key) {
    case "j":
    case "arrowdown":
      return { type: "selection", action: { type: "move-thread", delta: 1 } };
    case "k":
    case "arrowup":
      return { type: "selection", action: { type: "move-thread", delta: -1 } };
    case "h":
    case "arrowleft":
      return { type: "selection", action: { type: "move-project", delta: -1 } };
    case "l":
    case "arrowright":
      return { type: "selection", action: { type: "move-project", delta: 1 } };
    case "enter":
      return { type: "selection", action: { type: "focus-selection" } };
    case "escape":
      return { type: "selection", action: { type: "step-back" } };
    case "1":
      return {
        type: "selection",
        action: { type: "set-focus", focus: "overview" },
      };
    case "2":
      return {
        type: "selection",
        action: { type: "set-focus", focus: "project" },
      };
    case "3":
      return {
        type: "selection",
        action: { type: "set-focus", focus: "voice" },
      };
    case "/":
      return { type: "open-commands" };
    case "o":
      return { type: "open-selected-thread" };
    case "r":
      return { type: "refresh" };
    default:
      return null;
  }
}

export function reduceKeyboardSelection(
  state: SelectionState,
  intent: KeyboardIntent | null,
): SelectionState {
  return intent?.type === "selection"
    ? selectionReducer(state, intent.action)
    : state;
}

function replaceProjects(
  state: SelectionState,
  projects: readonly ProjectView[],
  voiceAvailable = state.voiceAvailable,
): SelectionState {
  const projectIds = projects.map((project) => project.id);
  const threadIdsByProjectId = Object.fromEntries(
    projects.map((project) => [
      project.id,
      project.threads.map((thread) => thread.id),
    ]),
  );
  const movedThreadProject = state.selectedThreadId
    ? projectContainingThread(projects, state.selectedThreadId)
    : null;
  let selectedProjectId = movedThreadProject ??
    (projectIds.includes(state.selectedProjectId ?? "")
      ? state.selectedProjectId
      : projectIds[0] ?? null);
  let selectedThreadId = movedThreadProject ? state.selectedThreadId : null;

  if (!selectedThreadId && selectedProjectId) {
    const threadIds = threadIdsByProjectId[selectedProjectId] ?? [];
    selectedThreadId = threadIds.includes(state.selectedThreadId ?? "")
      ? state.selectedThreadId
      : threadIds[0] ?? null;
  }

  const focus =
    state.focus === "voice" && !voiceAvailable
      ? selectedProjectId
        ? "project"
        : "overview"
      : state.focus === "project" && !selectedProjectId
        ? "overview"
        : state.focus;

  return {
    focus,
    projectIds,
    threadIdsByProjectId,
    selectedProjectId,
    selectedThreadId,
    voiceAvailable,
  };
}

function moveProject(state: SelectionState, delta: -1 | 1): SelectionState {
  if (!state.projectIds.length) return state;
  const currentIndex = Math.max(
    0,
    state.projectIds.indexOf(state.selectedProjectId ?? ""),
  );
  const nextIndex = clamp(currentIndex + delta, 0, state.projectIds.length - 1);
  const projectId = state.projectIds[nextIndex];
  if (!projectId || projectId === state.selectedProjectId) return state;
  return {
    ...state,
    selectedProjectId: projectId,
    selectedThreadId: state.threadIdsByProjectId[projectId]?.[0] ?? null,
  };
}

function moveThread(state: SelectionState, delta: -1 | 1): SelectionState {
  const projectId = state.selectedProjectId;
  if (!projectId) return state;
  const threadIds = state.threadIdsByProjectId[projectId] ?? [];
  if (!threadIds.length) return state;
  const currentIndex = Math.max(0, threadIds.indexOf(state.selectedThreadId ?? ""));
  const nextIndex = clamp(currentIndex + delta, 0, threadIds.length - 1);
  const threadId = threadIds[nextIndex];
  return threadId && threadId !== state.selectedThreadId
    ? { ...state, selectedThreadId: threadId }
    : state;
}

function selectThread(
  state: SelectionState,
  projectId: string,
  threadId: ThreadId,
): SelectionState {
  if (!state.threadIdsByProjectId[projectId]?.includes(threadId)) return state;
  return {
    ...state,
    selectedProjectId: projectId,
    selectedThreadId: threadId,
  };
}

function projectContainingThread(
  projects: readonly ProjectView[],
  threadId: ThreadId,
): string | null {
  return (
    projects.find((project) =>
      project.threads.some((thread) => thread.id === threadId),
    )?.id ?? null
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

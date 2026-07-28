import { describe, expect, it } from "vitest";
import type { ProjectView, ThreadSummary } from "../../shared/domain";
import {
  createSelectionState,
  keyboardIntent,
  reduceKeyboardSelection,
  selectionReducer,
} from "./selectionReducer";

function summary(id: string, projectId: string): ThreadSummary {
  return {
    id,
    title: id,
    projectId,
    updatedAt: 0,
    authority: "adapter-live",
    activity: "quiet",
    attention: "none",
    reason: "No active work is known",
    freshness: {
      state: "live",
      label: "Live adapter state",
      observedAt: 0,
      explanation: "Observed by this app-server adapter.",
    },
  };
}

function project(id: string, ...threadIds: string[]): ProjectView {
  return {
    id,
    name: id,
    path: `/work/${id}`,
    threads: threadIds.map((threadId) => summary(threadId, id)),
  };
}

describe("selectionReducer", () => {
  it("moves through threads and projects without wrapping past an edge", () => {
    let state = createSelectionState([
      project("alpha", "a1", "a2"),
      project("beta", "b1"),
    ]);
    expect(state).toMatchObject({
      selectedProjectId: "alpha",
      selectedThreadId: "a1",
    });

    state = selectionReducer(state, { type: "move-thread", delta: 1 });
    state = selectionReducer(state, { type: "move-thread", delta: 1 });
    expect(state.selectedThreadId).toBe("a2");

    state = selectionReducer(state, { type: "move-project", delta: 1 });
    expect(state).toMatchObject({
      selectedProjectId: "beta",
      selectedThreadId: "b1",
    });
  });

  it("preserves a selected stable thread ID when its project identity changes", () => {
    let state = createSelectionState([project("cwd", "thread")]);
    state = selectionReducer(state, {
      type: "replace-projects",
      projects: [project("git", "thread")],
    });
    expect(state).toMatchObject({
      selectedProjectId: "git",
      selectedThreadId: "thread",
    });
  });

  it("steps back through authored focus levels and gates voice focus", () => {
    let state = createSelectionState([project("alpha", "a1")]);
    state = selectionReducer(state, { type: "set-focus", focus: "voice" });
    expect(state.focus).toBe("overview");

    state = selectionReducer(state, {
      type: "replace-projects",
      projects: [project("alpha", "a1")],
      voiceAvailable: true,
    });
    state = selectionReducer(state, { type: "set-focus", focus: "voice" });
    state = selectionReducer(state, { type: "step-back" });
    expect(state.focus).toBe("project");
    state = selectionReducer(state, { type: "step-back" });
    expect(state.focus).toBe("overview");
  });
});

describe("keyboardIntent", () => {
  it("maps the documented keyboard selection controls", () => {
    expect(keyboardIntent({ key: "j" })).toEqual({
      type: "selection",
      action: { type: "move-thread", delta: 1 },
    });
    expect(keyboardIntent({ key: "ArrowLeft" })).toEqual({
      type: "selection",
      action: { type: "move-project", delta: -1 },
    });
    expect(keyboardIntent({ key: "K", metaKey: true })).toEqual({
      type: "open-commands",
    });
    expect(keyboardIntent({ key: "/" })).toEqual({ type: "open-commands" });
  });

  it("disables single-key shortcuts while a text field is focused", () => {
    expect(keyboardIntent({ key: "j", isTextInput: true })).toBeNull();
    expect(keyboardIntent({ key: "ArrowDown", isTextInput: true })).toBeNull();
    expect(keyboardIntent({ key: "k", metaKey: true, isTextInput: true })).toEqual({
      type: "open-commands",
    });
  });

  it("applies selection intents and leaves command intents to the shell", () => {
    const initial = createSelectionState([project("alpha", "a1", "a2")]);
    expect(
      reduceKeyboardSelection(initial, keyboardIntent({ key: "ArrowDown" }))
        .selectedThreadId,
    ).toBe("a2");
    expect(
      reduceKeyboardSelection(initial, keyboardIntent({ key: "r" })),
    ).toBe(initial);
  });
});

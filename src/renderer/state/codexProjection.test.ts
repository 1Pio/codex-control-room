import { describe, expect, it } from "vitest";
import type {
  CodexPendingUserRequest,
  CodexThread,
  CodexThreadListResponse,
} from "../../shared/protocol";
import {
  CodexProjection,
  normalizeGitOrigin,
  projectCodexSnapshot,
  projectThreadTranscript,
} from "./codexProjection";

const NOW = 1_800_000_000_000;

function thread(
  id: string,
  overrides: Partial<CodexThread> = {},
): CodexThread {
  return {
    id,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_100,
    cwd: `/work/${id}`,
    status: { type: "idle" },
    name: id,
    preview: "",
    gitInfo: null,
    turns: [],
    ...overrides,
  };
}

function list(...threads: CodexThread[]): CodexThreadListResponse {
  return { data: threads, nextCursor: null };
}

describe("CodexProjection project identity", () => {
  it("groups clone and worktree paths by normalized git identity, never title", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("one", {
          name: "Unrelated first title",
          cwd: "/work/clone",
          gitInfo: {
            sha: null,
            branch: "main",
            originUrl: "git@github.com:Acme/control-room.git",
          },
        }),
        thread("two", {
          name: "A completely different task",
          cwd: "/work/worktree",
          gitInfo: {
            sha: null,
            branch: "feature",
            originUrl: "https://github.com/Acme/control-room.git",
          },
        }),
      ),
      now: NOW,
      observedAt: NOW,
    });

    expect(view.projects).toHaveLength(1);
    expect(view.projects[0]).toMatchObject({
      id: "project:git:github.com/Acme/control-room",
      name: "control-room",
      path: null,
    });
    expect(view.projects[0]?.threads.map(({ id }) => id)).toEqual(["one", "two"]);
  });

  it("keeps similar titles in different cwd-only projects", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("one", { name: "Fix the tests", cwd: "/work/alpha" }),
        thread("two", { name: "Fix the tests", cwd: "/work/beta" }),
      ),
      now: NOW,
    });

    expect(view.projects.map(({ id }) => id).sort()).toEqual([
      "project:cwd:/work/alpha",
      "project:cwd:/work/beta",
    ]);
  });

  it("uses known cwd git metadata for older rows and leaves ambiguity ungrouped", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("known", {
          cwd: "/work/repo",
          gitInfo: { sha: null, branch: null, originUrl: "https://example.com/a.git" },
        }),
        thread("older", { cwd: "/work/repo" }),
        thread("other-origin", {
          cwd: "/work/conflict",
          gitInfo: { sha: null, branch: null, originUrl: "https://example.com/a.git" },
        }),
        thread("conflict", {
          cwd: "/work/conflict",
          gitInfo: { sha: null, branch: null, originUrl: "https://example.com/b.git" },
        }),
        thread("ambiguous", { cwd: "/work/conflict" }),
      ),
      now: NOW,
    });

    const projectA = view.projects.find(
      ({ id }) => id === "project:git:example.com/a",
    );
    expect(projectA?.threads.map(({ id }) => id).sort()).toEqual([
      "known",
      "older",
      "other-origin",
    ]);
    expect(
      view.projects.find(({ id }) => id === "project:ungrouped")?.threads[0]?.id,
    ).toBe("ambiguous");
  });

  it("normalizes common remote forms without accepting arbitrary title-like text", () => {
    expect(normalizeGitOrigin("ssh://git@github.com/acme/repo.git")).toBe(
      "github.com/acme/repo",
    );
    expect(normalizeGitOrigin("git@github.com:acme/repo.git")).toBe(
      "github.com/acme/repo",
    );
    expect(normalizeGitOrigin("not a remote")).toBeNull();
  });
});

describe("CodexProjection truth labels", () => {
  it("overlays thread/read detail onto the listed row", () => {
    const listed = thread("read-me", {
      status: { type: "notLoaded" },
      turns: [],
    });
    const read = thread("read-me", {
      status: { type: "idle" },
      turns: [
        {
          id: "completed-turn",
          status: "completed",
          completedAt: 1_700_000_050,
        },
      ],
    });
    const view = projectCodexSnapshot({
      threadList: list(listed),
      threadReads: { "read-me": { thread: read } },
      now: NOW,
      observedAt: NOW,
    });

    expect(view.projects[0]?.threads[0]).toMatchObject({
      authority: "adapter-live",
      activity: "quiet",
      attention: "none",
      freshness: { state: "live" },
    });
  });

  it("labels persisted notLoaded state unavailable, never quiet or working", () => {
    const persisted = thread("persisted", {
      status: { type: "notLoaded" },
      turns: [
        {
          id: "turn",
          status: "completed",
          completedAt: 1_700_000_050,
        },
      ],
    });
    const view = projectCodexSnapshot({
      threadList: list(persisted),
      now: NOW,
      observedAt: NOW,
    });
    const summary = view.projects[0]?.threads[0];

    expect(summary).toMatchObject({
      authority: "persisted",
      activity: "unavailable",
      attention: "none",
      freshness: { state: "unavailable" },
    });
    expect(summary?.reason).toContain("cannot be observed");
  });

  it("separates active work from explicit user attention", () => {
    const approval: CodexPendingUserRequest = {
      method: "item/commandExecution/requestApproval",
      id: 42,
      params: {
        threadId: "active",
        turnId: "turn",
        itemId: "item",
        reason: "Network access is required",
      },
    };
    const view = projectCodexSnapshot({
      threadList: list(
        thread("active", {
          status: { type: "active", activeFlags: ["waitingOnApproval"] },
        }),
      ),
      pendingRequests: [approval],
      now: NOW,
      observedAt: NOW,
    });

    expect(view.projects[0]?.threads[0]).toMatchObject({
      authority: "adapter-live",
      activity: "quiet",
      attention: "needs-you",
      reason: "Network access is required",
      freshness: { state: "live" },
    });
  });

  it("does not claim stale active state is still working", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("active", {
          status: { type: "active", activeFlags: [] },
        }),
      ),
      now: NOW,
      observedAt: NOW - 31_000,
      staleAfterMs: 30_000,
    });

    expect(view.projects[0]?.threads[0]).toMatchObject({
      activity: "unavailable",
      attention: "none",
      freshness: { state: "stale" },
    });
  });

  it("labels an owned adapter failure failed without overriding notLoaded truth", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("loaded"),
        thread("persisted", { status: { type: "notLoaded" } }),
      ),
      adapterState: "error",
      adapterError: "Adapter process exited",
      now: NOW,
      observedAt: NOW,
    });
    const summaries = view.projects.flatMap(({ threads }) => threads);

    expect(summaries.find(({ id }) => id === "loaded")).toMatchObject({
      activity: "failed",
      reason: "Adapter process exited",
      freshness: { state: "unavailable" },
    });
    expect(summaries.find(({ id }) => id === "persisted")?.activity).toBe(
      "unavailable",
    );
  });

  it("uses the latest loaded turn failure reason", () => {
    const view = projectCodexSnapshot({
      threadList: list(
        thread("failed", {
          turns: [
            {
              id: "turn",
              status: "failed",
              completedAt: 1_700_000_050,
              error: { message: "Model request failed" },
            },
          ],
        }),
      ),
      now: NOW,
      observedAt: NOW,
    });

    expect(view.projects[0]?.threads[0]).toMatchObject({
      activity: "failed",
      reason: "Model request failed",
    });
  });
});

describe("CodexProjection stable order", () => {
  it("updates truth immediately but reorders only on refresh", () => {
    const projection = new CodexProjection();
    const initial = projection.project({
      threadList: list(
        thread("a", { cwd: "/work/repo", updatedAt: 20 }),
        thread("b", { cwd: "/work/repo", updatedAt: 10 }),
      ),
      now: NOW,
      observedAt: NOW,
    });
    const changedList = list(
      thread("a", { cwd: "/work/repo", updatedAt: 20 }),
      thread("b", {
        cwd: "/work/repo",
        updatedAt: 30,
        status: { type: "active", activeFlags: ["waitingOnUserInput"] },
      }),
    );
    const stable = projection.project({
      threadList: changedList,
      now: NOW,
      observedAt: NOW,
    });
    const refreshed = projection.project(
      { threadList: changedList, now: NOW, observedAt: NOW },
      "refresh",
    );

    expect(initial.projects[0]?.threads.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(stable.projects[0]?.threads.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(stable.projects[0]?.threads[1]?.attention).toBe("needs-you");
    expect(refreshed.projects[0]?.threads.map(({ id }) => id)).toEqual(["b", "a"]);
  });
});

describe("projectThreadTranscript", () => {
  it("projects only user and assistant text without persisting it", () => {
    const messages = projectThreadTranscript({
      turns: [
        {
          id: "turn",
          status: "completed",
          startedAt: 100,
          completedAt: 101,
          items: [
            {
              type: "userMessage",
              id: "user",
              content: [
                { type: "text", text: "Hello" },
                { type: "localImage", path: "/tmp/image.png" },
              ],
            },
            { type: "agentMessage", id: "agent", text: "Hi" },
            { type: "commandExecution", id: "command" },
          ],
        },
      ],
    });

    expect(messages).toEqual([
      { id: "user", role: "user", text: "Hello", createdAt: 100_000 },
      {
        id: "agent",
        role: "assistant",
        text: "Hi",
        createdAt: 101_000,
        isStreaming: false,
      },
    ]);
  });
});

import { describe, expect, it } from "vitest";

import type { CodexThreadListResponse } from "../../shared/protocol";
import {
  createLiveRoomState,
  liveRoomReducer,
  selectAttentionSessions,
  selectLiveRoomProjects,
  selectPendingActions,
  selectSession,
  selectSessionTranscript,
  selectSessionTimeline,
  selectSessionTurns,
} from "./sessionGraph";

const NOW = 1_800_000_000_000;

function persistedThread(id: string): CodexThreadListResponse["data"][number] {
  return {
    id,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_100,
    cwd: `/work/${id}`,
    status: { type: "notLoaded" },
    name: `Session ${id}`,
    preview: "",
    gitInfo: null,
    turns: [],
  };
}

describe("Live Room thread projection", () => {
  it("keeps persisted identity and provenance without inventing live capabilities", () => {
    const threadList: CodexThreadListResponse = {
      data: [
        {
          id: "thread-a",
          createdAt: 1_700_000_000,
          updatedAt: 1_700_000_100,
          cwd: "/work/control-room",
          status: { type: "notLoaded" },
          name: "Build the Live Room",
          preview: "",
          gitInfo: {
            sha: null,
            branch: "main",
            originUrl: "git@github.com:Acme/control-room.git",
          },
          turns: [],
        },
      ],
      nextCursor: null,
    };

    const source = {
      kind: "codex-thread-list" as const,
      sourceId: "app-server:desktop-bundle",
      observationId: "thread-list:1",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const state = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-list",
      source,
      data: threadList,
    });

    expect(selectLiveRoomProjects(state)).toMatchObject([
      {
        id: "project:git:github.com/Acme/control-room",
        name: "control-room",
        sessionIds: ["codex:thread-a"],
      },
    ]);
    expect(selectSession(state, "codex:thread-a")).toMatchObject({
      id: "codex:thread-a",
      providerSessionId: "thread-a",
      title: "Build the Live Room",
      lifecycle: {
        kind: "unknown",
        reason: "Persisted thread state does not prove a live lifecycle.",
      },
      attention: { kind: "none" },
      freshness: {
        kind: "fresh",
        observedAt: NOW,
        sourceIds: ["app-server:desktop-bundle"],
      },
      capabilities: {
        observe: { available: true },
        open: { available: true },
        resume: { available: false },
        followup: { available: false },
        steer: { available: false },
        answer: { available: false },
      },
    });
    expect(selectSession(state, "codex:thread-a")?.titleProvenance).toEqual(source);
  });

  it("groups by repository identity, infers only unambiguous cwd origins, and never groups by title", () => {
    const source = {
      kind: "codex-thread-list" as const,
      sourceId: "app-server:desktop-bundle",
      observationId: "thread-list:project-identity",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const withIdentity = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-list",
      source,
      data: {
        data: [
          {
            ...persistedThread("clone"),
            name: "Unrelated first title",
            cwd: "/work/clone",
            gitInfo: { sha: null, branch: "main", originUrl: "git@github.com:Acme/control-room.git" },
          },
          {
            ...persistedThread("worktree"),
            name: "A completely different task",
            cwd: "/work/worktree",
            gitInfo: { sha: null, branch: "feature", originUrl: "https://github.com/Acme/control-room.git" },
          },
          {
            ...persistedThread("known"),
            cwd: "/work/known",
            gitInfo: { sha: null, branch: null, originUrl: "https://example.com/a.git" },
          },
          { ...persistedThread("older"), cwd: "/work/known" },
          {
            ...persistedThread("conflict-a"),
            cwd: "/work/conflict",
            gitInfo: { sha: null, branch: null, originUrl: "https://example.com/a.git" },
          },
          {
            ...persistedThread("conflict-b"),
            cwd: "/work/conflict",
            gitInfo: { sha: null, branch: null, originUrl: "https://example.com/b.git" },
          },
          { ...persistedThread("ambiguous"), cwd: "/work/conflict" },
          { ...persistedThread("same-title-a"), name: "Fix the tests", cwd: "/work/alpha" },
          { ...persistedThread("same-title-b"), name: "Fix the tests", cwd: "/work/beta" },
        ],
        nextCursor: null,
      },
    });
    const projects = selectLiveRoomProjects(withIdentity);

    expect(projects.find(({ id }) => id === "project:git:github.com/Acme/control-room")?.sessionIds)
      .toEqual(["codex:clone", "codex:worktree"]);
    expect([...(projects.find(({ id }) => id === "project:git:example.com/a")?.sessionIds ?? [])].sort())
      .toEqual(["codex:conflict-a", "codex:known", "codex:older"]);
    expect(projects.find(({ id }) => id === "project:ungrouped")?.sessionIds)
      .toContain("codex:ambiguous");
    expect(projects.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "project:cwd:/work/alpha",
      "project:cwd:/work/beta",
    ]));
  });

  it("keeps turn, transcript, and tool events with their exact read provenance", () => {
    const source = {
      kind: "codex-thread-read" as const,
      sourceId: "app-server:reader",
      observationId: "thread-read:thread-a:7",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const state = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-read",
      source,
      data: {
        thread: {
          id: "thread-a",
          createdAt: 100,
          updatedAt: 130,
          cwd: "/work/control-room",
          status: { type: "idle" },
          name: "Build the Live Room",
          preview: "",
          gitInfo: null,
          turns: [
            {
              id: "turn-1",
              status: "completed",
              startedAt: 120,
              completedAt: 125,
              items: [
                {
                  type: "userMessage",
                  id: "message-user",
                  content: [{ type: "text", text: "Show the session graph." }],
                },
                {
                  type: "commandExecution",
                  id: "tool-command",
                  command: "pnpm test",
                  status: "completed",
                },
                {
                  type: "agentMessage",
                  id: "message-agent",
                  text: "The graph is ready.",
                },
              ],
            },
          ],
        },
      },
    });

    expect(selectSessionTurns(state, "codex:thread-a")).toMatchObject([
      {
        id: "codex:thread-a:turn:turn-1",
        startedAt: 120_000,
        completedAt: 125_000,
        provenance: source,
      },
    ]);
    expect(selectSessionTranscript(state, "codex:thread-a")).toMatchObject([
      {
        sourceEventId: "message-user",
        role: "user",
        text: "Show the session graph.",
        occurredAt: 120_000,
        provenance: source,
      },
      {
        sourceEventId: "message-agent",
        role: "assistant",
        text: "The graph is ready.",
        occurredAt: 125_000,
        provenance: source,
      },
    ]);
    expect(
      selectSessionTimeline(state, "codex:thread-a").find(
        (event) => event.sourceEventId === "tool-command",
      ),
    ).toMatchObject({
      kind: "tool",
      toolKind: "commandExecution",
      label: "pnpm test",
      status: "completed",
      provenance: source,
    });
  });

  it("makes omitted list identities stale while included identities remain current", () => {
    const source = {
      kind: "codex-thread-list" as const,
      sourceId: "app-server:list",
      observationId: "list:1",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const listedA = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-list",
      source,
      data: { data: [persistedThread("thread-a")], nextCursor: null },
    });
    const onlyB = liveRoomReducer(listedA, {
      type: "codex/thread-list",
      source: { ...source, observationId: "list:2", observedAt: NOW + 1_000 },
      data: { data: [persistedThread("thread-b")], nextCursor: null },
    });

    expect(selectSession(onlyB, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "unknown" },
      freshness: { kind: "stale", observedAt: NOW },
      capabilities: {
        observe: { available: false },
        open: { available: false },
      },
    });
    expect(selectSession(onlyB, "codex:thread-b")).toMatchObject({
      lifecycle: { kind: "unknown" },
      freshness: { kind: "fresh", observedAt: NOW + 1_000 },
    });

    const both = liveRoomReducer(onlyB, {
      type: "codex/thread-list",
      source: { ...source, observationId: "list:3", observedAt: NOW + 2_000 },
      data: {
        data: [persistedThread("thread-a"), persistedThread("thread-b")],
        nextCursor: null,
      },
    });
    expect(selectSession(both, "codex:thread-a")?.freshness).toMatchObject({
      kind: "fresh",
      observedAt: NOW + 2_000,
    });
  });

  it("does not let a partial list snapshot erase newer read and owned-turn facts", () => {
    const listSource = {
      kind: "codex-thread-list" as const,
      sourceId: "app-server:list",
      observationId: "list:1",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const listed = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-list",
      source: listSource,
      data: { data: [persistedThread("thread-a")], nextCursor: null },
    });
    const readSource = {
      kind: "codex-thread-read" as const,
      sourceId: "app-server:reader",
      observationId: "read:thread-a",
      observedAt: NOW + 100,
      staleAfterMs: 30_000,
    };
    const read = liveRoomReducer(listed, {
      type: "codex/thread-read",
      source: readSource,
      data: {
        thread: {
          ...persistedThread("thread-a"),
          status: { type: "active", activeFlags: [] },
          turns: [
            {
              id: "turn-live",
              status: "inProgress",
              startedAt: 1_700_000_100,
              completedAt: null,
              items: [],
            },
          ],
        },
      },
    });
    const owned = liveRoomReducer(read, {
      type: "codex/owned-turn",
      source: {
        kind: "owned-app-server",
        sourceId: "app-server:writer",
        observationId: "owned:thread-a:turn-live",
        observedAt: NOW + 200,
        staleAfterMs: 30_000,
      },
      providerSessionId: "thread-a",
      turnId: "turn-live",
      connectionGeneration: "connection:1",
      controlHandle: "control:thread-a:turn-live",
    });
    const omittedFromList = liveRoomReducer(owned, {
      type: "codex/thread-list",
      source: { ...listSource, observationId: "list:2", observedAt: NOW + 300 },
      data: { data: [persistedThread("thread-b")], nextCursor: null },
    });

    expect(selectSession(omittedFromList, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "working", provenance: readSource },
      freshness: { kind: "fresh", observedAt: NOW + 100 },
      ownedTurnControl: {
        turnId: "turn-live",
        controlHandle: "control:thread-a:turn-live",
      },
      capabilities: {
        steer: { available: true, handle: "control:thread-a:turn-live" },
      },
    });
  });
});

describe("Live Room hook reduction", () => {
  it("is idempotent and revokes stale hook-backed actions without erasing evidence", () => {
    const listSource = {
      kind: "codex-thread-list" as const,
      sourceId: "app-server:desktop-bundle",
      observationId: "thread-list:1",
      observedAt: NOW,
      staleAfterMs: 60_000,
    };
    const initial = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/thread-list",
      source: listSource,
      data: {
        data: [
          {
            id: "thread-a",
            createdAt: 1_700_000_000,
            updatedAt: 1_700_000_100,
            cwd: "/work/control-room",
            status: { type: "notLoaded" },
            name: "Build the Live Room",
            preview: "",
            gitInfo: null,
            turns: [],
          },
        ],
        nextCursor: null,
      },
    });
    const hookAction = {
      type: "codex/hook-snapshot" as const,
      source: {
        kind: "codex-hook" as const,
        sourceId: "codex-hook:local",
        observationId: "hook:42",
        observedAt: NOW + 1_000,
        staleAfterMs: 2_000,
      },
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: {
            kind: "working" as const,
            activity: "editing" as const,
            label: "Editing sessionGraph.ts",
            turnId: "turn-live",
          },
          resumableProviderId: "resume:thread-a",
          events: [
            {
              id: "event:edit",
              kind: "tool" as const,
              turnId: "turn-live",
              occurredAt: NOW + 900,
              toolKind: "fileChange",
              label: "src/renderer/state/sessionGraph.ts",
              status: "completed" as const,
            },
          ],
          subagents: [
            {
              providerSessionId: "subagent-b",
              title: "Review session graph",
              lifecycle: { kind: "working" as const, activity: "reading" as const },
            },
          ],
          pendingActions: [
            {
              id: "approval:1",
              kind: "approval" as const,
              turnId: "turn-live",
              itemId: "item:1",
              title: "Approve command",
              detail: "pnpm test",
              responseHandle: "response:approval:1",
            },
          ],
        },
      ],
    };

    const live = liveRoomReducer(initial, hookAction);
    const replayed = liveRoomReducer(live, hookAction);
    expect(replayed).toBe(live);
    expect(selectSession(live, "codex:thread-a")).toMatchObject({
      lifecycle: {
        kind: "working",
        activity: "editing",
        turnId: "turn-live",
      },
      attention: {
        kind: "pending-action",
        actionIds: ["approval:1"],
      },
      subagentIds: ["codex:subagent-b"],
      capabilities: {
        open: { available: true, handle: "thread-a" },
        resume: { available: false },
        followup: { available: false },
        steer: { available: false },
        answer: { available: true, handle: "response:approval:1" },
      },
    });
    expect(selectSession(live, "codex:subagent-b")).toMatchObject({
      parentSessionId: "codex:thread-a",
      projectId: "project:cwd:/work/control-room",
    });
    expect(
      selectSessionTimeline(live, "codex:thread-a").map((event) => event.kind).sort(),
    ).toEqual(["status", "subagent", "tool"]);

    const afterListRefresh = liveRoomReducer(live, {
      type: "codex/thread-list",
      source: {
        ...listSource,
        observationId: "thread-list:2",
        observedAt: NOW + 1_500,
      },
      data: {
        data: [
          {
            id: "thread-a",
            createdAt: 1_700_000_000,
            updatedAt: 1_700_000_200,
            cwd: "/work/control-room",
            status: { type: "notLoaded" },
            name: "Build the Live Room",
            preview: "",
            gitInfo: null,
            turns: [],
          },
        ],
        nextCursor: null,
      },
    });
    expect(selectSession(afterListRefresh, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "working", provenance: hookAction.source },
      attention: { kind: "pending-action" },
      capabilities: {
        answer: { available: true, handle: "response:approval:1" },
      },
    });

    const stale = liveRoomReducer(afterListRefresh, {
      type: "clock/tick",
      now: NOW + 3_500,
    });
    expect(selectSession(stale, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "working" },
      freshness: { kind: "stale", observedAt: NOW + 1_000 },
      capabilities: {
        observe: { available: true },
        open: { available: true },
        resume: { available: false },
        followup: { available: false },
        steer: { available: false },
        answer: { available: false },
      },
    });
  });

  it("grants steer only to a fresh, exact app-owned turn control", () => {
    const hookSource = {
      kind: "codex-hook" as const,
      sourceId: "codex-hook:local",
      observationId: "hook:working",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const hooked = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/hook-snapshot",
      source: hookSource,
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: {
            kind: "working",
            activity: "running",
            turnId: "turn-live",
          },
        },
      ],
    });
    const ownershipAction = {
      type: "codex/owned-turn" as const,
      source: {
        kind: "owned-app-server" as const,
        sourceId: "app-server-writer:7",
        observationId: "owned:turn-live",
        observedAt: NOW + 100,
        staleAfterMs: 1_000,
      },
      providerSessionId: "thread-a",
      turnId: "turn-live",
      connectionGeneration: "connection:7",
      controlHandle: "control:thread-a:turn-live:7",
    };

    const owned = liveRoomReducer(hooked, ownershipAction);
    expect(liveRoomReducer(owned, ownershipAction)).toBe(owned);
    expect(selectSession(owned, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "working", turnId: "turn-live" },
      ownedTurnControl: {
        providerSessionId: "thread-a",
        turnId: "turn-live",
        connectionGeneration: "connection:7",
        controlHandle: "control:thread-a:turn-live:7",
      },
      capabilities: {
        steer: {
          available: true,
          handle: "control:thread-a:turn-live:7",
        },
      },
    });

    const stopped = liveRoomReducer(owned, {
      type: "codex/hook-snapshot",
      source: {
        kind: "codex-hook",
        sourceId: "codex-hook:local",
        observationId: "hook:stopped",
        observedAt: NOW + 200,
        staleAfterMs: 30_000,
      },
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: { kind: "idle" },
        },
      ],
    });
    expect(selectSession(stopped, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "idle" },
      ownedTurnControl: null,
      capabilities: { steer: { available: false } },
    });

    const staleOwnership = liveRoomReducer(owned, {
      type: "clock/tick",
      now: NOW + 1_200,
    });
    expect(selectSession(staleOwnership, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "working" },
      freshness: { kind: "fresh" },
      capabilities: { steer: { available: false } },
    });
  });

  it("clears resolved hook actions and exposes only confirmed idle resume eligibility", () => {
    const waiting = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/hook-snapshot",
      source: {
        kind: "codex-hook",
        sourceId: "codex-hook:local",
        observationId: "hook:waiting",
        observedAt: NOW,
        staleAfterMs: 30_000,
      },
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: { kind: "waiting", reason: "Approval required" },
          resumableProviderId: "resume:thread-a",
          pendingActions: [
            {
              id: "approval:1",
              kind: "approval",
              title: "Approve command",
              responseHandle: "response:approval:1",
            },
          ],
        },
      ],
    });
    expect(selectPendingActions(waiting).map(({ id }) => id)).toEqual(["approval:1"]);

    const idle = liveRoomReducer(waiting, {
      type: "codex/hook-snapshot",
      source: {
        kind: "codex-hook",
        sourceId: "codex-hook:local",
        observationId: "hook:idle",
        observedAt: NOW + 1_000,
        staleAfterMs: 30_000,
      },
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: { kind: "idle" },
          resumableProviderId: "resume:thread-a",
          pendingActions: [],
        },
      ],
    });

    expect(selectPendingActions(idle)).toEqual([]);
    expect(selectSession(idle, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "idle" },
      attention: { kind: "none" },
      capabilities: {
        resume: {
          available: true,
          handle: "resume:thread-a",
          reason: expect.stringContaining("explicit confirmation"),
        },
        followup: {
          available: true,
          handle: "resume:thread-a",
          reason: expect.stringContaining("explicit confirmation"),
        },
        steer: { available: false },
        answer: { available: false },
      },
    });

    const delayedOlderSnapshot = liveRoomReducer(idle, {
      type: "codex/hook-snapshot",
      source: {
        kind: "codex-hook",
        sourceId: "codex-hook:local",
        observationId: "hook:delayed-older",
        observedAt: NOW - 1_000,
        staleAfterMs: 30_000,
      },
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: { kind: "working", activity: "running" },
          pendingActions: [
            {
              id: "approval:old",
              kind: "approval",
              title: "Old approval",
              responseHandle: "response:old",
            },
          ],
        },
      ],
    });
    expect(selectSession(delayedOlderSnapshot, "codex:thread-a")).toMatchObject({
      lifecycle: { kind: "idle" },
      attention: { kind: "none" },
    });
    expect(selectPendingActions(delayedOlderSnapshot)).toEqual([]);
  });

  it("reconciles omitted hook sessions without deleting historical events", () => {
    const source = {
      kind: "codex-hook" as const,
      sourceId: "codex-hook:complete",
      observationId: "hook:1",
      observedAt: NOW,
      staleAfterMs: 30_000,
    };
    const withA = liveRoomReducer(createLiveRoomState(NOW), {
      type: "codex/hook-snapshot",
      source,
      sessions: [
        {
          providerSessionId: "thread-a",
          lifecycle: { kind: "working", activity: "running", turnId: "turn-a" },
          events: [
            {
              id: "tool:a",
              kind: "tool",
              toolKind: "commandExecution",
              label: "pnpm test",
              status: "started",
            },
          ],
          pendingActions: [
            {
              id: "approval:a",
              kind: "approval",
              title: "Approve A",
              responseHandle: "response:a",
            },
          ],
        },
      ],
    });
    const previousTimeline = selectSessionTimeline(withA, "codex:thread-a");
    const onlyB = liveRoomReducer(withA, {
      type: "codex/hook-snapshot",
      source: { ...source, observationId: "hook:2", observedAt: NOW + 1_000 },
      sessions: [
        {
          providerSessionId: "thread-b",
          lifecycle: { kind: "idle" },
        },
      ],
    });

    expect(selectSession(onlyB, "codex:thread-a")).toMatchObject({
      lifecycle: {
        kind: "unknown",
        reason: expect.stringContaining("not present"),
      },
      attention: { kind: "none" },
      freshness: { kind: "stale", observedAt: NOW },
      pendingActionIds: [],
      capabilities: {
        answer: { available: false },
        followup: { available: false },
        steer: { available: false },
      },
    });
    expect(selectAttentionSessions(onlyB).map((session) => session.id)).not.toContain(
      "codex:thread-a",
    );
    expect(selectPendingActions(onlyB, "codex:thread-a")).toEqual([]);
    expect(selectSessionTimeline(onlyB, "codex:thread-a")).toEqual(previousTimeline);
    expect(selectSession(onlyB, "codex:thread-b")?.freshness).toMatchObject({
      kind: "fresh",
      observedAt: NOW + 1_000,
    });
  });
});

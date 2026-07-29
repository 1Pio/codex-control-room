import { describe, expect, it } from "vitest";

import type {
  CodexDoctorReport,
  HookSessionView,
  OwnedPendingRequestView,
  OwnedTurnView,
} from "../shared";
import type { LiveRoomProjectView, LiveRoomSessionView } from "./state";
import {
  boundProjectBays,
  doctorChecks,
  newestHookSessions,
  newestOwnedRequestList,
  newestOwnedTurn,
} from "./viewProjection";

describe("Live Room working-set selection", () => {
  it("ranks project state before recency without summing unrelated timestamps", () => {
    const noisyQuiet = project("quiet", Array.from({ length: 40 }, (_, index) =>
      session(`quiet-${index}`, "quiet", 9_000 + index)));
    const oneAttention = project("attention", [session("needs-you", "needs-you", 100)]);
    const oneFailure = project("failure", [session("failed", "failed", 10_000)]);

    expect(boundProjectBays([noisyQuiet, oneFailure, oneAttention], null, null).map((item) => item.id))
      .toEqual(["attention", "failure", "quiet"]);
  });

  it("bounds projects and sessions while retaining the explicit selection", () => {
    const projects = Array.from({ length: 12 }, (_, projectIndex) => project(
      `project-${projectIndex}`,
      Array.from({ length: 10 }, (_, sessionIndex) => session(
        `session-${projectIndex}-${sessionIndex}`,
        "quiet",
        10_000 - projectIndex * 100 - sessionIndex,
      )),
    ));
    const bounded = boundProjectBays(projects, "project-11", "session-11-9");

    expect(bounded).toHaveLength(10);
    expect(bounded[0].id).toBe("project-11");
    expect(bounded[0].sessions).toHaveLength(8);
    expect(bounded[0].sessions[0].id).toBe("session-11-9");
  });
});

describe("hook evidence ordering", () => {
  it("keeps the newest per-session evidence regardless of refresh or push source", () => {
    const older = hook("root", 100);
    const newer = hook("root", 200);
    const other = hook("other", 150);

    expect(newestHookSessions([older, other], 100, [newer], 200)).toEqual([newer]);
    expect(newestHookSessions([newer], 200, [older], 100)).toEqual([newer]);
  });

  it("treats a newer empty hook envelope as authoritative omission", () => {
    expect(newestHookSessions([hook("root", 100)], 100, [], 200)).toEqual([]);
  });

  it("treats a newer empty owned-request list as resolved authority", () => {
    const pending = [{ requestId: "request-1" } as OwnedPendingRequestView];
    expect(newestOwnedRequestList(pending, 100, [], 200)).toEqual([]);
    expect(newestOwnedRequestList([], 100, pending, 200)).toEqual(pending);
  });

  it("uses the pushed owned-turn envelope only when it is strictly newer", () => {
    const refreshed: OwnedTurnView = {
      state: "active",
      threadId: "root",
      turnId: "turn-a",
      startedAt: 1,
    };
    const pushed: OwnedTurnView = {
      state: "active",
      threadId: "root",
      turnId: "turn-b",
      startedAt: 2,
    };

    expect(newestOwnedTurn(refreshed, 100, pushed, 200)).toBe(pushed);
    expect(newestOwnedTurn(refreshed, 200, pushed, 200)).toBe(refreshed);
  });
});

describe("Settings Doctor truth", () => {
  it("does not offer tagged repair for an incompatible preserved field or claim incomplete trust", () => {
    const checks = doctorChecks(doctor({
      localConfig: { error: "Codex rejected an unsupported preserved field." },
      runtime: { trustedEvents: ["SessionStart"] },
    }));
    expect(checks.find((check) => check.id === "hooks")).toMatchObject({
      state: "attention",
      stateLabel: "Incompatible",
      actionLabel: undefined,
    });
    expect(checks.find((check) => check.id === "trust")).toMatchObject({
      state: "attention",
      stateLabel: "Needs review",
    });
  });

  it("does not call Codex trust Reviewed when any requested scope was omitted", () => {
    const trustedEvents = [
      "SessionStart", "SessionEnd", "UserPromptSubmit", "Stop", "PreToolUse",
      "PostToolUse", "PermissionRequest", "SubagentStart", "SubagentStop",
      "PreCompact", "Notification",
    ];
    const checks = doctorChecks(doctor({
      runtime: { allScopesTrusted: false, trustedEvents },
    }));

    expect(checks.find((check) => check.id === "trust")).toMatchObject({
      state: "attention",
      stateLabel: "Needs review",
    });
  });
});
function project(id: string, sessions: LiveRoomSessionView[]): LiveRoomProjectView {
  return { id, name: id, path: null, sessionIds: sessions.map((item) => item.id), provenance: [], sessions };
}

function session(
  id: string,
  state: "needs-you" | "failed" | "working" | "quiet",
  updatedAt: number,
): LiveRoomSessionView {
  const lifecycle = state === "failed"
    ? { kind: "failed" as const, reason: "failed", turnId: null, provenance: provenance(updatedAt) }
    : state === "working"
      ? { kind: "working" as const, activity: "other" as const, label: "working", turnId: null, provenance: provenance(updatedAt) }
      : { kind: "idle" as const, turnId: null, provenance: provenance(updatedAt) };
  return {
    id,
    provider: "codex",
    providerSessionId: id,
    parentSessionId: null,
    ownedTurnControl: null,
    projectId: "project",
    title: id,
    titleProvenance: provenance(updatedAt),
    cwd: null,
    updatedAt,
    lifecycle,
    attention: state === "needs-you"
      ? { kind: "signal", reason: "needs you", provenance: provenance(updatedAt) }
      : { kind: "none" },
    capabilities: {} as LiveRoomSessionView["capabilities"],
    turnIds: [],
    eventIds: [],
    subagentIds: [],
    pendingActionIds: [],
    provenance: [provenance(updatedAt)],
    freshness: { kind: "persisted", observedAt: updatedAt, sourceIds: [], reason: "fixture" },
  };
}

function provenance(observedAt: number) {
  return {
    kind: "codex-hook" as const,
    sourceId: "test",
    observationId: `test:${observedAt}`,
    observedAt,
    staleAfterMs: 1_000,
  };
}

function hook(sessionId: string, observedAt: number): HookSessionView {
  return {
    sessionId,
    lifecycle: "idle",
    attention: "none",
    activeTurnId: null,
    lastStoppedTurnId: null,
    lastEvent: "Stop",
    pendingActions: [],
    recentEvents: [],
    subagents: [],
    stopEvidence: null,
    shutdownEvidence: null,
    provenance: {
      source: "codex-hook-relay",
      trust: "unverified",
      observedAt,
      freshUntil: observedAt + 1_000,
      fresh: true,
      configRevision: "test",
      controlEligible: true,
    },
  };
}

function doctor(overrides: {
  localConfig?: Partial<CodexDoctorReport["localConfig"]>;
  runtime?: Partial<CodexDoctorReport["runtime"]>;
} = {}): CodexDoctorReport {
  return {
    observedAt: 1,
    overall: "partial",
    localConfig: {
      state: "installed",
      revision: "test",
      missingEvents: [],
      modifiedEvents: [],
      duplicateEvents: [],
      error: null,
      ...overrides.localConfig,
    },
    runtime: {
      state: "available",
      executablePath: "/codex",
      executableSource: "path",
      version: "test",
      processId: 1,
      sampledCwds: [],
      allScopesTrusted: true,
      trustedEvents: [],
      untrustedEvents: [],
      warnings: [],
      errors: [],
      ...overrides.runtime,
    },
    relay: { state: "listening", startedAt: 1, error: null },
    desktopProcess: { state: "observed", running: false, count: 0, observedAt: 1 },
    discovery: { observedAt: 1, loadedThreads: 0, ceiling: 5_000, nextCursor: null, truncated: false, sourceKinds: [] },
    trustGuidance: "Review hooks.",
    restartGuidance: "Restart.",
  };
}

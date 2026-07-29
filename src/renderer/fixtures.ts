import {
  DEFAULT_APP_PREFERENCES,
  clampSpatialPanelPlacement,
  type AppPreferences,
  type CodexDoctorReport,
  type CodexThread,
  type ControlRoomBridge,
  type ControlRoomSnapshot,
  type HookRelaySnapshot,
  type PreferencesPatch,
  type SessionCapabilityMatrix,
  type VoiceEvidenceSnapshot,
} from "../shared";

const nowSeconds = Math.floor(Date.now() / 1_000);
const supportedHookEvents = [
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PreCompact",
  "PostCompact",
  "UserPromptSubmit",
  "SubagentStop",
  "Stop",
  "SessionStart",
  "SubagentStart",
  "SessionEnd",
] as const;

const threads: CodexThread[] = [
  fixtureThread("11111111-1111-4111-8111-111111111111", "Polish the spatial control room", "/Users/demo/Developer/control-room", 120, "active", "waitingOnUserInput"),
  fixtureThread("22222222-2222-4222-8222-222222222222", "Validate remote display legibility", "/Users/demo/Developer/control-room", 640, "notLoaded"),
  fixtureThread("33333333-3333-4333-8333-333333333333", "Refine the day and night shaders", "/Users/demo/Developer/control-room", 1_900, "notLoaded"),
  fixtureThread("44444444-4444-4444-8444-444444444444", "Review voice evidence boundaries", "/Users/demo/Developer/codex-runtime", 310, "notLoaded"),
  fixtureThread("55555555-5555-4555-8555-555555555555", "Map persisted task freshness", "/Users/demo/Developer/codex-runtime", 3_800, "notLoaded"),
  fixtureThread("66666666-6666-4666-8666-666666666666", "Prepare a calm visual QA pass", "/Users/demo/Documents/Field Notes", 8_400, "notLoaded"),
  fixtureThread(
    "77777777-7777-4777-8777-777777777777",
    "Fork A: inspect spatial hierarchy",
    "/Users/demo/Developer/control-room",
    920,
    "notLoaded",
    undefined,
    { sessionId: "11111111-1111-4111-8111-111111111111", forkedFromId: "11111111-1111-4111-8111-111111111111", parentThreadId: "11111111-1111-4111-8111-111111111111" },
  ),
  fixtureThread(
    "88888888-8888-4888-8888-888888888888",
    "Fork B: audit task controls",
    "/Users/demo/Developer/control-room",
    960,
    "notLoaded",
    undefined,
    { sessionId: "11111111-1111-4111-8111-111111111111", forkedFromId: "11111111-1111-4111-8111-111111111111", parentThreadId: "11111111-1111-4111-8111-111111111111" },
  ),
];

threads.push(...Array.from({ length: 10 }, (_, index) => fixtureThread(
  `90000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  `Bounded fixture project ${index + 1}`,
  `/Users/demo/Developer/bounded-project-${index + 1}`,
  10_000 + index * 300,
  "notLoaded",
)));

const hookSnapshot: HookRelaySnapshot = {
  observedAt: Date.now(),
  relayState: "listening",
  ownedTurn: null,
  ownedRequests: [],
  sessions: [
    {
      sessionId: threads[0].id,
      lifecycle: "working",
      attention: "needs-you",
      activeTurnId: `${threads[0].id}-turn-1`,
      lastStoppedTurnId: null,
      lastEvent: "PermissionRequest",
      pendingActions: [{
        id: "fixture-permission",
        sessionId: threads[0].id,
        turnId: `${threads[0].id}-turn-1`,
        agentId: null,
        toolName: "apply_patch",
        cwd: "/Users/demo/Developer/control-room",
        inputSummary: "Update the focused renderer shell in the current project.",
        inputComplete: true,
        allowEligible: true,
        configRevision: "fixture-hook-revision",
        observedAt: Date.now() - 2_000,
        expiresAt: Date.now() + 120_000,
      }],
      recentEvents: [
        {
          id: "fixture-session-start",
          eventName: "SessionStart",
          turnId: `${threads[0].id}-turn-1`,
          agentId: null,
          agentType: null,
          toolName: null,
          label: "Session started",
          observedAt: Date.now() - 18_000,
          late: false,
          provenance: "codex-hook-relay",
        },
        {
          id: "fixture-pre-tool",
          eventName: "PreToolUse",
          turnId: `${threads[0].id}-turn-1`,
          agentId: null,
          agentType: null,
          toolName: "apply_patch",
          label: "Preparing a focused renderer edit",
          observedAt: Date.now() - 4_000,
          late: false,
          provenance: "codex-hook-relay",
        },
      ],
      subagents: [{
        agentId: "fixture-subagent-visual-review",
        agentType: "visual-review",
        turnId: `${threads[0].id}-turn-1`,
        lifecycle: "working",
        observedAt: Date.now() - 6_000,
      }],
      stopEvidence: null,
      shutdownEvidence: null,
      provenance: {
        source: "codex-hook-relay",
        trust: "unverified",
        observedAt: Date.now() - 2_000,
        freshUntil: Date.now() + 40_000,
        fresh: true,
        configRevision: "fixture-hook-revision",
        controlEligible: true,
      },
    },
    {
      sessionId: threads[1].id,
      lifecycle: "idle",
      attention: "none",
      activeTurnId: null,
      lastStoppedTurnId: `${threads[1].id}-turn-1`,
      lastEvent: "Stop",
      pendingActions: [],
      recentEvents: [],
      subagents: [],
      stopEvidence: {
        event: "Stop",
        turnId: `${threads[1].id}-turn-1`,
        agentId: null,
        observedAt: Date.now() - 5_000,
        expiresAt: Date.now() + 55_000,
        fresh: true,
      },
      shutdownEvidence: null,
      provenance: {
        source: "codex-hook-relay",
        trust: "unverified",
        observedAt: Date.now() - 5_000,
        freshUntil: Date.now() + 40_000,
        fresh: true,
        configRevision: "fixture-hook-revision",
        controlEligible: true,
      },
    },
  ],
};

const sessionCapabilities: Record<string, SessionCapabilityMatrix> = Object.fromEntries(
  threads.map((thread, index) => [thread.id, {
    observe: { enabled: true, reason: "Persisted Codex task and local evidence are viewable." },
    readTranscript: { enabled: true, reason: "Transcript reads use short-lived app-server access." },
    openInCodex: { enabled: true, reason: "Open the canonical task in Codex." },
    followUpHere: {
      enabled: index === 1,
      reason: index === 1
        ? "Fixture Doctor is ready, Desktop is closed, and fresh Stop evidence is present."
        : "Requires trusted fresh Stop evidence and ChatGPT Desktop closed.",
    },
    steerOwnedTurn: { enabled: false, reason: "Ambient Desktop turns remain view-only." },
    answerPermission: {
      enabled: index === 0,
      reason: index === 0 ? "A bounded local permission request awaits a decision." : "No permission request is pending.",
    },
  }]),
);

const snapshot: ControlRoomSnapshot = {
  threadList: { data: threads, nextCursor: null },
  observedAt: Date.now(),
  adapterState: "connected",
  error: null,
  runtime: {
    executableSource: "chatgpt-bundle",
    version: "fixture",
    processId: 7711,
    processState: "connected-idle-grace",
  },
  scope: {
    loadedThreads: threads.length,
    truncated: false,
    ceiling: 5_000,
    sourceKinds: ["cli", "vscode", "appServer"],
  },
  capabilities: {
    readThreads: true,
    sendToDesktopOwnedThread: false,
    sendReason: "Open this task in Codex to steer it safely.",
  },
  hookSessions: hookSnapshot.sessions,
  sessionCapabilities,
  ownedTurn: null,
  ownedRequests: [],
  desktopProcess: {
    state: "observed",
    running: false,
    count: 0,
    observedAt: Date.now(),
  },
};

const doctor: CodexDoctorReport = {
  observedAt: Date.now(),
  overall: "ready",
  localConfig: {
    state: "installed",
    revision: "fixture-hook-revision",
    missingEvents: [],
    modifiedEvents: [],
    duplicateEvents: [],
    error: null,
  },
  runtime: {
    state: "available",
    executablePath: "/Applications/ChatGPT.app/Contents/Resources/codex",
    executableSource: "chatgpt-bundle",
    version: "fixture",
    processId: 7711,
    sampledCwds: [...new Set(threads.map((thread) => thread.cwd))],
    allScopesTrusted: true,
    trustedEvents: supportedHookEvents,
    untrustedEvents: [],
    warnings: [],
    errors: [],
  },
  relay: { state: "listening", startedAt: Date.now() - 30_000, error: null },
  desktopProcess: { state: "observed", running: false, count: 0, observedAt: Date.now() },
  discovery: {
    observedAt: Date.now(),
    loadedThreads: threads.length,
    ceiling: 5_000,
    nextCursor: null,
    truncated: false,
    sourceKinds: ["cli", "vscode", "appServer"],
  },
  trustGuidance: "Review Control Room hook hashes with /hooks in Codex.",
  restartGuidance: "Restart Control Room, then begin a new Codex session.",
};

const voice: VoiceEvidenceSnapshot = {
  availability: "available",
  reason: null,
  source: {
    sourceId: "fixture-voice-rollout",
    threadId: threads[0].id,
    modifiedAtMs: Date.now() - 1_200,
    observedAtMs: Date.now(),
  },
  messages: [
    {
      id: "voice-user",
      role: "user",
      text: "Keep the active work visible, but let the whole room breathe.",
      timestampMs: Date.now() - 7_000,
    },
    {
      id: "voice-assistant",
      role: "assistant",
      text: "I am tightening the hierarchy and checking each surface at remote-display scale.",
      timestampMs: Date.now() - 2_000,
    },
  ],
};

let preferences: AppPreferences = structuredClone(DEFAULT_APP_PREFERENCES);
const FIXTURE_PREFERENCES_KEY = "codex-control-room:fixture-preferences";

export const fixtureBridge: ControlRoomBridge = {
  async refresh() {
    return { ...snapshot, observedAt: Date.now() };
  },
  async readThread(threadId) {
    const thread = threads.find((candidate) => candidate.id === threadId);
    return thread
      ? { ok: true, data: { thread } }
      : { ok: false, error: "Fixture task was not found." };
  },
  async getVoiceSnapshot() {
    return voice;
  },
  onVoiceSnapshot() {
    return () => undefined;
  },
  async getHookSnapshot() {
    return { ...hookSnapshot, observedAt: Date.now() };
  },
  onHookSnapshot() {
    return () => undefined;
  },
  async runDoctor() {
    return { ...doctor, observedAt: Date.now() };
  },
  async repairCodexHooks() {
    return { ok: true, changed: true, doctor: { ...doctor, observedAt: Date.now() } };
  },
  async uninstallCodexHooks() {
    return { ok: true, changed: true };
  },
  async decideHookPermission() {
    return { ok: true };
  },
  async startColdTurn(threadId) {
    return {
      ok: true,
      ownedTurn: { state: "active", threadId, turnId: `${threadId}-fixture-owned`, startedAt: Date.now() },
    };
  },
  async steerOwnedTurn(threadId, turnId) {
    return { ok: true, ownedTurn: { state: "active", threadId, turnId, startedAt: Date.now() } };
  },
  async answerOwnedRequest() {
    return { ok: true };
  },
  async getPreferences() {
    restoreFixturePreferences();
    return structuredClone(preferences);
  },
  async updatePreferences(patch: PreferencesPatch) {
    preferences = {
      ...preferences,
      rendering: patch.rendering ?? preferences.rendering,
      time: patch.time ?? preferences.time,
      voiceRolloutFollowerEnabled:
        patch.voiceRolloutFollowerEnabled ?? preferences.voiceRolloutFollowerEnabled,
      layout: {
        ...preferences.layout,
        selectedThreadId:
          patch.selectedThreadId === undefined
            ? preferences.layout.selectedThreadId
            : patch.selectedThreadId,
        panelPlacements: patch.panelPlacement
          ? {
              ...preferences.layout.panelPlacements,
              [patch.panelPlacement.focus]: clampSpatialPanelPlacement(
                patch.panelPlacement.placement,
              ),
            }
          : preferences.layout.panelPlacements,
      },
    };
    persistFixturePreferences();
    return structuredClone(preferences);
  },
  async openThreadInCodex() {
    return { ok: true };
  },
};

function restoreFixturePreferences(): void {
  try {
    const raw = globalThis.localStorage?.getItem(FIXTURE_PREFERENCES_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<AppPreferences>;
    const layout = saved.layout;
    if (saved.version !== 2 || !layout?.panelPlacements) return;
    preferences = {
      ...preferences,
      layout: {
        ...preferences.layout,
        selectedThreadId:
          typeof layout.selectedThreadId === "string" || layout.selectedThreadId === null
            ? layout.selectedThreadId
            : preferences.layout.selectedThreadId,
        panelPlacements: {
          overview: clampSpatialPanelPlacement(layout.panelPlacements.overview),
          project: clampSpatialPanelPlacement(layout.panelPlacements.project),
          voice: clampSpatialPanelPlacement(layout.panelPlacements.voice),
        },
      },
    };
  } catch {
    // Fixture persistence is only a visual-test convenience.
  }
}

function persistFixturePreferences(): void {
  try {
    globalThis.localStorage?.setItem(FIXTURE_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Fixture persistence is only a visual-test convenience.
  }
}

function fixtureThread(
  id: string,
  name: string,
  cwd: string,
  ageSeconds: number,
  status: "active" | "notLoaded",
  activeFlag?: "waitingOnUserInput",
  identity?: Pick<CodexThread, "sessionId" | "forkedFromId" | "parentThreadId">,
): CodexThread {
  const updatedAt = nowSeconds - ageSeconds;
  return {
    id,
    sessionId: identity?.sessionId ?? id,
    forkedFromId: identity?.forkedFromId ?? null,
    parentThreadId: identity?.parentThreadId ?? null,
    createdAt: updatedAt - 4_000,
    updatedAt,
    cwd,
    status:
      status === "active"
        ? { type: "active", activeFlags: activeFlag ? [activeFlag] : [] }
        : { type: "notLoaded" },
    name,
    preview: name,
    gitInfo: {
      sha: null,
      branch: "main",
      originUrl: `https://github.com/example/${cwd.split("/").at(-1) ?? "project"}.git`,
    },
    turns: [
      {
        id: `${id}-turn-1`,
        status: status === "active" ? "inProgress" : "completed",
        startedAt: updatedAt - 90,
        completedAt: status === "active" ? null : updatedAt,
        items: [
          {
            type: "userMessage",
            id: `${id}-user`,
            content: [{ type: "text", text: `Please ${name.toLowerCase()}.` }],
          },
          {
            type: "agentMessage",
            id: `${id}-assistant`,
            text:
              status === "active"
                ? "I am working through the focused pass now. The next visible checkpoint will keep source freshness explicit."
                : "The focused pass is complete. The result stays grounded in Codex-owned state and keeps the interface calm.",
          },
        ],
      },
    ],
  };
}

import {
  DEFAULT_APP_PREFERENCES,
  type AppPreferences,
  type CodexThread,
  type ControlRoomBridge,
  type ControlRoomSnapshot,
  type PreferencesPatch,
  type VoiceEvidenceSnapshot,
} from "../shared";

const nowSeconds = Math.floor(Date.now() / 1_000);

const threads: CodexThread[] = [
  fixtureThread("11111111-1111-4111-8111-111111111111", "Polish the spatial control room", "/Users/demo/Developer/control-room", 120, "active", "waitingOnUserInput"),
  fixtureThread("22222222-2222-4222-8222-222222222222", "Validate remote display legibility", "/Users/demo/Developer/control-room", 640, "notLoaded"),
  fixtureThread("33333333-3333-4333-8333-333333333333", "Refine the day and night shaders", "/Users/demo/Developer/control-room", 1_900, "notLoaded"),
  fixtureThread("44444444-4444-4444-8444-444444444444", "Review voice evidence boundaries", "/Users/demo/Developer/codex-runtime", 310, "notLoaded"),
  fixtureThread("55555555-5555-4555-8555-555555555555", "Map persisted task freshness", "/Users/demo/Developer/codex-runtime", 3_800, "notLoaded"),
  fixtureThread("66666666-6666-4666-8666-666666666666", "Prepare a calm visual QA pass", "/Users/demo/Documents/Field Notes", 8_400, "notLoaded"),
];

const snapshot: ControlRoomSnapshot = {
  threadList: { data: threads, nextCursor: null },
  observedAt: Date.now(),
  adapterState: "connected",
  error: null,
  runtime: {
    executableSource: "chatgpt-bundle",
    version: "fixture",
  },
  scope: { loadedThreads: threads.length, truncated: false, ceiling: 2_000 },
  capabilities: {
    readThreads: true,
    sendToDesktopOwnedThread: false,
    sendReason: "Open this task in Codex to steer it safely.",
  },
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
  async getPreferences() {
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
      },
    };
    return structuredClone(preferences);
  },
  async openThreadInCodex() {
    return { ok: true };
  },
};

function fixtureThread(
  id: string,
  name: string,
  cwd: string,
  ageSeconds: number,
  status: "active" | "notLoaded",
  activeFlag?: "waitingOnUserInput",
): CodexThread {
  const updatedAt = nowSeconds - ageSeconds;
  return {
    id,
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

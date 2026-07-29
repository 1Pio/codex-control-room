import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  BrowserWindow,
  dialog,
  Menu,
  app,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";

import {
  CONTROL_ROOM_CHANNELS,
  emptyThreadList,
  type AppPreferences,
  type CodexThread as SharedCodexThread,
  type CodexThreadItem as SharedCodexThreadItem,
  type CodexTurn as SharedCodexTurn,
  type ControlRoomSnapshot,
  type CodexDoctorReport,
  type HookPermissionDecision,
  type HookRelaySnapshot,
  type HookSessionView,
  type MutationResponse,
  type OwnedPendingRequestView,
  type OwnedRequestPresentation,
  type OwnedRequestAnswer as SharedOwnedRequestAnswer,
  type OwnedTurnView,
  type PreferencesPatch,
  type SessionCapabilityMatrix,
  type ThreadReadResponse,
  type TurnCommandResponse,
  type VoiceEvidenceSnapshot,
} from "../shared";
import {
  CodexAdapter,
  CodexOwnershipError,
  VoiceRolloutFollower,
  type CodexThread,
  type OwnedRequestAnswer,
  type OwnedServerRequest,
  type VoiceRolloutSnapshot,
} from "./codex";
import {
  CodexDoctor,
  HookLifecycleStore,
  HookRelay,
  OwnedDesktopGuard,
  RecentCwdSampler,
  boundDiscoveryPage,
  installOrRepairControlRoomHooks,
  hookActionTargetsThread,
  observeChatGptDesktopProcess,
  ownedStateBlocksQuit,
  uninstallControlRoomHooks,
} from "./integrations";
import { PreferencesStore } from "./preferences-store";
import {
  rendererSenderIsTrusted,
  sanitizeGitOrigin,
  trustedLoopbackRendererUrl,
} from "./security";

const THREAD_DISCOVERY_CEILING = 5_000;
const THREAD_SOURCE_KINDS = [
  "cli",
  "vscode",
  "exec",
  "appServer",
  "subAgent",
  "subAgentReview",
  "subAgentCompact",
  "subAgentThreadSpawn",
  "subAgentOther",
  "unknown",
] as const;
const adapter = new CodexAdapter({
  idleTimeoutMs: 3_000,
  requestTimeoutMs: 30_000,
  maxLineBytes: 32 * 1024 * 1024,
  assertDesktopAbsentBeforeTurnStart: async () => {
    const desktop = await observeChatGptDesktopProcess();
    return !desktop.running;
  },
});
let mainWindow: BrowserWindow | null = null;
let preferencesStore: PreferencesStore;
let voiceFollower: VoiceRolloutFollower | null = null;
let unsubscribeVoice: (() => void) | null = null;
const hookStore = new HookLifecycleStore();
const sampledCwds = new RecentCwdSampler();
let hookRelay: HookRelay | null = null;
let codexDoctor: CodexDoctor | null = null;
let hooksPath: string | null = null;
let relaySocketPath: string | null = null;
let lastDoctorReport: CodexDoctorReport | null = null;
let unsubscribeHookRelay: (() => void) | null = null;
let unsubscribeOwnedState: (() => void) | null = null;
let unsubscribeOwnedRequests: (() => void) | null = null;
let ownedDesktopGuard: OwnedDesktopGuard | null = null;
let quitNoticeOpen = false;
let discoveryHealth: CodexDoctorReport["discovery"] = {
  observedAt: null,
  loadedThreads: 0,
  ceiling: THREAD_DISCOVERY_CEILING,
  nextCursor: null,
  truncated: false,
  sourceKinds: THREAD_SOURCE_KINDS,
};

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 750,
    minHeight: 470,
    show: false,
    title: "Codex Control Room",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: "#0d1819",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.webContents.on("did-start-loading", () => {
    hookRelay?.setDecisionSurfaceAvailable(false);
  });
  mainWindow.webContents.on("did-finish-load", () => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      hookRelay?.setDecisionSurfaceAvailable(true);
    }
  });
  mainWindow.webContents.on("render-process-gone", () => {
    hookRelay?.setDecisionSurfaceAvailable(false);
  });
  mainWindow.webContents.on("destroyed", () => {
    hookRelay?.setDecisionSurfaceAvailable(false);
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    hookRelay?.setDecisionSurfaceAvailable(false);
    mainWindow = null;
  });

  const developmentUrl = trustedDevelopmentRendererUrl();
  if (developmentUrl) {
    void mainWindow.loadURL(developmentUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

function installMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}

function registerIpc(): void {
  ipcMain.handle(CONTROL_ROOM_CHANNELS.refresh, async (event): Promise<ControlRoomSnapshot> => {
    assertTrustedSender(event);
    const observedAt = Date.now();
    const desktopProcessPromise = observeDesktopProcessSafely();
    try {
      const data: CodexThread[] = [];
      let cursor: string | null = null;
      let truncated = false;
      for (let page = 0; page < THREAD_DISCOVERY_CEILING / 100; page += 1) {
        const result = await adapter.listThreads({
          cursor,
          limit: 100,
          sortKey: "recency_at",
          sortDirection: "desc",
          useStateDbOnly: false,
          sourceKinds: [...THREAD_SOURCE_KINDS],
        });
        const boundedPage = boundDiscoveryPage(
          result.data,
          data.length,
          THREAD_DISCOVERY_CEILING,
          result.nextCursor,
        );
        data.push(...boundedPage.accepted);
        cursor = boundedPage.nextCursor;
        truncated ||= boundedPage.truncated;
        if (!boundedPage.shouldContinue) break;
      }
      if (cursor !== null) truncated = true;
      const runtime = adapter.getRuntimeInfo();
      const desktopProcess = await desktopProcessPromise;
      discoveryHealth = {
        observedAt,
        loadedThreads: data.length,
        ceiling: THREAD_DISCOVERY_CEILING,
        nextCursor: cursor,
        truncated,
        sourceKinds: THREAD_SOURCE_KINDS,
      };
      sampledCwds.replaceFromRecencyOrder(data.map((thread) => thread.cwd));
      if (runtime) await ensureVoiceFollower(runtime.codexHome);
      return {
        threadList: { data: data.map((thread) => sanitizeThread(thread)), nextCursor: cursor },
        observedAt,
        adapterState: "connected",
        error: null,
        runtime: runtime
          ? {
              executableSource: runtime.executableSource,
              version: runtime.version,
              executablePath: runtime.executablePath,
              serverUserAgent: runtime.serverUserAgent,
              processId: runtime.processId,
              processState: "connected-idle-grace",
            }
          : null,
        scope: {
          loadedThreads: data.length,
          truncated,
          ceiling: THREAD_DISCOVERY_CEILING,
          sourceKinds: THREAD_SOURCE_KINDS,
        },
        capabilities: capabilitySummary(),
        hookSessions: hookStore.list(observedAt),
        sessionCapabilities: capabilityMatrix(data, observedAt, desktopProcess),
        ownedTurn: mapOwnedTurn(adapter.getOwnedTurn()),
        ownedRequests: adapter.getOwnedRequests().map(mapOwnedRequest),
        desktopProcess,
      };
    } catch (error) {
      return {
        threadList: emptyThreadList(),
        observedAt,
        adapterState: "error",
        error: safeError(error),
        runtime: null,
        scope: {
          loadedThreads: 0,
          truncated: false,
          ceiling: THREAD_DISCOVERY_CEILING,
          sourceKinds: THREAD_SOURCE_KINDS,
        },
        capabilities: capabilitySummary(),
        hookSessions: hookStore.list(observedAt),
        sessionCapabilities: {},
        ownedTurn: mapOwnedTurn(adapter.getOwnedTurn()),
        ownedRequests: adapter.getOwnedRequests().map(mapOwnedRequest),
        desktopProcess: await desktopProcessPromise,
      };
    }
  });

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.readThread,
    async (event, threadId: unknown): Promise<ThreadReadResponse> => {
      assertTrustedSender(event);
      if (!validThreadId(threadId)) return { ok: false, error: "Invalid task ID." };
      try {
        const result = await adapter.readThread(threadId, true);
        sampledCwds.prioritize(result.thread.cwd);
        return { ok: true, data: { thread: sanitizeThread(result.thread, true) } };
      } catch (error) {
        return { ok: false, error: safeError(error) };
      }
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.voiceSnapshot,
    (event): VoiceEvidenceSnapshot => {
      assertTrustedSender(event);
      return mapVoiceSnapshot(voiceFollower?.getSnapshot());
    },
  );
  ipcMain.handle(CONTROL_ROOM_CHANNELS.preferences, (event) => {
    assertTrustedSender(event);
    return preferencesStore.get();
  });
  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.updatePreferences,
    async (event, patch: PreferencesPatch): Promise<AppPreferences> => {
      assertTrustedSender(event);
      const next = await preferencesStore.update(patch);
      if (!next.voiceRolloutFollowerEnabled) voiceFollower?.stop();
      else if (voiceFollower) await voiceFollower.start();
      return next;
    },
  );
  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.openThread,
    async (event, threadId: unknown) => {
      assertTrustedSender(event);
      if (!validThreadId(threadId)) return { ok: false, error: "Invalid task ID." };
      try {
        await shell.openExternal(`codex://threads/${encodeURIComponent(threadId)}`);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: safeError(error) };
      }
    },
  );

  ipcMain.handle(CONTROL_ROOM_CHANNELS.hookSnapshot, (event): HookRelaySnapshot => {
    assertTrustedSender(event);
    return currentHookSnapshot();
  });

  ipcMain.handle(CONTROL_ROOM_CHANNELS.doctor, async (event): Promise<CodexDoctorReport> => {
    assertTrustedSender(event);
    return runDoctor();
  });

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.repairHooks,
    async (event, expectedRevision: unknown): Promise<MutationResponse> => {
      assertTrustedSender(event);
      if (expectedRevision !== null && typeof expectedRevision !== "string") {
        return { ok: false, error: "Invalid hook revision." };
      }
      try {
        const doctor = await ensureDoctor();
        if (!hooksPath || !relaySocketPath) throw new Error("Codex runtime is unavailable.");
        hookStore.setTrustedConfigRevision(null);
        const mutation = await installOrRepairControlRoomHooks({
          hooksPath,
          socketPath: relaySocketPath,
          expectedRevision,
        });
        lastDoctorReport = await doctor.inspect(sampledCwds.list());
        applyDoctorTrust(lastDoctorReport);
        return { ok: true, changed: mutation.changed, doctor: lastDoctorReport };
      } catch (error) {
        return { ok: false, error: safeError(error) };
      }
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.uninstallHooks,
    async (event, expectedRevision: unknown): Promise<MutationResponse> => {
      assertTrustedSender(event);
      if (typeof expectedRevision !== "string") {
        return { ok: false, error: "A current hook revision is required." };
      }
      try {
        const doctor = await ensureDoctor();
        if (!hooksPath) throw new Error("Codex runtime is unavailable.");
        hookStore.setTrustedConfigRevision(null);
        const mutation = await uninstallControlRoomHooks({ hooksPath, expectedRevision });
        lastDoctorReport = await doctor.inspect(sampledCwds.list());
        applyDoctorTrust(lastDoctorReport);
        return { ok: true, changed: mutation.changed, doctor: lastDoctorReport };
      } catch (error) {
        return { ok: false, error: safeError(error) };
      }
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.decideHookPermission,
    (event, actionId: unknown, decision: unknown) => {
      assertTrustedSender(event);
      if (
        typeof actionId !== "string" ||
        actionId.length > 200 ||
        !isHookPermissionDecision(decision) ||
        !hookRelay
      ) {
        return { ok: false, error: "Invalid or expired permission decision." };
      }
      const accepted = hookRelay.decidePermission(actionId, decision);
      return accepted
        ? { ok: true }
        : { ok: false, error: "This permission request is no longer pending." };
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.startColdTurn,
    async (
      event,
      threadId: unknown,
      text: unknown,
      confirmedDesktopClosedAndTaskStopped: unknown,
    ): Promise<TurnCommandResponse> => {
      assertTrustedSender(event);
      if (
        !validThreadId(threadId) ||
        !validInputText(text) ||
        confirmedDesktopClosedAndTaskStopped !== true
      ) {
        return {
          ok: false,
          code: "confirmationRequired",
          error: "Confirm that Codex Desktop is closed and the task is stopped.",
        };
      }
      try {
        const desktop = await observeChatGptDesktopProcess();
        if (desktop.running) {
          return {
            ok: false,
            code: "desktopStillRunning",
            error: "Quit ChatGPT Desktop before Control Room takes ownership of this task.",
          };
        }
        const read = await adapter.readThread(threadId, false);
        const thread = read.thread;
        if (!thread.sessionId || thread.id !== thread.sessionId) {
          return {
            ok: false,
            code: "ambiguousSession",
            error: "This branch cannot be attributed to one exact hook session.",
          };
        }
        sampledCwds.prioritize(thread.cwd);
        const doctor = await ensureDoctor();
        lastDoctorReport = await doctor.inspect([thread.cwd]);
        applyDoctorTrust(lastDoctorReport);
        if (lastDoctorReport.overall !== "ready") {
          return {
            ok: false,
            code: "doctorNotReady",
            error: "Doctor must confirm current, trusted hooks and a listening relay.",
          };
        }
        const evidence = hookStore.get(thread.sessionId);
        const trustedRevision = lastDoctorReport.localConfig.revision;
        if (
          evidence?.lifecycle !== "ended" ||
          evidence.lastEvent !== "SessionEnd" ||
          !evidence.stopEvidence?.fresh ||
          evidence.stopEvidence.agentId !== null ||
          !evidence.shutdownEvidence ||
          evidence.shutdownEvidence.stopAgentId !== null ||
          evidence.shutdownEvidence.stopTurnId !== evidence.stopEvidence.turnId ||
          evidence.shutdownEvidence.configRevision !== trustedRevision ||
          evidence.provenance.configRevision !== trustedRevision ||
          !evidence.provenance.controlEligible
        ) {
          return {
            ok: false,
            code: "stopEvidenceRequired",
            error: "Fresh trusted root Stop then SessionEnd evidence is required before takeover.",
          };
        }
        const finalDesktopCheck = await observeChatGptDesktopProcess();
        if (finalDesktopCheck.running) {
          return {
            ok: false,
            code: "desktopStillRunning",
            error: "ChatGPT Desktop reopened before takeover completed.",
          };
        }
        const owned = await adapter.startColdTurn({
          threadId,
          text,
          stopEvidence: evidence.stopEvidence,
        });
        return { ok: true, ownedTurn: mapOwnedTurn(owned)! };
      } catch (error) {
        return turnError(error);
      }
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.steerOwnedTurn,
    async (event, threadId: unknown, turnId: unknown, text: unknown): Promise<TurnCommandResponse> => {
      assertTrustedSender(event);
      if (!validThreadId(threadId) || !validThreadId(turnId) || !validInputText(text)) {
        return { ok: false, code: "invalidInput", error: "Invalid steering request." };
      }
      try {
        const desktop = await observeChatGptDesktopProcess();
        if (desktop.running) {
          return {
            ok: false,
            code: "desktopStillRunning",
            error: "Quit ChatGPT Desktop before steering the Control Room-owned turn.",
          };
        }
        const owned = await adapter.steerOwnedTurn({ threadId, turnId, text });
        return { ok: true, ownedTurn: mapOwnedTurn(owned)! };
      } catch (error) {
        return turnError(error);
      }
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.answerOwnedRequest,
    (
      event,
      requestId: unknown,
      threadId: unknown,
      turnId: unknown,
      answer: unknown,
    ) => {
      assertTrustedSender(event);
      if (
        typeof requestId !== "string" ||
        requestId.length > 200 ||
        !validThreadId(threadId) ||
        !validThreadId(turnId) ||
        !isOwnedRequestAnswer(answer)
      ) {
        return { ok: false, error: "Invalid owned request answer." };
      }
      return adapter.answerOwnedRequest(requestId, threadId, turnId, answer)
        ? { ok: true, status: "submitted" as const }
        : { ok: false, error: "This owned request is stale or mismatched." };
    },
  );

  ipcMain.handle(
    CONTROL_ROOM_CHANNELS.releaseLostOwnedTurn,
    async (event, threadId: unknown, turnId: unknown) => {
      assertTrustedSender(event);
      if (!validThreadId(threadId) || !validThreadId(turnId)) {
        return { ok: false, error: "Invalid lost ownership identity." };
      }
      const desktop = await observeDesktopProcessSafely();
      if (desktop.state !== "observed" || desktop.running) {
        return { ok: false, error: "Quit ChatGPT Desktop before releasing lost ownership." };
      }
      return adapter.releaseLostOwnedTurn(threadId, turnId)
        ? { ok: true }
        : { ok: false, error: "The exact lost turn is still active or no longer releasable." };
    },
  );
}

async function ensureVoiceFollower(codexHome: string): Promise<void> {
  const preferences = await preferencesStore.get();
  if (!preferences.voiceRolloutFollowerEnabled) return;
  if (voiceFollower) {
    await voiceFollower.start();
    return;
  }
  voiceFollower = new VoiceRolloutFollower({ codexHome });
  unsubscribeVoice = voiceFollower.subscribe((snapshot) => {
    broadcast(CONTROL_ROOM_CHANNELS.voiceSnapshotChanged, mapVoiceSnapshot(snapshot));
  });
  await voiceFollower.start();
}

async function ensureDoctor(): Promise<CodexDoctor> {
  if (!hookRelay || !relaySocketPath) throw new Error("The hook relay is unavailable.");
  let runtime = adapter.getRuntimeInfo();
  if (!runtime || sampledCwds.list().length === 0) {
    const discovered = await adapter.listThreads({
      limit: 32,
      sortKey: "recency_at",
      sortDirection: "desc",
      sourceKinds: [...THREAD_SOURCE_KINDS],
    });
    sampledCwds.replaceFromRecencyOrder(discovered.data.map((thread) => thread.cwd));
    runtime = adapter.getRuntimeInfo();
  }
  if (!runtime) throw new Error("Codex runtime is unavailable.");
  const nextHooksPath = join(runtime.codexHome, "hooks.json");
  if (!codexDoctor || hooksPath !== nextHooksPath) {
    hooksPath = nextHooksPath;
    codexDoctor = new CodexDoctor({
      adapter,
      relay: hookRelay,
      hooksPath,
      socketPath: relaySocketPath,
      getDiscoveryHealth: () => ({ ...discoveryHealth }),
    });
  }
  return codexDoctor;
}

async function runDoctor(): Promise<CodexDoctorReport> {
  const doctor = await ensureDoctor();
  lastDoctorReport = await doctor.inspect(sampledCwds.list());
  applyDoctorTrust(lastDoctorReport);
  return lastDoctorReport;
}

function applyDoctorTrust(report: CodexDoctorReport): void {
  hookStore.setTrustedConfigRevision(
    report.overall === "ready" ? report.localConfig.revision : null,
  );
}

function currentHookSnapshot(): HookRelaySnapshot {
  return {
    observedAt: Date.now(),
    relayState: hookRelay?.getHealth().state ?? "stopped",
    sessions: hookStore.list() satisfies HookSessionView[],
    ownedTurn: mapOwnedTurn(adapter.getOwnedTurn()),
    ownedRequests: adapter.getOwnedRequests().map(mapOwnedRequest),
  };
}

function capabilityMatrix(
  threads: readonly CodexThread[],
  now: number,
  desktopProcess: Awaited<ReturnType<typeof observeDesktopProcessSafely>>,
): Record<string, SessionCapabilityMatrix> {
  const result: Record<string, SessionCapabilityMatrix> = {};
  const owned = adapter.getOwnedTurn();
  for (const thread of threads) {
    const hook = hookStore.get(thread.sessionId, now);
    const exactRootSession = Boolean(thread.sessionId) && thread.id === thread.sessionId;
    const doctorReady =
      lastDoctorReport?.overall === "ready" &&
      lastDoctorReport.runtime.sampledCwds.includes(thread.cwd) &&
      desktopProcess.state === "observed" &&
      desktopProcess.running === false &&
      now - desktopProcess.observedAt < 5_000;
    const hasOrderedShutdown =
      hook?.lifecycle === "ended" &&
      hook.lastEvent === "SessionEnd" &&
      hook.stopEvidence?.fresh === true &&
      hook.stopEvidence.agentId === null &&
      hook.shutdownEvidence?.stopAgentId === null &&
      hook.shutdownEvidence?.stopTurnId === hook.stopEvidence.turnId &&
      hook.shutdownEvidence?.configRevision === lastDoctorReport?.localConfig.revision &&
      hook.provenance.configRevision === lastDoctorReport?.localConfig.revision &&
      hook.provenance.controlEligible;
    const ownedExact =
      owned?.state === "active" &&
      owned.threadId === thread.id;
    const pendingPermission = hook?.pendingActions.some(
      (action) =>
        action.expiresAt > now &&
        hookActionTargetsThread(hook.sessionId, action.agentId, {
          id: thread.id,
          sessionId: thread.sessionId,
        }),
    ) ?? false;
    const followUpEnabled =
      doctorReady &&
      exactRootSession &&
      hasOrderedShutdown &&
      thread.status.type !== "active" &&
      !owned;
    result[thread.id] = {
      observe: { enabled: true, reason: "Persisted Codex task and local evidence are viewable." },
      readTranscript: { enabled: true, reason: "Transcript reads use short-lived app-server access." },
      openInCodex: { enabled: true, reason: "Open the canonical task in Codex." },
      followUpHere: {
        enabled: followUpEnabled,
        reason: followUpEnabled
          ? "Fresh trusted root Stop then SessionEnd evidence exists and ChatGPT Desktop was observed closed."
          : "Requires Doctor-ready hooks, an unambiguous root session, ordered shutdown evidence, explicit takeover, and ChatGPT Desktop closed.",
      },
      steerOwnedTurn: {
        enabled: ownedExact,
        reason: ownedExact
          ? "This exact active turn was started by Control Room."
          : "Ambient Desktop turns remain view-only.",
      },
      answerPermission: {
        enabled: pendingPermission,
        reason: pendingPermission
          ? "A bounded local permission request is awaiting an explicit decision."
          : "No current permission request is pending.",
      },
    };
  }
  return result;
}

function mapOwnedTurn(state: ReturnType<CodexAdapter["getOwnedTurn"]>): OwnedTurnView | null {
  if (!state) return null;
  return state.state === "active"
    ? {
        state: "active",
        threadId: state.threadId,
        turnId: state.turnId,
        startedAt: state.startedAt,
      }
    : {
        state: "lost",
        threadId: state.threadId,
        turnId: state.turnId,
        startedAt: state.startedAt,
        reason: state.reason,
        transportActive: state.transportActive,
      };
}

function mapOwnedRequest(request: OwnedServerRequest): OwnedPendingRequestView {
  const details = ownedRequestDetails(request);
  return {
    requestId: request.requestId,
    kind: request.kind,
    threadId: request.threadId,
    turnId: request.turnId,
    itemId: request.itemId,
    observedAt: request.observedAt,
    status: request.status,
    securityContextComplete: request.securityContextComplete,
    answerable: request.status === "pending" && request.allowedDecisions.length > 0,
    allowedDecisions: request.allowedDecisions,
    answerabilityReason: request.answerabilityReason,
    presentation: ownedRequestPresentation(request, details),
    details,
  };
}

function ownedRequestDetails(request: OwnedServerRequest): Record<string, unknown> {
  const params = request.params;
  switch (request.kind) {
    case "commandApproval":
      return pickBounded(params, [
        "command",
        "cwd",
        "reason",
        "availableDecisions",
        "additionalPermissions",
        "networkApprovalContext",
        "commandActions",
        "environmentId",
        "approvalId",
        "proposedExecpolicyAmendment",
        "proposedNetworkPolicyAmendments",
      ]);
    case "fileChangeApproval":
      return pickBounded(params, ["reason", "grantRoot"]);
    case "permissionsApproval":
      return pickBounded(params, ["cwd", "reason", "environmentId", "permissions"]);
    case "userInput":
      return pickBounded(params, ["questions", "autoResolutionMs"]);
    case "mcpElicitation":
      return pickBounded(params, [
        "mode",
        "serverName",
        "message",
        "url",
        "requestedSchema",
      ]);
  }
}

function ownedRequestPresentation(
  request: OwnedServerRequest,
  details: Record<string, unknown>,
): OwnedRequestPresentation {
  if (typeof details.unavailable === "string") {
    return { kind: "unavailable", reason: details.unavailable };
  }
  switch (request.kind) {
    case "commandApproval":
      return {
        kind: "command",
        command: displayString(details.command),
        cwd: displayString(details.cwd),
        reason: displayString(details.reason),
        environmentId: displayString(details.environmentId),
        approvalId: displayString(details.approvalId),
        networkApprovalContext: displayRecord(details.networkApprovalContext),
        commandActions: displayRecordArray(details.commandActions),
        additionalPermissions: displayRecord(details.additionalPermissions),
        proposedExecpolicyAmendment: displayRecord(details.proposedExecpolicyAmendment),
        proposedNetworkPolicyAmendments: displayRecordArray(
          details.proposedNetworkPolicyAmendments,
        ),
      };
    case "fileChangeApproval":
      return {
        kind: "file-change",
        reason: displayString(details.reason),
        grantRoot: displayString(details.grantRoot),
      };
    case "permissionsApproval":
      return {
        kind: "permissions",
        cwd: displayString(details.cwd),
        reason: displayString(details.reason),
        environmentId: displayString(details.environmentId),
        permissions: displayRecord(details.permissions),
      };
    case "userInput": {
      const questions = displayQuestions(details.questions);
      if (!questions) {
        return { kind: "unavailable", reason: "Exact question details are unavailable." };
      }
      return {
        kind: "user-input",
        questions,
        autoResolutionMs:
          typeof details.autoResolutionMs === "number" &&
          Number.isFinite(details.autoResolutionMs)
            ? details.autoResolutionMs
            : null,
      };
    }
    case "mcpElicitation":
      return {
        kind: "mcp-elicitation",
        serverName: displayString(details.serverName),
        mode: displayString(details.mode),
        message: displayString(details.message),
        url: displayString(details.url),
      };
  }
}

function displayString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function displayRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? { ...value } : null;
}

function displayRecordArray(value: unknown): Record<string, unknown>[] | null {
  return Array.isArray(value) && value.every(isRecord)
    ? value.map((entry) => ({ ...entry }))
    : null;
}

function displayQuestions(
  value: unknown,
): Extract<OwnedRequestPresentation, { kind: "user-input" }>["questions"] | null {
  if (!Array.isArray(value)) return null;
  const result: Array<{
    id: string;
    header: string;
    question: string;
    isOther: boolean;
    isSecret: boolean;
    options: { label: string; description: string }[] | null;
  }> = [];
  for (const question of value) {
    if (
      !isRecord(question) ||
      typeof question.id !== "string" ||
      typeof question.header !== "string" ||
      typeof question.question !== "string" ||
      typeof question.isOther !== "boolean" ||
      typeof question.isSecret !== "boolean"
    ) {
      return null;
    }
    const options = question.options;
    if (
      options !== null &&
      (!Array.isArray(options) ||
        !options.every(
          (option) =>
            isRecord(option) &&
            typeof option.label === "string" &&
            typeof option.description === "string",
        ))
    ) {
      return null;
    }
    result.push({
      id: question.id,
      header: question.header,
      question: question.question,
      isOther: question.isOther,
      isSecret: question.isSecret,
      options:
        options === null
          ? null
          : options.map((option) => ({
              label: String((option as Record<string, unknown>).label),
              description: String((option as Record<string, unknown>).description),
            })),
    });
  }
  return result;
}

function pickBounded(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const picked = Object.fromEntries(
    keys.flatMap((key) => (key in source ? [[key, source[key]]] : [])),
  );
  const encoded = JSON.stringify(picked);
  if (encoded.length <= 64 * 1024) return picked;
  return { unavailable: "Request details exceed the safe display limit." };
}

async function observeDesktopProcessSafely() {
  try {
    return await observeChatGptDesktopProcess();
  } catch {
    return {
      state: "error" as const,
      running: true,
      count: 0,
      observedAt: Date.now(),
    };
  }
}

function disposeVoiceFollower(): void {
  unsubscribeVoice?.();
  unsubscribeVoice = null;
  voiceFollower?.stop();
  voiceFollower = null;
}

function broadcast(channel: string, value: unknown): void {
  const target: WebContents | null = mainWindow?.webContents ?? null;
  if (target && !target.isDestroyed()) target.send(channel, value);
}

function sanitizeThread(thread: CodexThread, includeTurns = false): SharedCodexThread {
  const gitInfo = isRecord(thread.gitInfo) ? thread.gitInfo : null;
  return {
    id: thread.id,
    sessionId: typeof thread.sessionId === "string" ? thread.sessionId : thread.id,
    forkedFromId: stringOrNull(thread.forkedFromId),
    parentThreadId: stringOrNull(thread.parentThreadId),
    createdAt: finiteNumber(thread.createdAt),
    updatedAt: finiteNumber(thread.updatedAt),
    cwd: typeof thread.cwd === "string" ? thread.cwd : "",
    status: sanitizeStatus(thread.status),
    name: typeof thread.name === "string" ? thread.name : null,
    preview: typeof thread.preview === "string" ? thread.preview : "",
    gitInfo: gitInfo
      ? {
          sha: stringOrNull(gitInfo.sha),
          branch: stringOrNull(gitInfo.branch),
          originUrl: sanitizeGitOrigin(gitInfo.originUrl),
        }
      : null,
    turns: includeTurns ? sanitizeTurns(thread.turns) : [],
  };
}

function sanitizeTurns(turns: unknown[]): SharedCodexTurn[] {
  return turns.filter(isRecord).map((turn, turnIndex) => ({
    id: typeof turn.id === "string" ? turn.id : `turn-${turnIndex}`,
    status: isTurnStatus(turn.status) ? turn.status : "failed",
    error: isRecord(turn.error)
      ? { message: typeof turn.error.message === "string" ? turn.error.message : "Turn failed" }
      : null,
    startedAt: numberOrNull(turn.startedAt),
    completedAt: numberOrNull(turn.completedAt),
    items: Array.isArray(turn.items)
      ? turn.items.flatMap((item, itemIndex) => sanitizeItem(item, itemIndex))
      : [],
  }));
}

function sanitizeItem(item: unknown, index: number): SharedCodexThreadItem[] {
  if (!isRecord(item)) return [];
  const id = typeof item.id === "string" ? item.id : `item-${index}`;
  if (item.type === "agentMessage" && typeof item.text === "string") {
    return [{ type: "agentMessage" as const, id, text: item.text }];
  }
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const content = item.content.flatMap((input) =>
      isRecord(input) && input.type === "text" && typeof input.text === "string"
        ? [{ type: "text" as const, text: input.text }]
        : [],
    );
    return [{ type: "userMessage" as const, id, content }];
  }
  return [];
}

function sanitizeStatus(status: CodexThread["status"]): SharedCodexThread["status"] {
  if (status.type === "active") {
    return {
      type: "active",
      activeFlags: status.activeFlags.filter(
        (flag) => flag === "waitingOnApproval" || flag === "waitingOnUserInput",
      ),
    };
  }
  return status.type === "idle" || status.type === "systemError"
    ? { type: status.type }
    : { type: "notLoaded" };
}

function mapVoiceSnapshot(snapshot?: VoiceRolloutSnapshot): VoiceEvidenceSnapshot {
  if (!snapshot || snapshot.availability === "unavailable") {
    return {
      availability: "unavailable",
      reason: snapshot?.reason ?? "Voice state is only available in Codex.",
      source: null,
      messages: [],
    };
  }
  return {
    availability: "available",
    reason: null,
    source: { ...snapshot.source },
    messages: snapshot.messages.map((message) => ({ ...message })),
  };
}

function capabilitySummary() {
  return {
    readThreads: true as const,
    sendToDesktopOwnedThread: false as const,
    sendReason:
      "Codex does not currently expose a cross-process ownership lease. Open this task in Codex to steer it safely.",
  };
}

function safeError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return "Codex is currently unavailable.";
}

function validThreadId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,80}$/.test(value);
}

function validInputText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 100_000;
}

function isHookPermissionDecision(value: unknown): value is HookPermissionDecision {
  if (!isRecord(value)) return false;
  if (value.behavior === "allow") return true;
  return (
    value.behavior === "deny" &&
    typeof value.message === "string" &&
    value.message.length > 0 &&
    value.message.length <= 500
  );
}

function isOwnedRequestAnswer(value: unknown): value is SharedOwnedRequestAnswer & OwnedRequestAnswer {
  if (!isRecord(value)) return false;
  if (value.kind === "approval") {
    return ["accept", "acceptForSession", "decline", "cancel"].includes(
      String(value.decision),
    );
  }
  if (value.kind === "permissions") {
    return (
      typeof value.grant === "boolean" &&
      (value.scope === "turn" || value.scope === "session")
    );
  }
  if (value.kind === "mcpElicitation") {
    return value.action === "decline" || value.action === "cancel";
  }
  if (value.kind !== "userInput" || !isRecord(value.answers)) return false;
  const entries = Object.entries(value.answers);
  return (
    entries.length <= 32 &&
    entries.every(
      ([id, answers]) =>
        id.length > 0 &&
        id.length <= 200 &&
        Array.isArray(answers) &&
        answers.length <= 16 &&
        answers.every(
          (answer) => typeof answer === "string" && answer.length <= 10_000,
        ),
    )
  );
}

function turnError(error: unknown): TurnCommandResponse {
  if (error instanceof CodexOwnershipError) {
    return { ok: false, code: error.code, error: error.message };
  }
  return { ok: false, code: "codexUnavailable", error: safeError(error) };
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isTurnStatus(value: unknown): value is "completed" | "interrupted" | "failed" | "inProgress" {
  return ["completed", "interrupted", "failed", "inProgress"].includes(String(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trustedDevelopmentRendererUrl(): string | null {
  return trustedLoopbackRendererUrl(process.env.ELECTRON_RENDERER_URL, app.isPackaged);
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url ?? event.sender.getURL();
  const developmentUrl = trustedDevelopmentRendererUrl();
  const packagedRenderer = pathToFileURL(
    join(__dirname, "../renderer/index.html"),
  ).href;
  if (rendererSenderIsTrusted({
    senderUrl,
    isMainFrame: !event.senderFrame || event.senderFrame === event.senderFrame.top,
    developmentUrl,
    packagedRendererUrl: packagedRenderer,
    isPackaged: app.isPackaged,
  })) return;
  throw new Error("Rejected an IPC request from an untrusted renderer.");
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  preferencesStore = new PreferencesStore(app.getPath("userData"));
  relaySocketPath = join(app.getPath("userData"), "codex-hook-relay.sock");
  hookRelay = new HookRelay({ socketPath: relaySocketPath, store: hookStore });
  unsubscribeHookRelay = hookRelay.subscribe(() => {
    broadcast(CONTROL_ROOM_CHANNELS.hookSnapshotChanged, currentHookSnapshot());
  });
  ownedDesktopGuard = new OwnedDesktopGuard({
    revokeOwnedTurn: (threadId, turnId, reason, connectionGeneration) =>
      adapter.revokeOwnedTurn(threadId, turnId, reason, connectionGeneration),
  });
  unsubscribeOwnedState = adapter.subscribeOwnedState((state) => {
    ownedDesktopGuard?.setOwnedState(state);
    broadcast(CONTROL_ROOM_CHANNELS.hookSnapshotChanged, currentHookSnapshot());
  });
  unsubscribeOwnedRequests = adapter.subscribeOwnedRequests(() => {
    broadcast(CONTROL_ROOM_CHANNELS.hookSnapshotChanged, currentHookSnapshot());
  });
  try {
    await hookRelay.start();
  } catch {
    // Relay health is exposed through Doctor; the read-only app remains usable.
  }
  installMenu();
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  disposeVoiceFollower();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (
    ownedStateBlocksQuit(
      adapter.getOwnedTurn(),
      adapter.hasOwnedTransportObligation(),
    )
  ) {
    event.preventDefault();
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    if (!quitNoticeOpen) {
      quitNoticeOpen = true;
      const options = {
        type: "warning" as const,
        title: "Control Room is still carrying a Codex transport",
        message: "Wait for the owned turn to start or finish before quitting.",
        detail:
          "Quitting now would terminate the only app-server transport carrying this turn and its pending requests.",
        buttons: ["Keep Control Room Open"],
        defaultId: 0,
      };
      const notice = mainWindow
        ? dialog.showMessageBox(mainWindow, options)
        : dialog.showMessageBox(options);
      void notice.finally(() => {
        quitNoticeOpen = false;
      });
    }
    return;
  }
  disposeVoiceFollower();
  hookRelay?.setDecisionSurfaceAvailable(false);
  ownedDesktopGuard?.dispose();
  ownedDesktopGuard = null;
  unsubscribeHookRelay?.();
  unsubscribeHookRelay = null;
  unsubscribeOwnedState?.();
  unsubscribeOwnedState = null;
  unsubscribeOwnedRequests?.();
  unsubscribeOwnedRequests = null;
  void hookRelay?.stop();
  adapter.dispose();
});

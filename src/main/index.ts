import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  BrowserWindow,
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
  type PreferencesPatch,
  type ThreadReadResponse,
  type VoiceEvidenceSnapshot,
} from "../shared";
import {
  CodexAdapter,
  VoiceRolloutFollower,
  type CodexThread,
  type VoiceRolloutSnapshot,
} from "./codex";
import { PreferencesStore } from "./preferences-store";
import {
  rendererSenderIsTrusted,
  sanitizeGitOrigin,
  trustedLoopbackRendererUrl,
} from "./security";

const THREAD_DISCOVERY_CEILING = 2_000;
const adapter = new CodexAdapter({
  idleTimeoutMs: 3_000,
  requestTimeoutMs: 30_000,
  maxLineBytes: 32 * 1024 * 1024,
});
let mainWindow: BrowserWindow | null = null;
let preferencesStore: PreferencesStore;
let voiceFollower: VoiceRolloutFollower | null = null;
let unsubscribeVoice: (() => void) | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1024,
    minHeight: 680,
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
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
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
    try {
      const data: CodexThread[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < THREAD_DISCOVERY_CEILING / 100; page += 1) {
        const result = await adapter.listThreads({
          cursor,
          limit: 100,
          sortKey: "recency_at",
          sortDirection: "desc",
          useStateDbOnly: false,
          sourceKinds: [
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
          ],
        });
        data.push(...result.data);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      const runtime = adapter.getRuntimeInfo();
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
            }
          : null,
        scope: {
          loadedThreads: data.length,
          truncated: cursor !== null,
          ceiling: THREAD_DISCOVERY_CEILING,
        },
        capabilities: capabilitySummary(),
      };
    } catch (error) {
      return {
        threadList: emptyThreadList(),
        observedAt,
        adapterState: "error",
        error: safeError(error),
        runtime: null,
        scope: { loadedThreads: 0, truncated: false, ceiling: THREAD_DISCOVERY_CEILING },
        capabilities: capabilitySummary(),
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

function disposeVoiceFollower(): void {
  unsubscribeVoice?.();
  unsubscribeVoice = null;
  voiceFollower?.stop();
  voiceFollower = null;
}

function broadcast(channel: string, value: unknown): void {
  const targets: WebContents[] = BrowserWindow.getAllWindows().map(
    (window) => window.webContents,
  );
  for (const target of targets) {
    if (!target.isDestroyed()) target.send(channel, value);
  }
}

function sanitizeThread(thread: CodexThread, includeTurns = false): SharedCodexThread {
  const gitInfo = isRecord(thread.gitInfo) ? thread.gitInfo : null;
  return {
    id: thread.id,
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

app.whenReady().then(() => {
  preferencesStore = new PreferencesStore(app.getPath("userData"));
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

app.on("before-quit", () => {
  disposeVoiceFollower();
  adapter.dispose();
});

import { contextBridge, ipcRenderer } from "electron";

import {
  CONTROL_ROOM_CHANNELS,
  type ControlRoomBridge,
  type HookRelaySnapshot,
  type HookPermissionDecision,
  type OwnedRequestAnswer,
  type PreferencesPatch,
  type VoiceEvidenceSnapshot,
} from "../shared";

const bridge: ControlRoomBridge = {
  refresh: () => ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.refresh),
  readThread: (threadId) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.readThread, threadId),
  getVoiceSnapshot: () =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.voiceSnapshot),
  onVoiceSnapshot: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: VoiceEvidenceSnapshot) =>
      listener(snapshot);
    ipcRenderer.on(CONTROL_ROOM_CHANNELS.voiceSnapshotChanged, handler);
    return () =>
      ipcRenderer.removeListener(CONTROL_ROOM_CHANNELS.voiceSnapshotChanged, handler);
  },
  getPreferences: () => ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.preferences),
  updatePreferences: (patch: PreferencesPatch) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.updatePreferences, patch),
  openThreadInCodex: (threadId) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.openThread, threadId),
  getHookSnapshot: () => ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.hookSnapshot),
  onHookSnapshot: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: HookRelaySnapshot) =>
      listener(snapshot);
    ipcRenderer.on(CONTROL_ROOM_CHANNELS.hookSnapshotChanged, handler);
    return () =>
      ipcRenderer.removeListener(CONTROL_ROOM_CHANNELS.hookSnapshotChanged, handler);
  },
  runDoctor: () => ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.doctor),
  repairCodexHooks: (expectedRevision) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.repairHooks, expectedRevision),
  uninstallCodexHooks: (expectedRevision) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.uninstallHooks, expectedRevision),
  decideHookPermission: (actionId, decision: HookPermissionDecision) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.decideHookPermission, actionId, decision),
  startColdTurn: (threadId, text, confirmedDesktopClosedAndTaskStopped) =>
    ipcRenderer.invoke(
      CONTROL_ROOM_CHANNELS.startColdTurn,
      threadId,
      text,
      confirmedDesktopClosedAndTaskStopped,
    ),
  steerOwnedTurn: (threadId, turnId, text) =>
    ipcRenderer.invoke(CONTROL_ROOM_CHANNELS.steerOwnedTurn, threadId, turnId, text),
  answerOwnedRequest: (
    requestId,
    threadId,
    turnId,
    answer: OwnedRequestAnswer,
  ) =>
    ipcRenderer.invoke(
      CONTROL_ROOM_CHANNELS.answerOwnedRequest,
      requestId,
      threadId,
      turnId,
      answer,
    ),
  releaseLostOwnedTurn: (threadId, turnId) =>
    ipcRenderer.invoke(
      CONTROL_ROOM_CHANNELS.releaseLostOwnedTurn,
      threadId,
      turnId,
    ),
};

contextBridge.exposeInMainWorld("controlRoom", bridge);

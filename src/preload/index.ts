import { contextBridge, ipcRenderer } from "electron";

import {
  CONTROL_ROOM_CHANNELS,
  type ControlRoomBridge,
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
};

contextBridge.exposeInMainWorld("controlRoom", bridge);

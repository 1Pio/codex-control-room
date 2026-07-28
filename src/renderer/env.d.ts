/// <reference types="vite/client" />

import type { ControlRoomBridge } from "../shared";

declare global {
  interface Window {
    controlRoom: ControlRoomBridge;
  }
}

export {};

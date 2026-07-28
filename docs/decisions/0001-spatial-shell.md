# 0001: Spatial shell and authority boundary

Status: accepted

## Decision

Build a new Electron and Three WebGL spatial shell over the installed Codex app-server. Keep Codex authoritative, keep application state minimal, and represent unsupported desktop-owned live state as unavailable.

Use one original procedural world with three focus states and continuous day/night lighting. Render application text as real DOM aligned to WebGL backplates.

## Why

No reviewed open-source project combines the required Codex authority, spatial information model, and voice-first companion boundary. Existing control-room tools introduce their own task database or harness. Existing 3D agent views use heuristic terminal/session matching. Forking either would create conflicting authority and unnecessary state.

Electron provides the browser and Node boundaries needed by this specific integration. Three WebGL has the mature custom shader path and ecosystem needed now. The design stays portable by isolating the world schema, materials, and Codex adapter.

## Consequences

- The app cannot truthfully mirror desktop-owned active-turn status with the current supported protocol.
- Rollout following can improve voice transcript visibility but cannot claim live audio or speaking state.
- DOM panels can cast plausible proxy shadows but do not participate in exact WebGL depth.
- A future official shared app-server connection can replace the adapter boundary without replacing the product model or world.

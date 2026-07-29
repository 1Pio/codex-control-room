# Architecture

## Stack

- Electron provides a secure Chromium renderer and narrow local integration boundary.
- React 19 renders the semantic application surface.
- Three WebGL through React Three Fiber renders the generated world.
- Real DOM provides transcripts, timelines, controls, selection, keyboard focus, IME, and text scaling.
- World-rendered instrument chassis provide physical depth, material, occlusion, and shadows behind aligned DOM surfaces.
- `@shadcn/react` Message Scroller provides transcript anchoring and streaming behavior.
- TypeScript, Vite, and electron-vite form the build path.

CSS3DRenderer is not used for primary content because it has a separate depth/material model and unreliable scaling constraints. Canvas textures may summarize ambient instruments but never duplicate the full transcript. Three WebGPU remains an experimental qualification path, not a second baseline renderer.

## Process boundary

```text
React renderer
  -> typed context-isolated IPC
Electron main
  -> Codex app-server adapter
       -> short-lived stdio child for discovery/read
       -> owned-turn connection for explicit follow-up/steer
  -> Hook relay
       -> transient local Unix socket while app is open
       -> explicit response waiters for supported pending actions
  -> Hook installer and Doctor
       -> merge Control Room entries in ~/.codex/hooks.json
       -> inspect trust through app-server hooks/list
  -> Process observer
       -> bounded metadata, never credentials or private command output
  -> Voice evidence follower
       -> bounded read-only Codex-owned local evidence
  -> PreferencesStore
       -> one small application-owned JSON file
```

The renderer receives no arbitrary filesystem, shell, socket, credential, or raw JSON-RPC access. The preload exposes only typed product operations.

## Observation sources

The in-memory session graph accepts narrow, provenance-bearing inputs:

1. `thread/list` and `thread/read` for durable provider identity and transcript.
2. Supported Codex hooks for lifecycle, turn identity, subagent identity, tool boundaries, and pending decisions.
3. Local process observation for installation and process continuity, never as proof of agent state.
4. Bounded Codex-owned voice transcript evidence.
5. An app-owned app-server turn for exact notifications and response handles while that turn is active.

Each fact stores `source`, `observedAt`, and relevant provider identifiers. Reducers are idempotent because hooks and persisted sources can be replayed, delayed, or observed out of order. A late subagent event cannot resurrect a completed task. Process existence cannot convert an idle task to working.

No transcript content, hook event history, session graph, approval, or draft is persisted. Preferences store only display choices and selected stable IDs.

## Hook integration

Current Codex exposes eleven supported hook events:

`PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`, `PostCompact`, `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `SubagentStart`, `SubagentStop`, and `Stop`.

Doctor installs one tagged Control Room command handler per event. The installer:

- preserves every non-Control Room hook and unknown field;
- repairs only tagged Control Room entries;
- writes atomically with restrictive permissions;
- never changes Codex feature or analytics configuration;
- leaves hook trust for the user to review in Codex;
- removes only Control Room entries on uninstall.

The command posts stdin to a Unix-domain socket owned by the running app. Noninteractive lifecycle events receive an immediate success response. `PermissionRequest` may wait for a bounded explicit user decision. If the app is absent, the socket is unavailable, or the wait expires, the hook emits no decision and normal Codex handling continues.

The relay limits body size, validates event names and identifiers, removes unnecessary large payloads, and keeps only the latest bounded task state in memory. The socket directory and socket are user-only. There is no TCP listener or background daemon.

## Safe control

Thread discovery, transcript reading, and Doctor checks use initialized app-server processes that close after a short idle timeout.

An ambient Codex Desktop task remains view-only because its private stdio child does not expose a transferable writer lease. The installed Codex build can let a second process resume the same thread while the first process still reports it active, so `thread/resume` cannot be used as an ownership probe. A durable Desktop task becomes eligible for takeover only after process observation confirms Desktop has exited and the user explicitly confirms the handoff. The explicit user action then:

1. starts a new initialized app-server connection;
2. calls `thread/resume` for the exact provider task ID;
3. calls `turn/start` with the staged text;
4. records the returned turn ID as Control Room-owned;
5. streams events into the same session graph;
6. allows `turn/steer` only with that exact active turn ID;
7. closes the connection after completion and a short grace period.

Control Room never cold-resumes a task merely because its UUID exists. Pending action responses require the exact live hook or app-server response handle. Every dispatch originates from an explicit user action.

## Spatial renderer

`WorldModel` is the renderer-facing projection of real project and task state. `compileWorldLayout(model)` deterministically produces:

- a bounded ten-project overview with non-overlapping sites across two depth rows;
- stable project hearths, root crowns, local descendant shoots, and separate project and lineage arcs;
- continuous terrain and authored clearings;
- vegetation patches and sightline exclusions;
- world panel anchors and physical chassis;
- camera focus targets and shadow focus regions;
- state signal attributes.

Pairwise separation is enforced in the layout contract. Selection and lifecycle updates modify instance attributes and signals without moving stable project sites.

Application preferences can add a bounded local translation and uniform scale to each authored panel anchor. The adjusted anchor remains the sole input to both the WebGL chassis and DOM projection. Pointer movement is transient, persists only on pointer-up, and is disabled when the surface must use compact docked mode.

The world renderer is decomposed into terrain, meadow, canopy garden, state signal garden, atmosphere, sun/shadow rig, camera director, and panel bridge. Vegetation materials share one world-space wind function. Animated shadow casters use a matching depth material. Grass receives but does not cast shadows. The balanced profile renders 10,000 instanced nine-blade meadow tufts; detailed renders 16,500, remote 4,600, and low 1,800.

Camera input is deliberate. Empty-world drag supplies bounded yaw and pitch; wheel supplies a shallow dolly; focus changes use a short interruptible authored transition; the camera settles completely. DOM interaction disables world input. Reduced Motion freezes wind and signals, snaps focus, and keeps the selected geometry quality.

## UI compositing

Primary text remains real DOM. Each world surface has a shallow WebGL chassis with a visible rim and thickness. The panel bridge projects all four world-space corners and solves a guarded CSS `matrix3d` homography, so orbit, arrangement, chassis, and interactive DOM share the same perspective. Essential content uses whole-surface visibility: if it cannot remain readable or unoccluded, the same DOM node enters an explicit docked mode while its chassis remains visible in the world.

Task instruments also expose bounded projected hit regions. Hover, focus, or an explicit click reveals a temporary semantic identity surface with project, task state, attention reason, and source age. The WebGL instrument remains the spatial source; the DOM layer supplies accessible identity and interaction.

Interaction arbitration has four modes: `world`, `panel`, `composer`, and `modal`. Wheel, pointer capture, focus, and keyboard events belong to exactly one mode. A transcript scroll never also changes the camera.

## Rendering budget

Quality profiles cap DPR, drawing-buffer pixels, terrain resolution, vegetation instances, shadow size, and animation cadence. The remote profile targets stable 30 Hz, limits the drawing buffer to roughly 2.1 megapixels, removes expensive volumetric work, and retains native-resolution DOM text. The normal profile targets 60 Hz with a roughly 3 megapixel buffer cap.

Performance acceptance uses delivered frame intervals plus GPU timing where available and Electron tracing for main-thread work. A warm ten-minute run and actual Electron renderer are required. Browser fixture screenshots remain layout evidence only.

## Security and privacy

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- Restrictive Content Security Policy and trusted IPC sender checks.
- No transcript or hook persistence.
- No credentials, `auth.json`, analytics enablement, telemetry, remote service, TCP listener, daemon, or database.
- No mutation of Codex transcripts, rollout files, state stores, or session identity.
- All hook and app-server operations are capability-scoped, bounded, explicit, and locally observable in Doctor.

# Architecture

## Stack decision

The first production path uses:

- Electron for a predictable Chromium renderer and a narrow Node main-process bridge.
- React 19 for the application UI.
- Three WebGL through React Three Fiber for the world.
- Application-owned DOM projection and accessibility over the Three scene.
- `@shadcn/react` Message Scroller for transcript anchoring and streaming behavior.
- TypeScript and Vite through electron-vite.

Three's WebGPU renderer remains an explicit later qualification path. Its current custom material and post-processing contract is different enough that using it now would add a second shader architecture. Tauri plus Babylon was evaluated and remains viable for a future shell, but it adds a Rust and WebKit acceptance matrix without solving the DOM/GPU compositing boundary.

## Process boundary

```text
React renderer
  -> narrow context-isolated IPC
Electron main
  -> CodexAdapter
      -> explicit installed codex app-server child over JSONL stdio
  -> VoiceRolloutFollower
      -> read-only bounded JSONL following
  -> PreferencesStore
      -> one small application-owned JSON file
```

The renderer never receives arbitrary filesystem access, shell access, raw app-server methods, or credential data. The preload exposes only typed operations.

## Codex truth model

The adapter resolves one executable explicitly, preferring the Codex binary bundled with `/Applications/ChatGPT.app` and falling back to a binary discovered on `PATH`. It records the selected version and does not assume `PATH` matches the desktop bundle.

Each connection performs the required `initialize` request and `initialized` notification. The connection is created on demand and closed after a short idle window. A later read starts and initializes a fresh process.

V1 exposes only:

- `thread/list`
- `thread/read`
- `thread/loaded/list`

Resume, send, steer, interrupt, destructive, configuration, archive, delete, shell-command, approval, and filesystem methods are not exposed. The installed protocol provides no cross-process ownership lease for desktop-owned threads, so steering hands off to the exact task in Codex.

A separate app-server cannot observe the desktop app's private in-memory status. Persisted threads therefore arrive as `notLoaded` and are labelled **Unavailable**, not **Quiet** or **Working**. Rollout modification times are freshness evidence only, never execution state.

## In-memory read model

`CodexProjection` normalizes protocol objects into:

```ts
type ProjectView = {
  id: string
  name: string
  path: string | null
  threads: ThreadSummary[]
}

type ThreadSummary = {
  id: string
  title: string
  projectId: string
  updatedAt: number
  authority: "persisted" | "adapter-live" | "rollout-evidence"
  activity: "working" | "quiet" | "unavailable" | "failed"
  attention: "needs-you" | "none"
  reason: string
}
```

It is rebuilt after reconnect and never persisted. App-owned acknowledgement and layout preferences refer to stable thread IDs but do not duplicate thread content.

## Voice rollout follower

The follower is a bounded fallback for the user's requested desktop voice view. It does not mutate sessions and does not attempt to become a live voice protocol.

- Discover only a small set of most-recent rollout files under the configured Codex home.
- Read an initial bounded tail, then follow appended complete lines.
- Tolerate malformed and partial JSONL records.
- Select at most one recent rollout with `turn_context.payload.realtime_active === true`.
- Emit only normal user and assistant message records plus source freshness.
- Drop all content from memory when the source changes or the feature is disabled.
- Never copy, index, cache, or persist transcript content.

If no reliable active evidence exists, the voice plane says **Voice state is only available in Codex**.

## World renderer

One `WebGLRenderer`, one active scene root, and one authored camera rig are shared by all focus states.

- `WorldScene`: terrain, water, foliage, light rig, fog, and anchors.
- `WorldMaterials`: terrain, wind, water, sky, and atmosphere shaders.
- `DayCycle`: UTC instant plus IANA timezone plus optional static override into one continuous phase.
- `CameraRig`: overview, project, and voice anchors plus bounded pointer look.
- `PanelBridge`: real DOM panels aligned to matching WebGL backplates that cast and receive shadows.
- `QualityController`: DPR cap, shadow resolution, foliage density, animation rate, and remote mode.
- `FrameMetrics`: frame percentiles and Three renderer counters for debug builds.

Real HTML is not part of the WebGL depth buffer. Backplates create plausible shadows and whole-panel occlusion, but per-pixel world/DOM intersection is not claimed. Essential transcript UI stays visually front-facing and unoccluded.

## Initial rendering budget

- 60 Hz target with p95 frame at or below 16.7 ms.
- Drawing buffer capped near 3.7 megapixels and DPR at 1.5.
- Fewer than 80 normal draw calls, 120 hard gate.
- Fewer than 300k visible triangles at baseline quality.
- One shadowed directional light and a 1024 square shadow map.
- No baseline SSAO, SSR, depth of field, volumetric raymarching, or full-screen noise.
- Stable 30 Hz remote mode if 60 Hz cannot hold.

## Security and privacy

- `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`.
- A restrictive Content Security Policy.
- No renderer-side path access.
- No transcript persistence, telemetry, network service, daemon, or listener.
- No non-loopback app-server transport.
- No raw private transcript content in logs or error reports.

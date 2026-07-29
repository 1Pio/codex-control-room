# Codex Control Room

Codex Control Room is a calm, spatial companion for the existing Codex desktop app. It turns real Codex projects, tasks, turns, subagents, attention, and recent voice transcript evidence into one code-generated Wind Garden without becoming another agent harness.

Codex remains authoritative for task identity, history, execution, and transcripts. Control Room adds a project-grouped attention surface, supported lifecycle hooks, a narrowly scoped Settings Doctor, readable task instruments, and a guarded response channel when the exact task has a safe live handle.

## What it does

- Discovers up to 5,000 stored Codex tasks through the installed app server and reports when the result is truncated.
- Groups tasks by project, preserves sourced freshness, and shows attention only for a concrete reason.
- Observes the eleven currently supported Codex lifecycle hooks through a local user-only socket while the app is running.
- Displays full task transcripts, a bounded activity timeline, subagent relationships, and recent live-voice transcript evidence.
- Answers an ambient permission request only after an explicit choice and only when the exact input is available.
- Lets a user continue or steer a task only after Control Room owns the exact app-server task and turn.
- Lets the user move and resize the active physical panel, with the chassis and interactive DOM sharing one persisted world anchor.
- Reveals project, task state, attention reason, and source age directly from a spatial task instrument.
- Renders a procedural day, twilight, and night world with rolling terrain, a dense wind-deformed meadow, compact shader clouds, animated trees, real depth, shadows, and deliberate drag-to-look controls.
- Places the bounded project working set into non-overlapping hearth sites, with large root crowns, small local subagent shoots, and separate project and lineage arcs.

## Safety and authority

Normal Codex Desktop tasks are view-only. A stored provider ID is not an ownership lease in the currently bundled Codex version. Continuing an existing task from Control Room therefore requires all of the following:

1. ChatGPT Desktop is observed closed twice.
2. Hooks provide fresh stopped-task evidence for the exact root task.
3. Settings Doctor confirms the integration is current and trusted.
4. The user explicitly confirms that Desktop is closed and the task is stopped.
5. A dedicated app-server connection resumes that exact task as idle and starts one turn.

Steering and pending responses then require the exact in-memory task, turn, connection generation, and response handle. A lost connection ends ownership. Control Room never interrupts a Desktop-owned task, auto-approves an action, changes Codex analytics or feature flags, reads credentials, writes transcripts, starts a daemon, or maintains a shadow database.

`turn/start` is treated as a transport obligation before its response arrives. Bounded server requests that arrive during that provisional window remain hidden until the returned task and turn identities match exactly. A second fail-closed Desktop process observation runs after resume and immediately before input submission. Quit remains blocked during provisional start, active ownership, and any lost state whose transport is still carrying response obligations.

Settings Doctor installs, repairs, and uninstalls only tagged Control Room entries in `~/.codex/hooks.json`. It preserves other handlers and keeps local file integrity, runtime hook trust, relay health, process observation, and task discovery as separate checks. Codex still asks the user to review new command-hook hashes through `/hooks`.

## Development

Requirements: macOS, Node 24 or newer, and pnpm.

```bash
pnpm install
pnpm dev
```

The real Electron app uses local Codex data. The synthetic fixture keeps private task content out of visual-test screenshots:

```bash
pnpm dev:fixture
pnpm test:visual
```

Run `pnpm typecheck`, `pnpm test`, and `pnpm build` for the normal verification pass. `pnpm package` creates an unpacked macOS application under `release/`.

`pnpm test:electron` launches the real Electron entry and verifies local Codex discovery plus Doctor without printing private task content. Hook installation remains an explicit Doctor action.

Browser fixtures, unit tests, builds, and packaging are not Vision Pro acceptance. Mac Virtual Display still requires a hardware pass for readability, pointer feel, compression, latency, and comfort.

See [docs/PRODUCT.md](docs/PRODUCT.md) for the experience contract and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the source, ownership, hook, IPC, and rendering boundaries.

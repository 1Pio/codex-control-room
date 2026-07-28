# Codex Control Room

A calm, spatial companion for the existing Codex desktop app.

Codex remains authoritative for threads, history, execution, approvals, and live voice. Control Room adds a project-grouped attention view, a readable transcript plane, a higher recent-voice transcript plane when rollout evidence is available, and a code-generated 3D world that follows the user's chosen civil time.

## Product boundary

- Read persisted Codex threads through the installed `codex app-server`.
- Keep projections in memory. Store only display preferences locally.
- Use a short-lived app-server connection and never write to Codex rollout files or databases directly.
- Start live voice in Codex, not in Control Room.
- Never infer desktop-owned live state from file activity.
- Keep complex prompting, attachments, goals, approvals, and review workflows in Codex.

The current Codex protocol cannot attach a second client to the desktop app's private active connection. Control Room therefore distinguishes persisted history from adapter-owned live state and marks unavailable live truth explicitly.

## Development

Requirements: macOS, Node 24 or newer, and pnpm.

```bash
pnpm install
pnpm dev
```

`pnpm dev` launches the local Electron app and reads Codex through the bundled app-server on demand. It does not start a daemon or write to Codex threads or rollout files.

The synthetic visual fixture keeps private task content out of screenshots:

```bash
pnpm dev:fixture
pnpm test:visual
```

Run `pnpm typecheck`, `pnpm test`, and `pnpm build` for the normal verification pass. `pnpm package` creates an unpacked macOS application under `release/`.

## Current interaction boundary

The current build is a read-only companion for existing Codex tasks. It can discover, group, read, and deep-link to them. Steering, attachments, approvals, goals, and voice-session control stay in Codex. Recent voice transcript evidence is followed from rollout JSONL only while evidence indicates an open realtime conversation; it is labelled as evidence, never as microphone or live transport state.

The product and technical boundaries are documented in [docs/PRODUCT.md](docs/PRODUCT.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

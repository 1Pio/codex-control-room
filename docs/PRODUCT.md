# Product contract

Codex Control Room is a calm, spatial companion for Codex. It answers four questions without pretending to own state that belongs to Codex:

1. What is Codex doing now?
2. What needs a decision from me?
3. Which project, task, turn, or subagent produced that state?
4. What can this exact task safely do from here?

Codex remains authoritative for durable task identity, history, execution, and transcript content. Control Room observes supported lifecycle hooks, reads through the installed Codex app server, follows narrowly scoped local evidence, and opens a response channel only after the user chooses an action.

## One continuous Live Room

There are no separate overview, task, and voice worlds. The bounded current project set occupies stable, non-overlapping hearth sites across two shallow depth rows. Root tasks orbit their project hearth; subagents branch locally from the correct root. Selecting a task brings its existing instrument into a central reading layer while sibling projects and tasks remain visible in peripheral depth.

Spatial position carries a small, stable vocabulary:

- Horizontal position is project identity.
- Local position is task identity and parent-child structure.
- A low hearth and warm root arcs define one project territory.
- A tall six-fin crown denotes a root task; small shoots and pale local arcs denote descendants.
- Protrusion toward the observer is verified attention.
- Recession is verified quiet or historical state.
- Height and restrained motion communicate a sourced lifecycle state.
- Shape, text, and icon repeat every color signal.

Tasks never move between projects when their state changes. Reordering is explicit. Subagents remain attached to their parent task and expand locally.

## Truth and attention

Lifecycle, attention, freshness, and capability are separate facts. The room must not infer working, waiting, listening, or steerability from elapsed time, file activity, process existence, title similarity, or a working directory alone.

Every visible state includes its source and observation time. Unsupported facts are omitted. Stale facts remain visible with their age. A partial source failure preserves the last good view and names the unavailable source.

Attention exists only for a specific sourced reason, such as a permission request, user-input request, failed turn, or explicit question. A task rises once within its stable bay, receives a coral edge and a text reason, then becomes still. “Next attention” moves focus without creating duplicate inbox cards.

## Task focus

A selected task unfolds into one physical instrument with three readable regions:

- Transcript: user and agent messages with stable reading position.
- Activity timeline: turns, sourced tool activity, lifecycle changes, subagents, and failures.
- Action shelf: only the operations supported by this exact task.

The readable surface is real, accessible DOM aligned with a world-rendered chassis that has thickness, material, occlusion, and a real shadow. Required text is never partially hidden behind world geometry. The same semantic surface can dock to the viewport at compact sizes, high text scale, or when reliable editing requires it. Docking is explicit, not a CSS breakpoint pretending to be a world transform.

## Capability contract

Capabilities are computed per task and always include an explanation.

- Ambient active Codex Desktop tasks are observable but cannot be seized by another app-server process.
- A durable provider ID is necessary but is not an ownership lease in the currently installed Codex build.
- A Desktop-owned task may accept a Control Room follow-up only after Codex Desktop has fully exited and the user explicitly confirms takeover. A supported future writer lock may replace that manual boundary once locally verified.
- A guarded follow-up uses a dedicated `thread/resume` and `turn/start` connection that remains alive only for the turn it owns.
- Steering is available only while Control Room owns the exact active turn and has its turn ID.
- Permission and question responses require a live response handle and an explicit user choice.
- View-only tasks retain transcript, timeline, source, freshness, and “Open in Codex”.

No action is sent on hover, selection, voice staging, timeout, or inferred intent. The app does not interrupt a task unless a future, separately designed stop action is both supported and explicitly chosen.

## Voice layer

Codex Live Voice starts and stops in Codex. Control Room has no microphone, mute, wake word, or fake waveform.

One camera-near voice layer persists across the room. It shows the exact source task when known, the latest user and assistant transcript evidence, its authority, and its age. A tether points back to the source instrument. Rollout or continuity-file evidence is labelled “recent transcript evidence”, never “listening” or “speaking”.

Dictation may fill an available composer because macOS and Codex own dictation outside this app. Voice can stage text, but sending, approving, denying, or interrupting still requires a deliberate final action.

## Input

Mouse and trackpad:

- Click a task instrument to select it. Double-click or Enter focuses it.
- Drag empty world to look around a bounded project-field pivot.
- Wheel over the world performs a shallow dolly. Wheel over a transcript scrolls only the transcript.
- Pointer movement by itself never moves the camera.
- Escape cancels an active world gesture before stepping out of task focus.

Keyboard:

- `H` / `L`: previous or next project.
- `J` / `K`: previous or next task.
- `N`: next verified attention item.
- `Enter`: focus the selected task.
- `Escape`: close transient UI, then step back.
- `Command K`: search tasks and actions.
- `O`: open the exact task in Codex.
- `V`: reveal or hide recent voice evidence.
- `A`: enter or leave Arrange mode for the active physical panel.
- In Arrange mode, arrows nudge, `[` and `]` resize, Backspace resets, and pointer-up persists the bounded placement.
- `Command Enter`: send only when a valid action channel is visible.
- `Option` + arrow: bounded world look. `0`: reset view.

World input is disabled while a panel, composer, dialog, or scroll area owns interaction. Reduced Motion freezes ambient motion and replaces spatial transitions with immediate state changes or a short opacity fade.

## Visual world

The first world is an original Wind Garden, generated in code:

- continuous rolling terrain, not terraced blocks;
- dense opaque instanced meadow tufts with coherent wind deformation and explicit detailed, balanced, remote, and low budgets;
- tree canopies using the same wind field in visible and shadow passes;
- immediate instrument sockets and non-overlapping project hearths rather than broad bare clearings;
- atmospheric sky, compact depth-separated shader clouds, distance haze, warm directional sun, cool ambient fill, and long twilight shadows;
- restrained world signals driven by real task state;
- no imported object models, glitter fields, generic purple nebulae, or ornamental control-room machinery.

The reference film contributes its lighting, atmosphere, material softness, vegetation density, wind coherence, and sense of continuous scale. Its scene content and source code are not copied.

## Doctor and privacy

Settings Doctor reports each integration independently: Codex binary/version, app-server initialization, hooks file, Control Room hook entries, hook trust, relay reachability, process observation, thread discovery, voice evidence, and writable app preferences.

Hook setup merges only tagged Control Room entries into `~/.codex/hooks.json` and preserves all other hooks. Trust remains a user-reviewed Codex decision. Repair and uninstall touch only Control Room entries.

Control Room never enables provider analytics, changes Codex feature flags, adds credentials, reads `auth.json`, writes Codex transcripts, or runs a daemon. Transcript and hook projections remain bounded and in memory. Connections close after a short idle grace.

## Acceptance boundaries

- Real Codex projects and tasks appear in the normal app. Fixture data is visual-test input only.
- A user can identify the most important sourced attention reason within three seconds.
- Every task states whether it is observable, resumable, steerable, answerable, stale, or view-only, and why.
- Drag look, shallow dolly, reset, focus, scroll arbitration, keyboard focus, and reduced motion all work without camera drift.
- Panel drag, resize, keyboard nudge, reset, persistence, and compact-mode refusal preserve exact chassis and DOM alignment.
- Every visible task instrument can reveal its project, task state, attention reason, and source age without permanently covering the landscape in labels.
- Body text is at least 16 CSS pixels at default scale and remains usable at 200 percent text scale.
- Required controls remain reachable at 750 by 470, 1500 by 940, and ultrawide aspect ratios.
- The world holds 60 Hz locally where the chosen quality profile permits and offers an explicit 30 Hz remote-display profile with a capped drawing buffer.
- Passing browser screenshots, unit tests, or a packaged build is not proof of Vision Pro acceptance. Mac Virtual Display still requires a real hardware pass for readability, pointer feel, compression, latency, and comfort.

# Product contract

Control Room should answer three questions within a glance:

1. What needs me?
2. Which project and task is it in?
3. Which task has the most recent voice transcript evidence?

It complements Codex. It is not a replacement harness.

## Spatial information model

One coherent world has three deterministic focus states:

- **Overview:** project groups form the stable attention landscape.
- **Project focus:** one project opens without removing surrounding context; the selected thread gains a readable transcript plane.
- **Voice focus:** one recent, evidence-backed voice transcript rises above a compact source-task card.

There is no walking, flying, orbiting, avatar, or free camera. Pointer movement supplies only a small bounded look offset. Keyboard selection moves focus through authored camera anchors. Reduced Motion replaces spatial transitions and ambient movement with immediate state changes.

## Smart inbox

Project identity comes from the thread working directory and repository metadata. Title similarity is never enough. Ambiguous threads remain under **Ungrouped**.

Attention and activity are separate:

| State | Meaning | Visual treatment |
| --- | --- | --- |
| Needs you | Explicit approval or user input is required | Coral square, text reason, strongest position |
| Failed | The latest turn or adapter failed | Coral diamond, text reason |
| Working | This adapter owns an active turn | Amber circle, one slow pulse |
| Quiet | No known active work | Celadon ring, no motion |
| Unavailable | Desktop-owned live truth cannot be observed | Hollow dash, freshness explanation |

Status is never encoded by color alone. Placement stays stable while the user is reading. State changes update text and counters immediately, but reordering waits until focus changes or the user refreshes.

## Voice plane

Codex Live Voice is started and controlled in Codex through the user's global shortcut. Control Room has no microphone, mute, start, stop, or voice-session controls.

When a rollout provides recent `realtime_active` evidence, Control Room may follow that rollout read-only and present completed user and assistant transcript messages. This is recent transcript evidence, not proof that voice remains active. The UI labels the source and age from the rollout modification time. It must not claim listening, speaking, or live delta state unless an owned app-server connection provides those notifications.

The voice plane uses large type, short line lengths, and at most the latest exchange. Full history remains in the thread transcript or Codex.

## Thread plane and handoff

The thread plane uses shadcn's current Message Scroller foundation with real DOM text. It supports selection, copying, keyboard scrolling, streaming follow behavior, and jump-to-latest.

Control Room does not compose or send into desktop-owned threads. The installed Codex protocol exposes no cross-process ownership lease, so `/` opens search and commands, while `O` opens the exact selected task in Codex for steering. Attachments, model selection, goals, approvals, and rich editing stay in Codex.

## Keyboard map

- `J` / `K` or arrows: move between tasks
- `H` / `L` or left/right: move between projects
- `Enter`: focus the selection
- `Escape`: step back one focus level
- `/`: search tasks and commands
- `O`: open the selected task in Codex
- `Command K`: search and commands
- `R`: refresh persisted Codex state
- `1`: overview
- `2`: project/thread focus
- `3`: voice focus when available

Single-key shortcuts do nothing while a text field is focused. Every pointer action has a keyboard equivalent and visible focus.

## Visual language

The reference video contributed techniques, not scene content: warm directional light, cool ambient fill, long soft shadows, coherent wind deformation, atmospheric desaturation, one restrained moving accent, and slow continuous camera motion.

The world is an original terraced basin built entirely from code. It uses faceted terrain, instanced foliage, a shader-driven water ribbon, and sparse atmospheric motion. There are no imported 3D models, glitter fields, generic purple gradients, decorative agents, or fake control-room jargon.

Generated design images are exploratory composition studies only. They are not implementation specifications or content truth.

## Acceptance boundaries

- A user can identify the highest-priority project and reason within three seconds.
- A user can always tell whether a status is live, persisted, stale, or unavailable.
- The selected thread remains readable at normal Mac distance and in Mac Virtual Display.
- The app remains fully usable at 200% text scaling and with Reduce Motion, Increase Contrast, and Reduce Transparency.
- Local smoothness is not proof of Vision Pro remote-display smoothness. The real route needs separate acceptance.

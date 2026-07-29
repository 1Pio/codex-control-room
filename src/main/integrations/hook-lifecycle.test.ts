import { describe, expect, it } from 'vitest'

import { HookLifecycleStore } from './hook-lifecycle'

describe('HookLifecycleStore', () => {
  it('is idempotent and refuses to reopen a stopped turn from late events', () => {
    const store = new HookLifecycleStore({ freshnessMs: 5_000, maxSessions: 2 })
    const prompt = {
      session_id: 'session-1',
      turn_id: 'turn-1',
      hook_event_name: 'UserPromptSubmit',
      prompt: 'Build it',
    }
    const stop = {
      session_id: 'session-1',
      turn_id: 'turn-1',
      hook_event_name: 'Stop',
      last_assistant_message: 'Done',
    }

    expect(store.ingest(prompt, 1_000).kind).toBe('applied')
    expect(store.ingest(prompt, 1_001).kind).toBe('replay')
    expect(store.ingest(stop, 1_100).kind).toBe('applied')
    expect(
      store.ingest(
        {
          session_id: 'session-1',
          turn_id: 'turn-1',
          hook_event_name: 'PostToolUse',
          tool_name: 'Bash',
          tool_use_id: 'tool-1',
          tool_response: 'late',
        },
        1_200,
      ).kind,
    ).toBe('late')

    expect(store.get('session-1', 1_200)).toMatchObject({
      lifecycle: 'idle',
      activeTurnId: null,
      lastStoppedTurnId: 'turn-1',
      stopEvidence: {
        event: 'Stop',
        turnId: 'turn-1',
        observedAt: 1_100,
        fresh: true,
      },
      provenance: {
        source: 'codex-hook-relay',
        trust: 'unverified',
        observedAt: 1_100,
      },
    })

    expect(
      store.ingest(
        {
          session_id: 'session-1',
          turn_id: 'turn-2',
          hook_event_name: 'UserPromptSubmit',
          prompt: 'One more thing',
        },
        1_300,
      ).kind,
    ).toBe('applied')
    expect(store.get('session-1', 1_300)).toMatchObject({
      lifecycle: 'working',
      activeTurnId: 'turn-2',
      stopEvidence: null,
    })
  })

  it('bounds sessions and exposes PermissionRequest as an explicit pending action', () => {
    const store = new HookLifecycleStore({ freshnessMs: 5_000, maxSessions: 1 })
    const result = store.ingest(
      {
        session_id: 'session-1',
        turn_id: 'turn-1',
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'pwd' },
      },
      2_000,
    )
    expect(result).toMatchObject({ kind: 'applied', pendingActionId: expect.any(String) })
    expect(store.get('session-1', 2_000)).toMatchObject({
      lifecycle: 'working',
      attention: 'needs-you',
      pendingActions: [
        {
          kind: 'permission',
          toolName: 'Bash',
          observedAt: 2_000,
        },
      ],
    })

    store.ingest(
      { session_id: 'session-2', hook_event_name: 'SessionStart', source: 'startup' },
      2_100,
    )
    expect(store.get('session-1', 2_100)).toBeNull()
  })
})

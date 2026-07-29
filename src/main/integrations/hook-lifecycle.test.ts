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
        cwd: '/workspace',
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

  it('never makes absent, undefined, malformed, or unknown tool input allow-eligible', () => {
    const store = new HookLifecycleStore()
    const cases = [
      { tool_name: 'Bash' },
      { tool_name: 'Bash', tool_input: undefined },
      { tool_name: 'Bash', tool_input: { command: '' } },
      { tool_name: 'Unknown Tool!', tool_input: { command: 'pwd' } },
    ]
    for (const [index, fields] of cases.entries()) {
      const result = store.ingest(
        {
          session_id: `session-${index}`,
          turn_id: `turn-${index}`,
          hook_event_name: 'PermissionRequest',
          ...fields,
        },
        3_000 + index,
        `occurrence-${index}`,
      )
      expect(result.kind).toBe('applied')
      expect(store.get(`session-${index}`, 3_000 + index)?.pendingActions[0]).toMatchObject({
        allowEligible: false,
      })
    }

    store.setTrustedConfigRevision('revision-1')
    store.ingest(
      {
        session_id: 'session-no-cwd',
        turn_id: 'turn-no-cwd',
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'pwd' },
      },
      3_900,
      'occurrence-no-cwd',
    )
    expect(store.get('session-no-cwd', 3_900)?.pendingActions[0]).toMatchObject({
      cwd: null,
      inputComplete: true,
      allowEligible: false,
    })
    store.ingest(
      {
        session_id: 'session-valid',
        turn_id: 'turn-valid',
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        cwd: '/workspace',
        tool_input: { command: 'pwd' },
      },
      4_000,
      'occurrence-valid',
    )
    expect(store.get('session-valid', 4_000)?.pendingActions[0]).toMatchObject({
      inputSummary: '{"command":"pwd"}',
      cwd: '/workspace',
      inputComplete: true,
      allowEligible: true,
      configRevision: 'revision-1',
    })
  })

  it('keeps parent and subagent terminal state truthful after late subagent events', () => {
    const store = new HookLifecycleStore()
    store.ingest(
      {
        session_id: 'session-1',
        turn_id: 'turn-1',
        hook_event_name: 'SubagentStart',
        agent_id: 'agent-1',
        agent_type: 'explorer',
      },
      5_000,
    )
    store.ingest(
      { session_id: 'session-1', turn_id: 'turn-1', hook_event_name: 'Stop' },
      5_100,
    )
    expect(store.get('session-1')).toMatchObject({
      lifecycle: 'idle',
      subagents: [{ agentId: 'agent-1', lifecycle: 'stopped', observedAt: 5_100 }],
    })

    expect(
      store.ingest(
        {
          session_id: 'session-1',
          turn_id: 'turn-late',
          hook_event_name: 'SubagentStart',
          agent_id: 'agent-late',
          agent_type: 'worker',
        },
        5_200,
      ).kind,
    ).toBe('late')
    expect(store.get('session-1')).toMatchObject({
      lifecycle: 'idle',
      subagents: [{ agentId: 'agent-1', lifecycle: 'stopped' }],
    })

    store.ingest({ session_id: 'session-1', hook_event_name: 'SessionEnd' }, 5_300)
    expect(
      store.ingest(
        {
          session_id: 'session-1',
          turn_id: 'turn-after-end',
          hook_event_name: 'SubagentStart',
          agent_id: 'agent-after-end',
        },
        5_400,
      ).kind,
    ).toBe('late')
    expect(store.get('session-1')).toMatchObject({
      lifecycle: 'ended',
      subagents: [{ agentId: 'agent-1', lifecycle: 'stopped' }],
    })
  })

  it('preserves fresh exact Stop evidence across benign SessionEnd', () => {
    const store = new HookLifecycleStore({ freshnessMs: 5_000 })
    store.setTrustedConfigRevision('revision-1')
    store.ingest(
      { session_id: 'session-1', turn_id: 'turn-stopped', hook_event_name: 'Stop' },
      6_000,
    )
    store.ingest(
      { session_id: 'session-1', turn_id: 'shutdown-turn', hook_event_name: 'SessionEnd' },
      6_100,
    )

    expect(store.get('session-1', 6_100)).toMatchObject({
      lifecycle: 'ended',
      lastEvent: 'SessionEnd',
      lastStoppedTurnId: 'turn-stopped',
      stopEvidence: {
        turnId: 'turn-stopped',
        observedAt: 6_000,
        fresh: true,
      },
      shutdownEvidence: {
        stopTurnId: 'turn-stopped',
        stopObservedAt: 6_000,
        sessionEndObservedAt: 6_100,
        configRevision: 'revision-1',
      },
      provenance: {
        configRevision: 'revision-1',
        controlEligible: true,
      },
    })
  })

  it('clears pre-trust evidence when a trusted config revision becomes current', () => {
    const store = new HookLifecycleStore()
    store.ingest(
      { session_id: 'session-1', turn_id: 'turn-old', hook_event_name: 'Stop' },
      7_000,
    )
    expect(store.get('session-1', 7_000)?.provenance.controlEligible).toBe(false)

    store.setTrustedConfigRevision('revision-ready')
    expect(store.get('session-1', 7_000)).toBeNull()
    store.ingest(
      { session_id: 'session-1', turn_id: 'turn-new', hook_event_name: 'Stop' },
      7_100,
    )
    expect(store.get('session-1', 7_100)).toMatchObject({
      lastStoppedTurnId: 'turn-new',
      provenance: {
        configRevision: 'revision-ready',
        controlEligible: true,
      },
    })

    store.setTrustedConfigRevision(null)
    expect(store.get('session-1', 7_100)).toBeNull()
  })

  it('never uses a descendant Stop as root shutdown evidence', () => {
    const store = new HookLifecycleStore({ freshnessMs: 5_000 })
    store.setTrustedConfigRevision('revision-1')
    store.ingest(
      {
        session_id: 'root-thread',
        turn_id: 'child-turn',
        hook_event_name: 'SubagentStart',
        agent_id: 'child-thread',
      },
      8_000,
    )
    store.ingest(
      {
        session_id: 'root-thread',
        turn_id: 'child-turn',
        hook_event_name: 'Stop',
        agent_id: 'child-thread',
      },
      8_100,
    )
    store.ingest(
      { session_id: 'root-thread', turn_id: 'shutdown-turn', hook_event_name: 'SessionEnd' },
      8_200,
    )
    expect(store.get('root-thread', 8_200)).toMatchObject({
      lifecycle: 'ended',
      lastStoppedTurnId: null,
      stopEvidence: null,
      shutdownEvidence: null,
      subagents: [{ agentId: 'child-thread', lifecycle: 'stopped' }],
    })
  })

  it('attributes descendant permissions exactly and does not clear them on unrelated PostToolUse', () => {
    const store = new HookLifecycleStore()
    store.setTrustedConfigRevision('revision-1')
    const result = store.ingest(
      {
        session_id: 'root-thread',
        turn_id: 'child-turn',
        hook_event_name: 'PermissionRequest',
        agent_id: 'child-thread',
        tool_name: 'Bash',
        cwd: '/workspace',
        tool_input: { command: 'pwd' },
      },
      9_000,
      'child-permission',
    )
    expect(result).toMatchObject({ kind: 'applied', pendingActionId: expect.any(String) })
    store.ingest(
      {
        session_id: 'root-thread',
        turn_id: 'child-turn',
        hook_event_name: 'PostToolUse',
        tool_name: 'Bash',
        tool_use_id: 'different-tool',
      },
      9_100,
    )
    expect(store.get('root-thread', 9_100)).toMatchObject({
      pendingActions: [
        {
          agentId: 'child-thread',
          allowEligible: true,
          configRevision: 'revision-1',
        },
      ],
    })
  })

  it('rejects delayed descendant work after a root Stop even with a different turn id', () => {
    const store = new HookLifecycleStore()
    store.setTrustedConfigRevision('revision-1')
    store.ingest(
      { session_id: 'root-thread', turn_id: 'root-turn', hook_event_name: 'Stop' },
      10_000,
    )
    expect(
      store.ingest(
        {
          session_id: 'root-thread',
          turn_id: 'different-child-turn',
          hook_event_name: 'PermissionRequest',
          agent_id: 'child-thread',
          tool_name: 'Bash',
          tool_input: { command: 'pwd' },
        },
        10_100,
        'late-child-permission',
      ).kind,
    ).toBe('late')
    expect(store.get('root-thread', 10_100)).toMatchObject({
      lifecycle: 'idle',
      attention: 'none',
      pendingActions: [],
      stopEvidence: { turnId: 'root-turn', fresh: true },
    })
  })

  it('rejects malformed root Stop and subagent events before they can create proof', () => {
    const store = new HookLifecycleStore()
    store.setTrustedConfigRevision('revision-1')
    expect(
      store.ingest({ session_id: 'root-thread', hook_event_name: 'Stop' }, 11_000),
    ).toMatchObject({ kind: 'invalid' })
    expect(
      store.ingest(
        { session_id: 'root-thread', turn_id: 'turn-1', hook_event_name: 'SubagentStart' },
        11_100,
      ),
    ).toMatchObject({ kind: 'invalid' })
    store.ingest(
      { session_id: 'root-thread', turn_id: 'shutdown-turn', hook_event_name: 'SessionEnd' },
      11_200,
    )
    expect(store.get('root-thread', 11_200)).toMatchObject({
      lifecycle: 'ended',
      stopEvidence: null,
      shutdownEvidence: null,
      subagents: [],
    })
  })

  it.each([
    ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'pwd' } }],
    ['PermissionRequest', { tool_name: 'Bash', cwd: '/workspace', tool_input: { command: 'pwd' } }],
    ['PostToolUse', { tool_name: 'Bash', tool_use_id: 'tool-1' }],
    ['PreCompact', {}],
    ['PostCompact', {}],
    ['UserPromptSubmit', { prompt: 'Build it' }],
    ['SubagentStart', { agent_id: 'agent-1', agent_type: 'worker' }],
    ['SubagentStop', { agent_id: 'agent-1', agent_type: 'worker' }],
    ['Stop', {}],
  ] as const)(
    'rejects %s without a nonempty turn_id before it creates lifecycle, action, or control evidence',
    (hookEventName, eventFields) => {
      for (const [variant, turnId] of [
        ['missing', undefined],
        ['empty', ''],
      ] as const) {
        const store = new HookLifecycleStore()
        store.setTrustedConfigRevision('revision-1')
        const sessionId = `${hookEventName}-${variant}`
        const payload = {
          session_id: sessionId,
          hook_event_name: hookEventName,
          ...eventFields,
          ...(turnId === undefined ? {} : { turn_id: turnId }),
        }

        expect(store.ingest(payload, 11_500)).toMatchObject({ kind: 'invalid' })
        expect(store.get(sessionId, 11_500)).toBeNull()
        expect(store.list(11_500)).toEqual([])
      }
    },
  )

  it('starts a new lifecycle epoch for an identical root SessionStart after SessionEnd', () => {
    const store = new HookLifecycleStore()
    const sessionStart = {
      session_id: 'root-thread',
      hook_event_name: 'SessionStart',
      source: 'resume',
      cwd: '/workspace',
    }
    expect(store.ingest(sessionStart, 12_000).kind).toBe('applied')
    store.ingest(
      { session_id: 'root-thread', turn_id: 'shutdown-turn', hook_event_name: 'SessionEnd' },
      12_100,
    )
    expect(store.get('root-thread', 12_100)?.lifecycle).toBe('ended')

    expect(store.ingest(sessionStart, 12_200).kind).toBe('applied')
    expect(store.get('root-thread', 12_200)).toMatchObject({
      lifecycle: 'idle',
      lastEvent: 'SessionStart',
      stopEvidence: null,
      shutdownEvidence: null,
    })
  })
})

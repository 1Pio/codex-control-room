import { describe, expect, it } from 'vitest'

import { hookActionTargetsThread } from './hook-attribution'

describe('hookActionTargetsThread', () => {
  it('targets root and exact agent without duplicating actions across forks', () => {
    const root = { id: 'root-thread', sessionId: 'root-thread' }
    const forkOne = { id: 'fork-one', sessionId: 'root-thread' }
    const forkTwo = { id: 'fork-two', sessionId: 'root-thread' }
    const agent = { id: 'agent-thread', sessionId: 'root-thread' }

    expect(hookActionTargetsThread('root-thread', null, root)).toBe(true)
    expect(hookActionTargetsThread('root-thread', null, forkOne)).toBe(false)
    expect(hookActionTargetsThread('root-thread', null, forkTwo)).toBe(false)
    expect(hookActionTargetsThread('root-thread', null, agent)).toBe(false)

    expect(hookActionTargetsThread('root-thread', 'agent-thread', agent)).toBe(true)
    expect(hookActionTargetsThread('root-thread', 'agent-thread', root)).toBe(false)
    expect(hookActionTargetsThread('root-thread', 'agent-thread', forkOne)).toBe(false)
    expect(hookActionTargetsThread('root-thread', 'agent-thread', forkTwo)).toBe(false)
  })
})

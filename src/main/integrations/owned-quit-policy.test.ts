import { describe, expect, it } from 'vitest'

import type { OwnedTurnState } from '../codex'
import { ownedStateBlocksQuit } from './owned-quit-policy'

const base = {
  threadId: 'thread-1',
  turnId: 'turn-1',
  connectionGeneration: 1,
  startedAt: 1_000,
}

describe('ownedStateBlocksQuit', () => {
  it('blocks quit for an active owned turn', () => {
    const state: OwnedTurnState = { state: 'active', ...base }

    expect(ownedStateBlocksQuit(state)).toBe(true)
  })

  it('blocks quit while an owned transport is starting before a turn id exists', () => {
    expect(ownedStateBlocksQuit(null, true)).toBe(true)
    expect(ownedStateBlocksQuit(null, false)).toBe(false)
  })

  it('blocks a lost turn only while its transport remains active', () => {
    const lostWithTransport: OwnedTurnState = {
      state: 'lost',
      ...base,
      reason: 'Desktop reopened',
      transportActive: true,
    }
    const settledLoss: OwnedTurnState = {
      ...lostWithTransport,
      transportActive: false,
    }

    expect(ownedStateBlocksQuit(lostWithTransport)).toBe(true)
    expect(ownedStateBlocksQuit(settledLoss)).toBe(false)
    expect(ownedStateBlocksQuit(null)).toBe(false)
  })
})

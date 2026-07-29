import { describe, expect, it, vi } from 'vitest'

import type { OwnedTurnState } from '../codex'
import { OwnedDesktopGuard } from './owned-desktop-guard'

const activeTurn = (): OwnedTurnState => ({
  state: 'active',
  threadId: 'thread-1',
  turnId: 'turn-1',
  connectionGeneration: 7,
  startedAt: 1_000,
})

describe('OwnedDesktopGuard', () => {
  it('revokes the exact active owned turn when ChatGPT Desktop reopens', async () => {
    let running = false
    const revokeOwnedTurn = vi.fn()
    const guard = new OwnedDesktopGuard({
      intervalMs: 60_000,
      observeDesktopProcess: async () => ({
        state: 'observed',
        running,
        count: running ? 1 : 0,
        observedAt: Date.now(),
      }),
      revokeOwnedTurn,
    })

    guard.setOwnedState(activeTurn())
    await guard.checkNow()
    expect(revokeOwnedTurn).not.toHaveBeenCalled()

    running = true
    await guard.checkNow()

    expect(revokeOwnedTurn).toHaveBeenCalledOnce()
    expect(revokeOwnedTurn).toHaveBeenCalledWith(
      'thread-1',
      'turn-1',
      'ChatGPT Desktop reopened while Control Room owned the turn',
      7,
    )
    guard.dispose()
  })

  it('does not revoke a turn that stopped being active while observation was in flight', async () => {
    let resolveObservation!: (observation: {
      state: 'observed'
      running: boolean
      count: number
      observedAt: number
    }) => void
    const observation = new Promise<{
      state: 'observed'
      running: boolean
      count: number
      observedAt: number
    }>((resolve) => {
      resolveObservation = resolve
    })
    const revokeOwnedTurn = vi.fn()
    const guard = new OwnedDesktopGuard({
      intervalMs: 60_000,
      observeDesktopProcess: () => observation,
      revokeOwnedTurn,
    })

    guard.setOwnedState(activeTurn())
    const pendingCheck = guard.checkNow()
    guard.setOwnedState(null)
    resolveObservation({ state: 'observed', running: true, count: 1, observedAt: 2_000 })

    await expect(pendingCheck).resolves.toBe(false)
    expect(revokeOwnedTurn).not.toHaveBeenCalled()
    guard.dispose()
  })

  it('does not apply stale process evidence to a newer connection generation', async () => {
    let resolveObservation!: (observation: {
      state: 'observed'
      running: boolean
      count: number
      observedAt: number
    }) => void
    const observation = new Promise<{
      state: 'observed'
      running: boolean
      count: number
      observedAt: number
    }>((resolve) => {
      resolveObservation = resolve
    })
    const revokeOwnedTurn = vi.fn()
    const guard = new OwnedDesktopGuard({
      intervalMs: 60_000,
      observeDesktopProcess: () => observation,
      revokeOwnedTurn,
    })

    guard.setOwnedState(activeTurn())
    const pendingCheck = guard.checkNow()
    guard.setOwnedState({ ...activeTurn(), connectionGeneration: 8 })
    resolveObservation({ state: 'observed', running: true, count: 1, observedAt: 2_000 })

    await expect(pendingCheck).resolves.toBe(false)
    expect(revokeOwnedTurn).not.toHaveBeenCalled()
    guard.dispose()
  })
})

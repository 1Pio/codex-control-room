import type { OwnedTurnState } from '../codex'
import {
  observeChatGptDesktopProcess,
  type DesktopProcessObservation,
} from './desktop-process'

const DEFAULT_INTERVAL_MS = 1_000

export const DESKTOP_REOPENED_OWNERSHIP_REASON =
  'ChatGPT Desktop reopened while Control Room owned the turn'

export interface OwnedDesktopGuardOptions {
  revokeOwnedTurn: (
    threadId: string,
    turnId: string,
    reason: string,
    connectionGeneration: number,
  ) => boolean | void | Promise<boolean | void>
  observeDesktopProcess?: () => Promise<DesktopProcessObservation>
  intervalMs?: number
}

interface ActiveOwnedTurn {
  threadId: string
  turnId: string
  connectionGeneration: number
}

export class OwnedDesktopGuard {
  private readonly revokeOwnedTurn: OwnedDesktopGuardOptions['revokeOwnedTurn']
  private readonly observeDesktopProcess: () => Promise<DesktopProcessObservation>
  private readonly intervalMs: number
  private ownedTurn: ActiveOwnedTurn | null = null
  private interval: ReturnType<typeof setInterval> | null = null
  private checkInFlight: Promise<boolean> | null = null
  private disposed = false

  constructor(options: OwnedDesktopGuardOptions) {
    if (!Number.isFinite(options.intervalMs ?? DEFAULT_INTERVAL_MS)) {
      throw new RangeError('intervalMs must be finite')
    }
    this.intervalMs = Math.max(100, options.intervalMs ?? DEFAULT_INTERVAL_MS)
    this.revokeOwnedTurn = options.revokeOwnedTurn
    this.observeDesktopProcess =
      options.observeDesktopProcess ?? observeChatGptDesktopProcess
  }

  setOwnedState(state: OwnedTurnState | null): void {
    if (this.disposed) return
    if (state?.state !== 'active') {
      this.ownedTurn = null
      this.stopPolling()
      return
    }

    this.ownedTurn = {
      threadId: state.threadId,
      turnId: state.turnId,
      connectionGeneration: state.connectionGeneration,
    }
    this.startPolling()
    void this.checkNow()
  }

  checkNow(): Promise<boolean> {
    if (this.checkInFlight) return this.checkInFlight
    const pending = this.performCheck().finally(() => {
      if (this.checkInFlight === pending) this.checkInFlight = null
    })
    this.checkInFlight = pending
    return pending
  }

  dispose(): void {
    this.disposed = true
    this.ownedTurn = null
    this.stopPolling()
  }

  private async performCheck(): Promise<boolean> {
    const checkedTurn = this.ownedTurn
    if (this.disposed || !checkedTurn) return false

    let observation: DesktopProcessObservation
    try {
      observation = await this.observeDesktopProcess()
    } catch {
      return false
    }

    const currentTurn = this.ownedTurn
    if (
      this.disposed ||
      observation.state !== 'observed' ||
      !observation.running ||
      !currentTurn ||
      currentTurn.threadId !== checkedTurn.threadId ||
      currentTurn.turnId !== checkedTurn.turnId ||
      currentTurn.connectionGeneration !== checkedTurn.connectionGeneration
    ) {
      return false
    }

    this.ownedTurn = null
    this.stopPolling()
    await this.revokeOwnedTurn(
      checkedTurn.threadId,
      checkedTurn.turnId,
      DESKTOP_REOPENED_OWNERSHIP_REASON,
      checkedTurn.connectionGeneration,
    )
    return true
  }

  private startPolling(): void {
    if (this.interval) return
    this.interval = setInterval(() => void this.checkNow(), this.intervalMs)
    this.interval.unref?.()
  }

  private stopPolling(): void {
    if (!this.interval) return
    clearInterval(this.interval)
    this.interval = null
  }
}

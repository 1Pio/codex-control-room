import type { CodexDoctorReport } from '../../shared'
import { CodexAdapter, CodexRpcError } from '../codex'
import {
  CODEX_HOOK_EVENTS,
  CONTROL_ROOM_HOOK_TAG,
  inspectControlRoomHooks,
} from './codex-hook-config'
import type { HookRelay } from './hook-relay'
import {
  observeChatGptDesktopProcess,
  type DesktopProcessObservation,
} from './desktop-process'

export interface CodexDoctorOptions {
  adapter: CodexAdapter
  relay: HookRelay
  hooksPath: string
  socketPath: string
  observeDesktopProcess?: () => Promise<DesktopProcessObservation>
  getDiscoveryHealth?: () => CodexDoctorReport['discovery']
}

export class CodexDoctor {
  private readonly adapter: CodexAdapter
  private readonly relay: HookRelay
  private readonly hooksPath: string
  private readonly socketPath: string
  private readonly observeDesktopProcess: () => Promise<DesktopProcessObservation>
  private readonly getDiscoveryHealth: () => CodexDoctorReport['discovery']

  constructor(options: CodexDoctorOptions) {
    this.adapter = options.adapter
    this.relay = options.relay
    this.hooksPath = options.hooksPath
    this.socketPath = options.socketPath
    this.observeDesktopProcess =
      options.observeDesktopProcess ?? observeChatGptDesktopProcess
    this.getDiscoveryHealth =
      options.getDiscoveryHealth ?? (() => ({
        observedAt: null,
        loadedThreads: 0,
        ceiling: 0,
        nextCursor: null,
        truncated: false,
        sourceKinds: [],
      }))
  }

  async inspect(cwds: readonly string[]): Promise<CodexDoctorReport> {
    const observedAt = Date.now()
    const boundedCwds = [...new Set(cwds)]
      .filter((cwd) => cwd.length > 0 && cwd.length <= 4_096)
      .slice(0, 32)
    const local = await inspectControlRoomHooks({
      hooksPath: this.hooksPath,
      socketPath: this.socketPath,
    })
    const relay = this.relay.getHealth()
    let desktopProcess: DesktopProcessObservation
    try {
      desktopProcess = await this.observeDesktopProcess()
    } catch {
      desktopProcess = { state: 'error', running: true, count: 0, observedAt: Date.now() }
    }

    let runtimeState: CodexDoctorReport['runtime']['state'] = 'available'
    let trustedEvents: string[] = []
    let untrustedEvents: string[] = []
    let warnings: string[] = []
    let errors: string[] = []
    let allScopesTrusted = false
    try {
      const listed = await this.adapter.listHooks({ cwds: boundedCwds })
      const expected = new Set<string>(CODEX_HOOK_EVENTS)
      const scopeResults: boolean[] = []
      for (const scope of listed.data) {
        warnings.push(...scope.warnings.map((warning) => boundedText(warning)))
        errors.push(...scope.errors.map((error) => boundedText(error.message)))
        const trustedInScope = new Set<string>()
        let scopeHasUntrusted = false
        for (const hook of scope.hooks) {
          if (
            !hook.command?.trimStart().startsWith(`${CONTROL_ROOM_HOOK_TAG} `) ||
            hook.sourcePath !== this.hooksPath ||
            !expected.has(hook.eventName)
          ) {
            continue
          }
          if (
            hook.enabled &&
            (hook.trustStatus === 'trusted' || hook.trustStatus === 'managed')
          ) {
            trustedEvents.push(hook.eventName)
            trustedInScope.add(hook.eventName)
          } else {
            untrustedEvents.push(hook.eventName)
            scopeHasUntrusted = true
          }
        }
        scopeResults.push(
          !scopeHasUntrusted &&
            trustedInScope.size === expected.size &&
            [...expected].every((event) => trustedInScope.has(event)),
        )
      }
      const expectedScopes = Math.max(1, boundedCwds.length)
      allScopesTrusted =
        listed.data.length >= expectedScopes && scopeResults.every(Boolean)
      trustedEvents = [...new Set(trustedEvents)].sort()
      untrustedEvents = [...new Set(untrustedEvents)].sort()
    } catch (error) {
      runtimeState = error instanceof CodexRpcError && error.code === -32601 ? 'unsupported' : 'error'
      errors = [boundedText(error instanceof Error ? error.message : 'hooks/list failed')]
    }

    const runtime = this.adapter.getRuntimeInfo()
    const expectedEvents = new Set<string>(CODEX_HOOK_EVENTS)
    const allTrusted =
      runtimeState === 'available' &&
      allScopesTrusted &&
      untrustedEvents.length === 0 &&
      trustedEvents.length === expectedEvents.size &&
      trustedEvents.every((event) => expectedEvents.has(event))
    const ready = local.state === 'installed' && allTrusted && relay.state === 'listening'
    const overall: CodexDoctorReport['overall'] = ready
      ? 'ready'
      : !runtime && runtimeState === 'error' && relay.state !== 'listening'
        ? 'unavailable'
        : local.state === 'installed' || relay.state === 'listening' || runtime !== null
          ? 'partial'
          : 'attention'

    return {
      observedAt,
      overall,
      localConfig: {
        state: local.state,
        revision: local.revision,
        missingEvents: local.missingEvents,
        modifiedEvents: local.modifiedEvents,
        duplicateEvents: local.duplicateEvents,
        error: local.error,
      },
      runtime: {
        state: runtimeState,
        executablePath: runtime?.executablePath ?? null,
        executableSource: runtime?.executableSource ?? null,
        version: runtime?.version ?? null,
        processId: runtime?.processId ?? null,
        sampledCwds: boundedCwds,
        trustedEvents,
        untrustedEvents,
        warnings: [...new Set(warnings)].slice(0, 64),
        errors: [...new Set(errors)].slice(0, 64),
      },
      relay: {
        state: relay.state,
        startedAt: relay.startedAt,
        error: relay.lastError ? 'Hook relay is unavailable.' : null,
      },
      desktopProcess,
      discovery: this.getDiscoveryHealth(),
      trustGuidance: local.trustGuidance,
      restartGuidance: local.restartGuidance,
    }
  }
}

function boundedText(value: string): string {
  return value.length > 500 ? `${value.slice(0, 497)}...` : value
}

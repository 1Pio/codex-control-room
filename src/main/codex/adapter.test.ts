import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

import { describe, expect, it, vi } from 'vitest'

import { CodexAdapter } from './adapter'
import type { RpcProcess } from './jsonl-rpc'
import { ownedStateBlocksQuit } from '../integrations/owned-quit-policy'

class AppServerFixture extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn(() => true)
  readonly received: Array<Record<string, unknown>> = []

  private buffered = ''
  private readonly failThreadList: boolean
  private readonly resumeStatus: 'idle' | 'active'
  private readonly malformedHooksList: boolean
  private readonly resumeSessionId: string | null
  private readonly earlyTurnStartRequestTurnId: string | null
  private readonly turnStartResult: 'success' | 'error' | 'deferred'
  private readonly userAgent: string
  private deferredTurnStartId: string | number | null = null

  constructor(options: {
    failThreadList?: boolean
    resumeStatus?: 'idle' | 'active'
    malformedHooksList?: boolean
    resumeSessionId?: string | null
    earlyTurnStartRequestTurnId?: string
    turnStartResult?: 'success' | 'error' | 'deferred'
    userAgent?: string
  } = {}) {
    super()
    this.failThreadList = options.failThreadList ?? false
    this.resumeStatus = options.resumeStatus ?? 'idle'
    this.malformedHooksList = options.malformedHooksList ?? false
    this.resumeSessionId = options.resumeSessionId === undefined ? 'requested' : options.resumeSessionId
    this.earlyTurnStartRequestTurnId = options.earlyTurnStartRequestTurnId ?? null
    this.turnStartResult = options.turnStartResult ?? 'success'
    this.userAgent = options.userAgent ?? 'codex_cli_rs/0.144.5 (macOS 15.0; arm64)'
    this.stdin.on('data', (chunk) => this.consume(chunk.toString()))
  }

  notify(method: string, params: unknown): void {
    this.stdout.write(`${JSON.stringify({ method, params })}\n`)
  }

  serverRequest(id: string | number, method: string, params: unknown): void {
    this.stdout.write(`${JSON.stringify({ id, method, params })}\n`)
  }

  resolveDeferredTurnStart(turnId = 'owned-turn-1'): void {
    if (this.deferredTurnStartId === null) throw new Error('No deferred turn/start request')
    const id = this.deferredTurnStartId
    this.deferredTurnStartId = null
    this.stdout.write(
      `${JSON.stringify({ id, result: { turn: { id: turnId, status: 'inProgress' } } })}\n`,
    )
  }

  private consume(chunk: string): void {
    this.buffered += chunk
    let newline = this.buffered.indexOf('\n')
    while (newline !== -1) {
      const line = this.buffered.slice(0, newline)
      this.buffered = this.buffered.slice(newline + 1)
      if (line) this.respond(JSON.parse(line) as Record<string, unknown>)
      newline = this.buffered.indexOf('\n')
    }
  }

  private respond(message: Record<string, unknown>): void {
    this.received.push(message)
    if (message.method === 'initialized') return
    const id = message.id
    if (message.method === 'initialize') {
      this.stdout.write(
        `${JSON.stringify({
          id,
          result: {
            userAgent: this.userAgent,
            codexHome: '/tmp/codex-home',
            platformFamily: 'unix',
            platformOs: 'macos',
          },
        })}\n`,
      )
    } else if (message.method === 'thread/list') {
      if (this.failThreadList) {
        this.emit('exit', 1, null)
        return
      }
      this.stdout.write(
        `${JSON.stringify({
          id,
          result: { data: [{ id: 'thread-1' }], nextCursor: null, backwardsCursor: null },
        })}\n`,
      )
    } else if (message.method === 'thread/read') {
      this.stdout.write(`${JSON.stringify({ id, result: { thread: { id: 'thread-1' } } })}\n`)
    } else if (message.method === 'thread/loaded/list') {
      this.stdout.write(`${JSON.stringify({ id, result: { data: ['thread-1'], nextCursor: null } })}\n`)
    } else if (message.method === 'hooks/list') {
      this.stdout.write(
        `${JSON.stringify({
          id,
          result: {
            data: [
              {
                cwd: '/workspace',
                hooks: [
                  {
                    key: 'hook-1',
                    eventName: 'Stop',
                    handlerType: 'command',
                    matcher: null,
                    command: '/usr/bin/true',
                    timeoutSec: 5,
                    statusMessage: null,
                    additionalContextLimit: null,
                    sourcePath: '/tmp/codex-home/hooks.json',
                    source: 'user',
                    pluginId: null,
                    displayOrder: 0,
                    enabled: true,
                    isManaged: false,
                    currentHash: 'sha256:test',
                    trustStatus: 'trusted',
                  },
                ],
                warnings: this.malformedHooksList ? [7] : [],
                errors: [],
              },
            ],
          },
        })}\n`,
      )
    } else if (message.method === 'thread/resume') {
      const params = message.params as { threadId: string }
      this.stdout.write(
        `${JSON.stringify({
          id,
          result: {
            thread: {
              id: params.threadId,
              ...(this.resumeSessionId === null
                ? {}
                : {
                    sessionId:
                      this.resumeSessionId === 'requested'
                        ? params.threadId
                        : this.resumeSessionId,
                  }),
              status:
                this.resumeStatus === 'idle'
                  ? { type: 'idle' }
                  : { type: 'active', activeFlags: [] },
              canAcceptDirectInput: true,
            },
          },
        })}\n`,
      )
    } else if (message.method === 'turn/start') {
      if (this.earlyTurnStartRequestTurnId) {
        this.serverRequest('early-approval', 'item/commandExecution/requestApproval', {
          threadId: 'thread-1',
          turnId: this.earlyTurnStartRequestTurnId,
          itemId: 'early-item',
          startedAtMs: Date.now(),
          environmentId: null,
          command: 'pwd',
          cwd: '/workspace',
          availableDecisions: ['accept', 'decline'],
        })
      }
      if (this.turnStartResult === 'deferred') {
        this.deferredTurnStartId = id as string | number
        return
      }
      if (this.turnStartResult === 'error') {
        this.stdout.write(
          `${JSON.stringify({ id, error: { code: -32000, message: 'turn failed' } })}\n`,
        )
        return
      }
      this.stdout.write(
        `${JSON.stringify({ id, result: { turn: { id: 'owned-turn-1', status: 'inProgress' } } })}\n`,
      )
    } else if (message.method === 'turn/steer') {
      const params = message.params as { expectedTurnId: string }
      this.stdout.write(
        `${JSON.stringify({ id, result: { turnId: params.expectedTurnId } })}\n`,
      )
    }
  }
}

describe('CodexAdapter', () => {
  it('initializes once, exposes explicit read primitives, and records runtime identity', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(adapter.listThreads({ limit: 10 })).resolves.toMatchObject({
      data: [{ id: 'thread-1' }],
    })
    await expect(adapter.readThread('thread-1')).resolves.toEqual({
      thread: { id: 'thread-1' },
    })
    await expect(adapter.listLoadedThreads()).resolves.toEqual({
      data: ['thread-1'],
      nextCursor: null,
    })
    await expect(adapter.listHooks({ cwds: ['/workspace'] })).resolves.toMatchObject({
      data: [{ cwd: '/workspace', hooks: [{ eventName: 'Stop', trustStatus: 'trusted' }] }],
    })

    expect(fixture.received.map((message) => message.method)).toEqual([
      'initialize',
      'initialized',
      'thread/list',
      'thread/read',
      'thread/loaded/list',
      'hooks/list',
    ])
    expect(adapter.getRuntimeInfo()).toMatchObject({
      executablePath: '/bundle/codex',
      executableSource: 'chatgpt-bundle',
      version: '0.144.5',
      codexHome: '/tmp/codex-home',
    })
    expect(adapter.capabilities.resumeAndSend.enabled).toBe(false)
    expect(adapter.capabilities.steer.enabled).toBe(false)
    adapter.dispose()
  })

  it('identifies the current official Codex Desktop user-agent version narrowly', async () => {
    const fixture = new AppServerFixture({
      userAgent:
        'Codex Desktop/0.146.0-alpha.3.1 (Mac OS 26.4.0; arm64) dumb (Codex Control Room)',
    })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })

    await adapter.listThreads()

    expect(adapter.getRuntimeInfo()).toMatchObject({
      serverUserAgent:
        'Codex Desktop/0.146.0-alpha.3.1 (Mac OS 26.4.0; arm64) dumb (Codex Control Room)',
      version: '0.146.0-alpha.3.1',
    })
    adapter.dispose()
  })

  it('does not infer a version from an arbitrary Codex-compatible user agent', async () => {
    const fixture = new AppServerFixture({
      userAgent: 'ThirdParty/9.8.7 Codex compatible runtime',
    })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })

    await adapter.listThreads()

    expect(adapter.getRuntimeInfo()?.version).toBeNull()
    adapter.dispose()
  })

  it('rejects malformed hooks/list warning and error metadata', async () => {
    const fixture = new AppServerFixture({ malformedHooksList: true })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })

    await expect(adapter.listHooks({ cwds: ['/workspace'] })).rejects.toThrow(
      'invalid hooks/list response',
    )
    adapter.dispose()
  })

  it('filters event subscriptions to the selected notification allowlist', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })
    const events: string[] = []
    adapter.subscribe((event) => events.push(event.method))
    await adapter.listThreads()

    fixture.notify('thread/status/changed', { threadId: 'thread-1', status: { type: 'idle' } })
    fixture.notify('account/updated', { authMode: 'chatgpt' })

    await vi.waitFor(() => expect(events).toEqual(['thread/status/changed']))
    adapter.dispose()
  })

  it('closes after a short idle window and reinitializes on the next read', async () => {
    vi.useFakeTimers()
    const fixtures: AppServerFixture[] = []
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => {
        const fixture = new AppServerFixture()
        fixtures.push(fixture)
        return fixture as unknown as RpcProcess
      },
      idleTimeoutMs: 25,
    })

    await adapter.listThreads()
    await vi.advanceTimersByTimeAsync(26)
    await adapter.listThreads()

    expect(fixtures).toHaveLength(2)
    expect(
      fixtures.map(
        (fixture) => fixture.received.filter((message) => message.method === 'initialize').length,
      ),
    ).toEqual([1, 1])
    adapter.dispose()
    vi.useRealTimers()
  })

  it('reconnects and retries a read once when the app-server exits mid-request', async () => {
    const fixtures: AppServerFixture[] = []
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => {
        const fixture = new AppServerFixture({ failThreadList: fixtures.length === 0 })
        fixtures.push(fixture)
        return fixture as unknown as RpcProcess
      },
      idleTimeoutMs: 60_000,
    })

    await expect(adapter.listThreads()).resolves.toMatchObject({ data: [{ id: 'thread-1' }] })
    expect(fixtures).toHaveLength(2)
    expect(fixtures[0].received.map((message) => message.method)).toContain('thread/list')
    expect(fixtures[1].received.map((message) => message.method)).toContain('initialize')
    adapter.dispose()
  })

  it('steers only the exact active turn started by this adapter connection', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: {
          event: 'Stop',
          observedAt: Date.now(),
          expiresAt: Date.now() + 5_000,
        },
      }),
    ).resolves.toMatchObject({ state: 'active', threadId: 'thread-1', turnId: 'owned-turn-1' })

    await expect(
      adapter.steerOwnedTurn({
        threadId: 'thread-1',
        turnId: 'some-other-turn',
        text: 'Wrong target',
      }),
    ).rejects.toMatchObject({ code: 'ownershipMismatch' })
    expect(fixture.received.filter((message) => message.method === 'turn/steer')).toHaveLength(0)

    await expect(
      adapter.steerOwnedTurn({
        threadId: 'thread-1',
        turnId: 'owned-turn-1',
        text: 'Exact target',
      }),
    ).resolves.toMatchObject({ state: 'active', turnId: 'owned-turn-1' })
    expect(fixture.received.find((message) => message.method === 'turn/steer')).toMatchObject({
      params: {
        threadId: 'thread-1',
        expectedTurnId: 'owned-turn-1',
        input: [{ type: 'text', text: 'Exact target' }],
      },
    })
    adapter.dispose()
  })

  it('does not start a turn when cold resume is not idle', async () => {
    const fixture = new AppServerFixture({ resumeStatus: 'active' })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: {
          event: 'Stop',
          observedAt: Date.now(),
          expiresAt: Date.now() + 5_000,
        },
      }),
    ).rejects.toMatchObject({ code: 'resumeNotIdle' })
    expect(fixture.received.filter((message) => message.method === 'turn/start')).toHaveLength(0)
    adapter.dispose()
  })

  it('does not start a turn when resume is not the exact root session', async () => {
    const fixture = new AppServerFixture({ resumeSessionId: 'other-session' })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: {
          event: 'Stop',
          observedAt: Date.now(),
          expiresAt: Date.now() + 5_000,
        },
      }),
    ).rejects.toMatchObject({ code: 'resumeNotIdle' })
    expect(fixture.received.filter((message) => message.method === 'turn/start')).toHaveLength(0)
    adapter.dispose()
  })

  it.each([
    ['Desktop is present', async () => false],
    ['Desktop observation fails', async () => Promise.reject(new Error('observation failed'))],
  ])('fails closed before turn/start when %s after resume', async (_label, assertion) => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: assertion,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: {
          event: 'Stop',
          observedAt: Date.now(),
          expiresAt: Date.now() + 5_000,
        },
      }),
    ).rejects.toMatchObject({ code: 'desktopConflict' })
    expect(fixture.received.filter((message) => message.method === 'thread/resume')).toHaveLength(1)
    expect(fixture.received.filter((message) => message.method === 'turn/start')).toHaveLength(0)
    expect(adapter.hasOwnedTransportObligation()).toBe(false)
    adapter.dispose()
  })

  it('fails closed when no pre-start Desktop assertion is injected', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: {
          event: 'Stop',
          observedAt: Date.now(),
          expiresAt: Date.now() + 5_000,
        },
      }),
    ).rejects.toMatchObject({ code: 'desktopConflict' })
    expect(fixture.received.filter((message) => message.method === 'turn/start')).toHaveLength(0)
    expect(adapter.hasOwnedTransportObligation()).toBe(false)
    adapter.dispose()
  })

  it('holds an immediate server request until turn/start confirms the exact owned turn', async () => {
    const fixture = new AppServerFixture({
      earlyTurnStartRequestTurnId: 'owned-turn-1',
      turnStartResult: 'deferred',
    })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    const starting = adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })
    await vi.waitFor(() =>
      expect(fixture.received.filter((message) => message.method === 'turn/start')).toHaveLength(1),
    )
    expect(adapter.getOwnedTurn()).toBeNull()
    expect(adapter.getOwnedRequests()).toEqual([])
    expect(adapter.hasOwnedTransportObligation()).toBe(true)
    expect(
      ownedStateBlocksQuit(
        adapter.getOwnedTurn(),
        adapter.hasOwnedTransportObligation(),
      ),
    ).toBe(true)

    fixture.resolveDeferredTurnStart()
    await expect(starting).resolves.toMatchObject({ turnId: 'owned-turn-1' })
    expect(adapter.hasOwnedTransportObligation()).toBe(true)
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    expect(adapter.getOwnedRequests()[0]).toMatchObject({
      rpcId: 'early-approval',
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
    })
    adapter.dispose()
  })

  it('rejects a provisional request whose turn id differs from turn/start', async () => {
    const fixture = new AppServerFixture({ earlyTurnStartRequestTurnId: 'other-turn' })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
      }),
    ).resolves.toMatchObject({ turnId: 'owned-turn-1' })
    await vi.waitFor(() =>
      expect(fixture.received).toContainEqual({
        id: 'early-approval',
        error: {
          code: -32601,
          message: 'Control Room could not correlate this request to the confirmed owned turn',
        },
      }),
    )
    expect(adapter.getOwnedRequests()).toEqual([])
    adapter.dispose()
  })

  it('closes every held request when turn/start fails', async () => {
    const fixture = new AppServerFixture({
      earlyTurnStartRequestTurnId: 'owned-turn-1',
      turnStartResult: 'error',
    })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
      }),
    ).rejects.toMatchObject({ code: 'outcomeUnknown' })
    expect(adapter.getOwnedTurn()).toBeNull()
    expect(adapter.getOwnedRequests()).toEqual([])
    expect(adapter.hasOwnedTransportObligation()).toBe(false)
    await vi.waitFor(() => expect(fixture.stdin.writableEnded).toBe(true))
    adapter.dispose()
  })

  it('closes every held request when turn/start times out', async () => {
    const fixture = new AppServerFixture({
      earlyTurnStartRequestTurnId: 'owned-turn-1',
      turnStartResult: 'deferred',
    })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      requestTimeoutMs: 20,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })

    await expect(
      adapter.startColdTurn({
        threadId: 'thread-1',
        text: 'Continue',
        stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
      }),
    ).rejects.toMatchObject({ code: 'outcomeUnknown' })
    expect(adapter.getOwnedTurn()).toBeNull()
    expect(adapter.getOwnedRequests()).toEqual([])
    expect(adapter.hasOwnedTransportObligation()).toBe(false)
    adapter.dispose()
  })

  it('answers server requests only while the exact owned turn matches', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: {
        event: 'Stop',
        observedAt: Date.now(),
        expiresAt: Date.now() + 5_000,
      },
    })
    fixture.serverRequest('approval-1', 'item/commandExecution/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-1',
      command: 'pwd',
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    const [pending] = adapter.getOwnedRequests()

    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'wrong-turn', {
        kind: 'approval',
        decision: 'accept',
      }),
    ).toBe(false)
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'approval',
        decision: 'decline',
      }),
    ).toBe(true)
    await vi.waitFor(() =>
      expect(fixture.received).toContainEqual({
        id: 'approval-1',
        result: { decision: 'decline' },
      }),
    )
    adapter.dispose()
  })

  it('keeps answers pending until an exact serverRequest/resolved notification', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })
    fixture.notify('serverRequest/resolved', { threadId: 'thread-1', requestId: 7 })
    fixture.serverRequest(7, 'item/commandExecution/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-1',
      startedAtMs: Date.now(),
      environmentId: null,
      command: 'git status',
      cwd: '/workspace',
      availableDecisions: ['accept', 'decline'],
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    const [pending] = adapter.getOwnedRequests()
    expect(pending).toMatchObject({
      status: 'pending',
      securityContextComplete: true,
      allowedDecisions: ['accept', 'decline'],
    })
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'approval',
        decision: 'accept',
      }),
    ).toBe(true)
    expect(adapter.getOwnedRequests()).toMatchObject([
      { requestId: pending.requestId, status: 'answering', allowedDecisions: [] },
    ])

    fixture.notify('serverRequest/resolved', { threadId: 'other-thread', requestId: 7 })
    fixture.notify('serverRequest/resolved', { threadId: 'thread-1', requestId: '7' })
    expect(adapter.getOwnedRequests()).toHaveLength(1)
    fixture.notify('serverRequest/resolved', { threadId: 'thread-1', requestId: 7 })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(0))

    fixture.serverRequest('network-1', 'item/commandExecution/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-network',
      startedAtMs: Date.now(),
      environmentId: null,
      reason: 'Connect to the package registry',
      networkApprovalContext: { host: 'registry.npmjs.org', protocol: 'https' },
      command: null,
      cwd: null,
      availableDecisions: ['accept', 'decline'],
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    expect(adapter.getOwnedRequests()[0]).toMatchObject({
      securityContextComplete: true,
      allowedDecisions: ['accept', 'decline'],
    })
    adapter.dispose()
  })

  it('enforces request-specific safe decisions and exact user-input identifiers', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })

    fixture.serverRequest('file-1', 'item/fileChange/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-file',
      startedAtMs: Date.now(),
      reason: 'Apply patch',
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    let [pending] = adapter.getOwnedRequests()
    expect(pending.allowedDecisions).toEqual(['decline', 'cancel'])
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'approval',
        decision: 'accept',
      }),
    ).toBe(false)
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'approval',
        decision: 'decline',
      }),
    ).toBe(true)
    fixture.notify('serverRequest/resolved', { threadId: 'thread-1', requestId: 'file-1' })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(0))

    fixture.serverRequest('input-1', 'item/tool/requestUserInput', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-input',
      questions: [
        {
          id: 'choice',
          header: 'Choice',
          question: 'Continue?',
          isOther: false,
          isSecret: false,
          options: [{ label: 'Yes', description: 'Continue.' }],
        },
      ],
      autoResolutionMs: null,
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    ;[pending] = adapter.getOwnedRequests()
    expect(pending.allowedDecisions).toEqual(['submit'])
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'userInput',
        answers: { wrong: ['Yes'] },
      }),
    ).toBe(false)
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'userInput',
        answers: { choice: ['Arbitrary unoffered answer'] },
      }),
    ).toBe(false)
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'userInput',
        answers: { choice: ['Yes'] },
      }),
    ).toBe(true)
    adapter.dispose()
  })

  it('fails an unanswerable user-input request immediately without a pending obligation', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })
    fixture.serverRequest('input-malformed', 'item/tool/requestUserInput', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-input',
      questions: [{ question: 'Missing exact identifier' }],
      autoResolutionMs: null,
    })
    await vi.waitFor(() =>
      expect(fixture.received).toContainEqual({
        id: 'input-malformed',
        error: {
          code: -32602,
          message: 'Control Room has no safe response for this request profile',
        },
      }),
    )
    expect(adapter.getOwnedRequests()).toEqual([])

    fixture.serverRequest('input-empty-options', 'item/tool/requestUserInput', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-input',
      questions: [
        {
          id: 'choice',
          header: 'Choice',
          question: 'Continue?',
          isOther: false,
          isSecret: false,
          options: [],
        },
      ],
      autoResolutionMs: null,
    })
    await vi.waitFor(() =>
      expect(fixture.received).toContainEqual({
        id: 'input-empty-options',
        error: {
          code: -32602,
          message: 'Control Room has no safe response for this request profile',
        },
      }),
    )
    expect(adapter.getOwnedRequests()).toEqual([])
    adapter.dispose()
  })

  it('does not grant an incomplete or oversized permission request', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })
    fixture.serverRequest('permissions-1', 'item/permissions/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-permissions',
      startedAtMs: Date.now(),
      environmentId: null,
      cwd: '/workspace',
      reason: 'Network access',
      permissions: { network: { enabled: true }, fileSystem: null },
      oversized: 'x'.repeat(70_000),
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    const [pending] = adapter.getOwnedRequests()
    expect(pending).toMatchObject({
      securityContextComplete: false,
      allowedDecisions: ['deny'],
    })
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'permissions',
        grant: true,
        scope: 'turn',
      }),
    ).toBe(false)
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'permissions',
        grant: false,
        scope: 'turn',
      }),
    ).toBe(true)
    adapter.dispose()
  })

  it('grants a complete exact permission profile with tagged special paths', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: { event: 'Stop', observedAt: Date.now(), expiresAt: Date.now() + 5_000 },
    })
    fixture.serverRequest('permissions-exact', 'item/permissions/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-permissions',
      startedAtMs: Date.now(),
      environmentId: null,
      cwd: '/workspace',
      reason: 'Write temporary files',
      permissions: {
        network: null,
        fileSystem: {
          read: null,
          write: null,
          globScanMaxDepth: 2,
          entries: [
            { path: { type: 'special', value: { kind: 'tmpdir' } }, access: 'write' },
          ],
        },
      },
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    const [pending] = adapter.getOwnedRequests()
    expect(pending).toMatchObject({
      securityContextComplete: true,
      allowedDecisions: ['grantTurn', 'grantSession', 'deny'],
    })
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'permissions',
        grant: true,
        scope: 'turn',
      }),
    ).toBe(true)
    adapter.dispose()
  })

  it('requires explicit exact release after ownership is lost before a later takeover', async () => {
    const fixtures: AppServerFixture[] = []
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => {
        const fixture = new AppServerFixture()
        fixtures.push(fixture)
        return fixture as unknown as RpcProcess
      },
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    const stopEvidence = {
      event: 'Stop' as const,
      observedAt: Date.now(),
      expiresAt: Date.now() + 5_000,
    }
    await adapter.startColdTurn({ threadId: 'thread-1', text: 'First', stopEvidence })
    fixtures[0].emit('exit', 1, null)
    await vi.waitFor(() => expect(adapter.getOwnedTurn()).toMatchObject({ state: 'lost' }))

    await expect(
      adapter.startColdTurn({ threadId: 'thread-1', text: 'Unsafe retry', stopEvidence }),
    ).rejects.toMatchObject({ code: 'alreadyOwned' })
    expect(adapter.releaseLostOwnedTurn('thread-1', 'wrong-turn')).toBe(false)
    expect(adapter.releaseLostOwnedTurn('thread-1', 'owned-turn-1')).toBe(true)
    expect(adapter.getOwnedTurn()).toBeNull()

    await expect(
      adapter.startColdTurn({ threadId: 'thread-1', text: 'Explicit retry', stopEvidence }),
    ).resolves.toMatchObject({ state: 'active', turnId: 'owned-turn-1' })
    expect(fixtures).toHaveLength(2)
    adapter.dispose()
  })

  it('revokes an exact owned turn without silently regaining ownership', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
      assertDesktopAbsentBeforeTurnStart: async () => true,
    })
    await adapter.startColdTurn({
      threadId: 'thread-1',
      text: 'Continue',
      stopEvidence: {
        event: 'Stop',
        observedAt: Date.now(),
        expiresAt: Date.now() + 5_000,
      },
    })

    expect(adapter.revokeOwnedTurn('thread-1', 'wrong-turn', 'Desktop reopened.', 1)).toBe(false)
    expect(adapter.revokeOwnedTurn('thread-1', 'owned-turn-1', 'Desktop reopened.', 2)).toBe(false)
    expect(adapter.revokeOwnedTurn('thread-1', 'owned-turn-1', 'Desktop reopened.', 1)).toBe(true)
    expect(fixture.stdin.writableEnded).toBe(false)
    expect(adapter.getOwnedTurn()).toMatchObject({
      state: 'lost',
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      reason: 'Desktop reopened.',
      transportActive: true,
    })
    fixture.serverRequest('approval-after-revoke', 'item/commandExecution/requestApproval', {
      threadId: 'thread-1',
      turnId: 'owned-turn-1',
      itemId: 'item-1',
      command: 'pwd',
    })
    await vi.waitFor(() => expect(adapter.getOwnedRequests()).toHaveLength(1))
    const [pending] = adapter.getOwnedRequests()
    expect(
      adapter.answerOwnedRequest(pending.requestId, 'thread-1', 'owned-turn-1', {
        kind: 'approval',
        decision: 'decline',
      }),
    ).toBe(true)
    await expect(
      adapter.steerOwnedTurn({
        threadId: 'thread-1',
        turnId: 'owned-turn-1',
        text: 'Must fail',
      }),
    ).rejects.toMatchObject({ code: 'ownershipMismatch' })
    adapter.dispose()
  })
})

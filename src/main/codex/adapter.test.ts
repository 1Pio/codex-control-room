import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

import { describe, expect, it, vi } from 'vitest'

import { CodexAdapter } from './adapter'
import type { RpcProcess } from './jsonl-rpc'

class AppServerFixture extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn(() => true)
  readonly received: Array<Record<string, unknown>> = []

  private buffered = ''
  private readonly failThreadList: boolean
  private readonly resumeStatus: 'idle' | 'active'

  constructor(options: { failThreadList?: boolean; resumeStatus?: 'idle' | 'active' } = {}) {
    super()
    this.failThreadList = options.failThreadList ?? false
    this.resumeStatus = options.resumeStatus ?? 'idle'
    this.stdin.on('data', (chunk) => this.consume(chunk.toString()))
  }

  notify(method: string, params: unknown): void {
    this.stdout.write(`${JSON.stringify({ method, params })}\n`)
  }

  serverRequest(id: string, method: string, params: unknown): void {
    this.stdout.write(`${JSON.stringify({ id, method, params })}\n`)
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
            userAgent: 'codex_cli_rs/0.144.5 (macOS 15.0; arm64)',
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
                    eventName: 'Stop',
                    command: '/usr/bin/true',
                    enabled: true,
                    trustStatus: 'trusted',
                  },
                ],
                warnings: [],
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

  it('answers server requests only while the exact owned turn matches', async () => {
    const fixture = new AppServerFixture()
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({ path: '/bundle/codex', source: 'chatgpt-bundle' }),
      spawnProcess: () => fixture as unknown as RpcProcess,
      idleTimeoutMs: 60_000,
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
})

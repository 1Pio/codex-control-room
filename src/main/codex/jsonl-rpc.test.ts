import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

import { describe, expect, it, vi } from 'vitest'

import {
  CodexConnectionError,
  CodexResponseLimitError,
  CodexRpcError,
  JsonlRpcConnection,
  type RpcProcess,
} from './jsonl-rpc'

class FakeRpcProcess extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn(() => true)
}

describe('JsonlRpcConnection', () => {
  it('correlates out-of-order responses and omits the jsonrpc header', async () => {
    const process = new FakeRpcProcess()
    const writes: string[] = []
    process.stdin.on('data', (chunk) => writes.push(chunk.toString()))
    const connection = new JsonlRpcConnection(process as unknown as RpcProcess)

    const first = connection.request<{ value: string }>('thread/list', { limit: 1 })
    const second = connection.request<{ value: string }>('thread/read', { threadId: 'two' })
    await vi.waitFor(() => expect(writes).toHaveLength(2))

    const firstMessage = JSON.parse(writes[0]) as { id: number; jsonrpc?: string }
    const secondMessage = JSON.parse(writes[1]) as { id: number }
    expect(firstMessage).not.toHaveProperty('jsonrpc')

    process.stdout.write(`${JSON.stringify({ id: secondMessage.id, result: { value: 'b' } })}\n`)
    process.stdout.write(`${JSON.stringify({ id: firstMessage.id, result: { value: 'a' } })}\n`)

    await expect(first).resolves.toEqual({ value: 'a' })
    await expect(second).resolves.toEqual({ value: 'b' })
  })

  it('handles fragmented CRLF records and continues after malformed JSON', async () => {
    const process = new FakeRpcProcess()
    const errors: string[] = []
    const notifications: string[] = []
    const connection = new JsonlRpcConnection(process as unknown as RpcProcess, {
      onProtocolError: (error) => errors.push(error.message),
      onNotification: (notification) => notifications.push(notification.method),
    })

    process.stdout.write('{not json}\n{"method":"turn/')
    process.stdout.write('started","params":{}}\r\n')

    await vi.waitFor(() => expect(notifications).toEqual(['turn/started']))
    expect(errors).toEqual(['Codex emitted malformed JSONL'])
    expect(connection.isClosed).toBe(false)
  })

  it('maps RPC errors without exposing raw protocol dispatch', async () => {
    const process = new FakeRpcProcess()
    let requestId = 0
    process.stdin.on('data', (chunk) => {
      requestId = (JSON.parse(chunk.toString()) as { id: number }).id
    })
    const connection = new JsonlRpcConnection(process as unknown as RpcProcess)
    const result = connection.request('thread/read', { threadId: 'missing' })
    await vi.waitFor(() => expect(requestId).toBeGreaterThan(0))
    process.stdout.write(
      `${JSON.stringify({ id: requestId, error: { code: -32602, message: 'missing' } })}\n`,
    )

    await expect(result).rejects.toMatchObject({
      name: 'CodexRpcError',
      method: 'thread/read',
      code: -32602,
    } satisfies Partial<CodexRpcError>)
  })

  it('correlates server requests through an explicit bounded handler', async () => {
    const process = new FakeRpcProcess()
    const writes: Array<Record<string, unknown>> = []
    process.stdin.on('data', (chunk) => writes.push(JSON.parse(chunk.toString())))
    new JsonlRpcConnection(process as unknown as RpcProcess, {
      onServerRequest: async (request) => ({
        result: { decision: request.method === 'item/tool/requestUserInput' ? 'answered' : 'denied' },
      }),
    })

    process.stdout.write(
      `${JSON.stringify({
        id: 'server-1',
        method: 'item/tool/requestUserInput',
        params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1' },
      })}\n`,
    )

    await vi.waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0]).toEqual({ id: 'server-1', result: { decision: 'answered' } })
  })

  it('rejects pending reads and reports closure when the child exits', async () => {
    const process = new FakeRpcProcess()
    const connection = new JsonlRpcConnection(process as unknown as RpcProcess)
    const pending = connection.request('thread/list', {})
    process.emit('exit', 1, null)

    await expect(pending).rejects.toBeInstanceOf(CodexConnectionError)
    expect(connection.isClosed).toBe(true)
  })

  it('times out a stuck request and tears down the unusable connection', async () => {
    vi.useFakeTimers()
    try {
      const process = new FakeRpcProcess()
      const connection = new JsonlRpcConnection(process as unknown as RpcProcess, {
        requestTimeoutMs: 25,
      })
      const pending = connection.request('thread/list', {})
      const rejection = expect(pending).rejects.toMatchObject({
        name: 'CodexRequestTimeoutError',
        method: 'thread/list',
      })

      await vi.advanceTimersByTimeAsync(26)
      await rejection
      expect(connection.isClosed).toBe(true)
      expect(process.kill).toHaveBeenCalledWith('SIGTERM')
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects an oversized complete response immediately', async () => {
    const process = new FakeRpcProcess()
    const requestIds = new Map<string, number>()
    process.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString()) as { id: number; method: string }
      requestIds.set(message.method, message.id)
    })
    const connection = new JsonlRpcConnection(process as unknown as RpcProcess, {
      maxLineBytes: 64,
      requestTimeoutMs: 60_000,
    })
    const pending = connection.request('thread/read', { threadId: 'large' })
    const collateral = connection.request('thread/list', {})
    await vi.waitFor(() => expect(requestIds.size).toBe(2))

    process.stdout.write(
      `${JSON.stringify({ id: requestIds.get('thread/read'), result: { thread: { id: 'x'.repeat(80) } } })}\n`,
    )

    await expect(pending).rejects.toBeInstanceOf(CodexResponseLimitError)
    await expect(collateral).rejects.toMatchObject({
      name: 'CodexConnectionError',
      message: 'Codex connection closed after an oversized response',
    })
    expect(connection.isClosed).toBe(true)
  })

  it('force-terminates an owned child that ignores stdin closure', async () => {
    vi.useFakeTimers()
    try {
      const process = new FakeRpcProcess()
      const connection = new JsonlRpcConnection(process as unknown as RpcProcess, {
        closeGraceMs: 25,
      })

      connection.close()
      expect(process.kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(26)
      expect(process.kill).toHaveBeenCalledWith('SIGTERM')
    } finally {
      vi.useRealTimers()
    }
  })
})

import type { Readable, Writable } from 'node:stream'

import {
  isRpcErrorPayload,
  isRecord,
  isRpcNotification,
  isRpcResponse,
  isRpcServerRequest,
  type RpcErrorPayload,
  type RpcId,
  type RpcNotification,
  type RpcRequest,
  type RpcServerRequest,
  type RpcServerRequestResult,
} from './protocol'

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_MAX_LINE_BYTES = 4 * 1024 * 1024
const DEFAULT_CLOSE_GRACE_MS = 500

export interface RpcProcess {
  pid?: number
  stdin: Writable
  stdout: Readable
  stderr?: Readable | null
  once(event: 'error', listener: (error: Error) => void): this
  once(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this
  kill(signal?: NodeJS.Signals): boolean
}

export interface JsonlRpcConnectionOptions {
  requestTimeoutMs?: number
  maxLineBytes?: number
  closeGraceMs?: number
  onNotification?: (notification: RpcNotification) => void
  onServerRequest?: (
    request: RpcServerRequest,
  ) => Promise<RpcServerRequestResult> | RpcServerRequestResult
  maxServerRequests?: number
  onProtocolError?: (error: CodexProtocolError) => void
  onClose?: (error: CodexConnectionError | null) => void
}

interface PendingRequest {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

export class CodexRpcError extends Error {
  readonly method: string
  readonly code: number
  readonly data?: unknown

  constructor(method: string, error: RpcErrorPayload) {
    super(`Codex request ${method} failed (${error.code}): ${error.message}`)
    this.name = 'CodexRpcError'
    this.method = method
    this.code = error.code
    this.data = error.data
  }
}

export class CodexConnectionError extends Error {
  readonly cause?: unknown

  constructor(message: string, cause?: unknown) {
    super(message)
    this.name = 'CodexConnectionError'
    this.cause = cause
  }
}

export class CodexResponseLimitError extends CodexConnectionError {
  readonly maxLineBytes: number

  constructor(maxLineBytes: number) {
    super(
      `Codex response exceeded the ${maxLineBytes}-byte bounded read limit. Open the task in Codex to view its complete history.`,
    )
    this.name = 'CodexResponseLimitError'
    this.maxLineBytes = maxLineBytes
  }
}

export class CodexProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexProtocolError'
  }
}

export class CodexRequestTimeoutError extends Error {
  readonly method: string
  readonly timeoutMs: number

  constructor(method: string, timeoutMs: number) {
    super(`Codex request ${method} timed out after ${timeoutMs} ms`)
    this.name = 'CodexRequestTimeoutError'
    this.method = method
    this.timeoutMs = timeoutMs
  }
}

/**
 * One newline-delimited JSON-RPC connection to a Codex app-server process.
 *
 * This is intentionally not exported from the renderer bridge. The adapter
 * above it exposes a small allowlist instead of arbitrary method dispatch.
 */
export class JsonlRpcConnection {
  private readonly process: RpcProcess
  private readonly requestTimeoutMs: number
  private readonly maxLineBytes: number
  private readonly closeGraceMs: number
  private readonly onNotification?: (notification: RpcNotification) => void
  private readonly onServerRequest?: JsonlRpcConnectionOptions['onServerRequest']
  private readonly maxServerRequests: number
  private readonly onProtocolError?: (error: CodexProtocolError) => void
  private readonly onClose?: (error: CodexConnectionError | null) => void
  private readonly pending = new Map<RpcId, PendingRequest>()
  private readonly pendingServerRequests = new Set<RpcId>()

  private nextId = 1
  private readBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  private closed = false
  private closeReported = false
  private closeKillTimer: ReturnType<typeof setTimeout> | null = null

  constructor(process: RpcProcess, options: JsonlRpcConnectionOptions = {}) {
    this.process = process
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS
    this.onNotification = options.onNotification
    this.onServerRequest = options.onServerRequest
    this.maxServerRequests = options.maxServerRequests ?? 32
    this.onProtocolError = options.onProtocolError
    this.onClose = options.onClose

    if (this.requestTimeoutMs <= 0 || !Number.isFinite(this.requestTimeoutMs)) {
      throw new RangeError('requestTimeoutMs must be a positive finite number')
    }
    if (this.maxLineBytes <= 0 || !Number.isSafeInteger(this.maxLineBytes)) {
      throw new RangeError('maxLineBytes must be a positive safe integer')
    }
    if (!Number.isSafeInteger(this.maxServerRequests) || this.maxServerRequests <= 0) {
      throw new RangeError('maxServerRequests must be a positive safe integer')
    }

    process.stdout.on('data', (chunk: Buffer | string) => this.consume(chunk))
    process.stdout.once('error', (error) => {
      this.fail(new CodexConnectionError('Codex stdout failed', error))
    })
    process.stdin.once('error', (error) => {
      this.fail(new CodexConnectionError('Codex stdin failed', error))
    })
    process.once('error', (error) => {
      this.fail(new CodexConnectionError('Codex app-server process failed to start', error))
    })
    process.once('exit', (code, signal) => {
      this.clearCloseKillTimer()
      if (this.closed) {
        this.reportClose(null)
        return
      }

      const detail = signal ? `signal ${signal}` : `code ${String(code)}`
      this.fail(new CodexConnectionError(`Codex app-server exited with ${detail}`))
    })

    // Drain stderr so a noisy child cannot block. Transcript or protocol
    // content is never copied into logs or error messages.
    process.stderr?.resume()
  }

  get isClosed(): boolean {
    return this.closed
  }

  get pendingRequestCount(): number {
    return this.pending.size
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (this.closed) throw new CodexConnectionError('Codex connection is closed')
    if (!method) throw new TypeError('RPC method must not be empty')

    const id = this.allocateId()
    const message: RpcRequest = { id, method }
    if (params !== undefined) message.params = params

    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(id)) return
        const error = new CodexRequestTimeoutError(method, this.requestTimeoutMs)
        reject(error)
        this.fail(new CodexConnectionError(`Codex request ${method} timed out`, error))
      }, this.requestTimeoutMs)

      this.pending.set(id, {
        method,
        resolve: (value) => resolve(value as T),
        reject,
        timeout,
      })

      void this.write(message).catch((error: unknown) => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        clearTimeout(pending.timeout)
        const connectionError =
          error instanceof CodexConnectionError
            ? error
            : new CodexConnectionError(`Failed to send Codex request ${method}`, error)
        pending.reject(connectionError)
        this.fail(connectionError)
      })
    })
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (this.closed) throw new CodexConnectionError('Codex connection is closed')
    if (!method) throw new TypeError('RPC method must not be empty')

    const message: RpcNotification = { method }
    if (params !== undefined) message.params = params
    await this.write(message)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    const error = new CodexConnectionError('Codex connection closed')
    this.rejectPending(error)

    this.closeKillTimer = setTimeout(() => {
      try {
        this.process.kill('SIGTERM')
      } catch {
        // The process may already be gone.
      }
    }, this.closeGraceMs)
    this.closeKillTimer.unref?.()

    try {
      this.process.stdin.end()
    } catch {
      try {
        this.process.kill('SIGTERM')
      } catch {
        // The process may already be gone.
      }
    }

    this.reportClose(null)
  }

  private allocateId(): number {
    const id = this.nextId
    this.nextId = this.nextId === Number.MAX_SAFE_INTEGER ? 1 : this.nextId + 1
    return id
  }

  private async write(
    message: RpcRequest | RpcNotification | { id: RpcId; result?: unknown; error?: RpcErrorPayload },
  ): Promise<void> {
    let encoded: string
    try {
      encoded = `${JSON.stringify(message)}\n`
    } catch (error) {
      throw new CodexProtocolError(
        `Could not serialize Codex ${'id' in message ? 'request' : 'notification'} metadata: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      )
    }

    await new Promise<void>((resolve, reject) => {
      try {
        this.process.stdin.write(encoded, 'utf8', (error?: Error | null) => {
          if (error) reject(error)
          else resolve()
        })
      } catch (error) {
        reject(error)
      }
    })
  }

  private consume(chunk: Buffer | string): void {
    if (this.closed) return
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    this.readBuffer =
      this.readBuffer.length === 0 ? incoming : Buffer.concat([this.readBuffer, incoming])

    let newline = this.readBuffer.indexOf(0x0a)
    while (newline !== -1) {
      let line = this.readBuffer.subarray(0, newline)
      this.readBuffer = this.readBuffer.subarray(newline + 1)
      if (line.length > 0 && line[line.length - 1] === 0x0d) line = line.subarray(0, -1)

      if (line.length > this.maxLineBytes) {
        this.failOversizedResponse(line)
        return
      } else if (line.length > 0) {
        this.consumeLine(line.toString('utf8'))
      }
      newline = this.readBuffer.indexOf(0x0a)
    }

    if (this.readBuffer.length > this.maxLineBytes) {
      this.failOversizedResponse(this.readBuffer)
    }
  }

  private consumeLine(line: string): void {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      this.protocolError('Codex emitted malformed JSONL')
      return
    }

    if (!isRecord(value)) {
      this.protocolError('Codex emitted a non-object JSONL record')
      return
    }

    if (isRpcResponse(value)) {
      const pending = this.pending.get(value.id)
      if (!pending) {
        this.protocolError('Codex responded with an unknown request id')
        return
      }

      this.pending.delete(value.id)
      clearTimeout(pending.timeout)
      if (isRpcErrorPayload(value.error)) {
        pending.reject(new CodexRpcError(pending.method, value.error))
      }
      else pending.resolve(value.result)
      return
    }

    if (isRpcNotification(value)) {
      try {
        this.onNotification?.(value)
      } catch {
        this.protocolError('A Codex notification subscriber failed')
      }
      return
    }

    if (isRpcServerRequest(value)) {
      void this.handleServerRequest(value)
      return
    }

    this.protocolError('Codex emitted an unrecognized JSONL record')
  }

  private async handleServerRequest(request: RpcServerRequest): Promise<void> {
    if (this.pendingServerRequests.has(request.id)) {
      this.protocolError('Codex reused an active server request id')
      return
    }
    if (this.pendingServerRequests.size >= this.maxServerRequests) {
      await this.write({
        id: request.id,
        error: { code: -32000, message: 'Control Room pending request limit reached' },
      }).catch(() => undefined)
      return
    }
    this.pendingServerRequests.add(request.id)
    try {
      const response = this.onServerRequest
        ? await this.onServerRequest(request)
        : { error: { code: -32601, message: 'Control Room does not handle this request' } }
      if (!this.closed) await this.write({ id: request.id, ...response })
    } catch {
      if (!this.closed) {
        await this.write({
          id: request.id,
          error: { code: -32603, message: 'Control Room request handler failed' },
        }).catch(() => undefined)
      }
    } finally {
      this.pendingServerRequests.delete(request.id)
    }
  }

  private protocolError(message: string): void {
    try {
      this.onProtocolError?.(new CodexProtocolError(message))
    } catch {
      // Diagnostics must not destabilize the transport.
    }
  }

  private failOversizedResponse(line: Buffer<ArrayBufferLike>): void {
    const limitError = new CodexResponseLimitError(this.maxLineBytes)
    const id = extractRpcIdFromPrefix(line)
    if (id !== null) {
      const request = this.pending.get(id)
      if (request) {
        this.pending.delete(id)
        clearTimeout(request.timeout)
        request.reject(limitError)
      }
    }
    this.fail(
      new CodexConnectionError(
        'Codex connection closed after an oversized response',
        limitError,
      ),
    )
  }

  private fail(error: CodexConnectionError): void {
    if (this.closed) return
    this.closed = true
    this.rejectPending(error)
    try {
      this.process.kill('SIGTERM')
    } catch {
      // The process may already be gone.
    }
    this.reportClose(error)
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout)
      request.reject(error)
    }
    this.pending.clear()
    this.pendingServerRequests.clear()
  }

  private reportClose(error: CodexConnectionError | null): void {
    if (this.closeReported) return
    this.closeReported = true
    try {
      this.onClose?.(error)
    } catch {
      // Connection teardown must remain deterministic.
    }
  }

  private clearCloseKillTimer(): void {
    if (!this.closeKillTimer) return
    clearTimeout(this.closeKillTimer)
    this.closeKillTimer = null
  }
}

function extractRpcIdFromPrefix(line: Buffer<ArrayBufferLike>): RpcId | null {
  const prefix = line.subarray(0, Math.min(line.length, 1_024)).toString('utf8')
  const match = /"id"\s*:\s*(?:"([^"\\]*)"|(-?\d+))/.exec(prefix)
  if (!match) return null
  if (match[1] !== undefined) return match[1]
  const numeric = Number(match[2])
  return Number.isSafeInteger(numeric) ? numeric : null
}

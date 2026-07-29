import { chmod, lstat, mkdir, unlink } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect, type Socket } from 'node:net'
import { dirname } from 'node:path'

import { HookLifecycleStore, type HookIngestResult } from './hook-lifecycle'

export type PermissionDecision =
  | { behavior: 'allow' }
  | { behavior: 'deny'; message: string }

export interface HookRelayOptions {
  socketPath: string
  store: HookLifecycleStore
  decisionTimeoutMs?: number
  maxBodyBytes?: number
  bodyReadTimeoutMs?: number
  maxPendingDecisions?: number
  maxConnections?: number
}

export type HookRelayEvent =
  | {
      kind: 'ingested'
      result: HookIngestResult
      pendingActionId: string | null
    }
  | {
      kind: 'pending-resolved'
      actionId: string
      reason: 'decision' | 'timeout' | 'surface-lost' | 'evicted' | 'shutdown'
    }

export interface HookRelayHealth {
  state: 'stopped' | 'listening' | 'error'
  socketPath: string
  startedAt: number | null
  lastError: string | null
}

type RelayListener = (event: HookRelayEvent) => void

interface PendingDecision {
  resolve: (decision: PermissionDecision | null) => void
  timer: ReturnType<typeof setTimeout>
}

const DEFAULT_DECISION_TIMEOUT_MS = 120_000
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024
const DEFAULT_BODY_READ_TIMEOUT_MS = 5_000
const DEFAULT_MAX_PENDING_DECISIONS = 32
const DEFAULT_MAX_CONNECTIONS = 64

/** A same-user, process-local relay. It has no listener when Control Room is closed. */
export class HookRelay {
  private readonly socketPath: string
  private readonly store: HookLifecycleStore
  private readonly decisionTimeoutMs: number
  private readonly maxBodyBytes: number
  private readonly bodyReadTimeoutMs: number
  private readonly maxPendingDecisions: number
  private readonly maxConnections: number
  private readonly listeners = new Set<RelayListener>()
  private readonly pending = new Map<string, PendingDecision>()
  private readonly connections = new Set<Socket>()
  private readonly rejectedConnections = new WeakSet<Socket>()

  private server: Server | null = null
  private startedAt: number | null = null
  private lastError: string | null = null
  private occurrenceSequence = 0
  private decisionSurfaceAvailable = false

  constructor(options: HookRelayOptions) {
    this.socketPath = options.socketPath
    this.store = options.store
    this.decisionTimeoutMs = positiveInteger(
      options.decisionTimeoutMs,
      DEFAULT_DECISION_TIMEOUT_MS,
      'decisionTimeoutMs',
    )
    this.maxBodyBytes = positiveInteger(
      options.maxBodyBytes,
      DEFAULT_MAX_BODY_BYTES,
      'maxBodyBytes',
    )
    this.bodyReadTimeoutMs = positiveInteger(
      options.bodyReadTimeoutMs,
      DEFAULT_BODY_READ_TIMEOUT_MS,
      'bodyReadTimeoutMs',
    )
    this.maxPendingDecisions = positiveInteger(
      options.maxPendingDecisions,
      DEFAULT_MAX_PENDING_DECISIONS,
      'maxPendingDecisions',
    )
    this.maxConnections = positiveInteger(
      options.maxConnections,
      DEFAULT_MAX_CONNECTIONS,
      'maxConnections',
    )
    this.store.subscribePendingEvictions((actionIds) => {
      for (const actionId of actionIds) this.resolveWaiter(actionId, null, 'evicted', false)
    })
  }

  getHealth(): HookRelayHealth {
    return {
      state: this.server?.listening ? 'listening' : this.lastError ? 'error' : 'stopped',
      socketPath: this.socketPath,
      startedAt: this.startedAt,
      lastError: this.lastError,
    }
  }

  subscribe(listener: RelayListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setDecisionSurfaceAvailable(available: boolean): void {
    if (available === this.decisionSurfaceAvailable) return
    this.decisionSurfaceAvailable = available
    if (available) return
    for (const actionId of [...this.pending.keys()]) {
      this.resolveWaiter(actionId, null, 'surface-lost')
    }
  }

  async start(): Promise<void> {
    if (this.server?.listening) return
    await mkdir(dirname(this.socketPath), { recursive: true, mode: 0o700 })
    await prepareSocketPath(this.socketPath)

    const server = createServer((request, response) => {
      void this.handle(request, response)
    })
    server.on('connection', (socket) => {
      if (this.connections.size >= this.maxConnections) {
        this.rejectedConnections.add(socket)
        socket.end('HTTP/1.1 204 No Content\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      this.connections.add(socket)
      socket.once('close', () => this.connections.delete(socket))
    })
    this.server = server
    this.lastError = null
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => reject(error)
        server.once('error', onError)
        server.listen(this.socketPath, () => {
          server.off('error', onError)
          resolve()
        })
      })
      await chmod(this.socketPath, 0o600)
      this.startedAt = Date.now()
      server.on('error', (error) => {
        this.lastError = safeError(error)
      })
    } catch (error) {
      this.lastError = safeError(error)
      this.server = null
      server.close()
      throw error
    }
  }

  async stop(): Promise<void> {
    this.decisionSurfaceAvailable = false
    for (const actionId of [...this.pending.keys()]) {
      this.resolveWaiter(actionId, null, 'shutdown')
    }
    const server = this.server
    this.server = null
    this.startedAt = null
    if (!server) return
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    for (const socket of this.connections) socket.destroy()
    await closed
  }

  decidePermission(actionId: string, decision: PermissionDecision): boolean {
    const waiter = this.pending.get(actionId)
    if (!waiter || !validDecision(decision)) return false
    const action = this.store.getPending(actionId)
    if (
      !action ||
      (decision.behavior === 'allow' &&
        (!action.allowEligible ||
          action.configRevision === null ||
          action.configRevision !== this.store.getTrustedConfigRevision()))
    ) {
      return false
    }
    return this.resolveWaiter(actionId, decision, 'decision')
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.rejectedConnections.has(request.socket)) return
    if (request.method !== 'POST' || request.url !== '/hook') {
      respondEmpty(response, 404)
      return
    }

    let payload: unknown
    try {
      payload = JSON.parse(
        await readBoundedBody(request, this.maxBodyBytes, this.bodyReadTimeoutMs),
      )
    } catch (error) {
      if (error instanceof BodyReadTimeoutError) {
        response.setHeader('connection', 'close')
        response.once('finish', () => request.socket.destroy())
        respondEmpty(response, 204)
        return
      }
      if (isBodyTooLarge(error)) {
        response.setHeader('connection', 'close')
        response.once('finish', () => request.socket.destroy())
        respondEmpty(response, 413)
        return
      }
      respondEmpty(response, 400)
      return
    }

    const occurrenceId = `${process.pid}-${++this.occurrenceSequence}`
    const result = this.store.ingest(payload, Date.now(), occurrenceId)
    if (result.kind === 'invalid') {
      respondEmpty(response, 400)
      return
    }
    const pendingActionId = result.kind === 'applied' ? result.pendingActionId ?? null : null
    this.emit({ kind: 'ingested', result, pendingActionId })

    if (!pendingActionId) {
      respondEmpty(response, 204)
      return
    }
    if (this.pending.has(pendingActionId)) {
      this.store.resolvePending(pendingActionId)
      respondEmpty(response, 204)
      return
    }
    if (!this.decisionSurfaceAvailable || this.pending.size >= this.maxPendingDecisions) {
      this.store.resolvePending(pendingActionId)
      this.emit({
        kind: 'pending-resolved',
        actionId: pendingActionId,
        reason: this.decisionSurfaceAvailable ? 'evicted' : 'surface-lost',
      })
      respondEmpty(response, 204)
      return
    }

    const decision = await new Promise<PermissionDecision | null>((resolve) => {
      const timer = setTimeout(() => {
        this.resolveWaiter(pendingActionId, null, 'timeout')
      }, this.decisionTimeoutMs)
      timer.unref?.()
      this.pending.set(pendingActionId, { resolve, timer })
    })
    if (!decision) {
      respondEmpty(response, 204)
      return
    }

    const body = JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision,
      },
    })
    response.writeHead(200, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    })
    response.end(body)
  }

  private resolveWaiter(
    actionId: string,
    decision: PermissionDecision | null,
    reason: 'decision' | 'timeout' | 'surface-lost' | 'evicted' | 'shutdown',
    removeFromStore = true,
  ): boolean {
    const waiter = this.pending.get(actionId)
    if (!waiter) return false
    this.pending.delete(actionId)
    clearTimeout(waiter.timer)
    if (removeFromStore) this.store.resolvePending(actionId)
    waiter.resolve(decision)
    this.emit({ kind: 'pending-resolved', actionId, reason })
    return true
  }

  private emit(event: HookRelayEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch {
        // Observation UI failures must not change Codex hook behavior.
      }
    }
  }
}

async function prepareSocketPath(socketPath: string): Promise<void> {
  try {
    const stat = await lstat(socketPath)
    if (!stat.isSocket()) {
      throw new Error(`Refusing to replace non-socket path: ${socketPath}`)
    }
    if (await socketAcceptsConnections(socketPath)) {
      throw new Error('Another Control Room hook relay is already listening.')
    }
    await unlink(socketPath)
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return
    throw error
  }
}

function socketAcceptsConnections(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(socketPath)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

function readBoundedBody(
  request: IncomingMessage,
  maximum: number,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const settle = (callback: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      callback()
    }
    const timer = setTimeout(() => {
      request.pause()
      settle(() => reject(new BodyReadTimeoutError()))
    }, timeoutMs)
    timer.unref?.()
    request.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maximum) {
        request.pause()
        settle(() => reject(new BodyTooLargeError()))
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () =>
      settle(() => resolve(Buffer.concat(chunks).toString('utf8'))),
    )
    request.on('error', (error) => settle(() => reject(error)))
  })
}

function respondEmpty(response: ServerResponse, statusCode: number): void {
  response.writeHead(statusCode)
  response.end()
}

function validDecision(value: PermissionDecision): boolean {
  if (value.behavior === 'allow') return true
  return (
    value.behavior === 'deny' &&
    typeof value.message === 'string' &&
    value.message.length > 0 &&
    value.message.length <= 500
  )
}

class BodyTooLargeError extends Error {}
class BodyReadTimeoutError extends Error {}

function isBodyTooLarge(error: unknown): boolean {
  return error instanceof BodyTooLargeError
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : 'Hook relay failed.'
}

function positiveInteger(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return resolved
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

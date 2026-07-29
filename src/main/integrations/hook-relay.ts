import { chmod, lstat, mkdir, unlink } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect } from 'node:net'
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
}

export interface HookRelayEvent {
  result: HookIngestResult
  pendingActionId: string | null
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

/** A same-user, process-local relay. It has no listener when Control Room is closed. */
export class HookRelay {
  private readonly socketPath: string
  private readonly store: HookLifecycleStore
  private readonly decisionTimeoutMs: number
  private readonly maxBodyBytes: number
  private readonly listeners = new Set<RelayListener>()
  private readonly pending = new Map<string, PendingDecision>()

  private server: Server | null = null
  private startedAt: number | null = null
  private lastError: string | null = null
  private occurrenceSequence = 0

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

  async start(): Promise<void> {
    if (this.server?.listening) return
    await mkdir(dirname(this.socketPath), { recursive: true, mode: 0o700 })
    await prepareSocketPath(this.socketPath)

    const server = createServer((request, response) => {
      void this.handle(request, response)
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
    for (const [actionId, waiter] of this.pending) {
      clearTimeout(waiter.timer)
      waiter.resolve(null)
      this.store.resolvePending(actionId)
    }
    this.pending.clear()
    const server = this.server
    this.server = null
    this.startedAt = null
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  decidePermission(actionId: string, decision: PermissionDecision): boolean {
    const waiter = this.pending.get(actionId)
    if (!waiter || !validDecision(decision)) return false
    const action = this.store.getPending(actionId)
    if (!action || (decision.behavior === 'allow' && !action.inputComplete)) return false
    this.pending.delete(actionId)
    clearTimeout(waiter.timer)
    this.store.resolvePending(actionId)
    waiter.resolve(decision)
    return true
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'POST' || request.url !== '/hook') {
      respondEmpty(response, 404)
      return
    }

    let payload: unknown
    try {
      payload = JSON.parse(await readBoundedBody(request, this.maxBodyBytes))
    } catch (error) {
      respondEmpty(response, isBodyTooLarge(error) ? 413 : 400)
      return
    }

    const isPermission =
      isRecord(payload) && payload.hook_event_name === 'PermissionRequest'
    const occurrenceId = isPermission
      ? `${process.pid}-${++this.occurrenceSequence}`
      : undefined
    const result = this.store.ingest(payload, Date.now(), occurrenceId)
    if (result.kind === 'invalid') {
      respondEmpty(response, 400)
      return
    }
    const pendingActionId = result.kind === 'applied' ? result.pendingActionId ?? null : null
    const relayEvent = { result, pendingActionId }
    for (const listener of [...this.listeners]) {
      try {
        listener(relayEvent)
      } catch {
        // Observation UI failures must not change Codex hook behavior.
      }
    }

    if (!pendingActionId) {
      respondEmpty(response, 204)
      return
    }
    if (this.pending.has(pendingActionId)) {
      this.store.resolvePending(pendingActionId)
      respondEmpty(response, 204)
      return
    }

    const decision = await new Promise<PermissionDecision | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(pendingActionId)
        this.store.resolvePending(pendingActionId)
        resolve(null)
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

function readBoundedBody(request: IncomingMessage, maximum: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maximum) {
        reject(new BodyTooLargeError())
        request.destroy()
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

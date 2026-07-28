import { spawn } from 'node:child_process'

import {
  resolveCodexExecutable,
  type CodexExecutableResolverOptions,
  type ResolvedCodexExecutable,
} from './executable'
import {
  CodexConnectionError,
  CodexRequestTimeoutError,
  CodexResponseLimitError,
  JsonlRpcConnection,
  type JsonlRpcConnectionOptions,
  type RpcProcess,
} from './jsonl-rpc'
import {
  CODEX_ADAPTER_CAPABILITIES,
  CODEX_EVENT_METHODS,
  isRecord,
  type CodexAdapterCapabilities,
  type CodexClientInfo,
  type CodexEvent,
  type CodexEventMethod,
  type InitializeParams,
  type InitializeResult,
  type RpcNotification,
  type ThreadListParams,
  type ThreadListResult,
  type ThreadLoadedListParams,
  type ThreadLoadedListResult,
  type ThreadReadResult,
} from './protocol'

const DEFAULT_IDLE_TIMEOUT_MS = 3_000
const DEFAULT_CLIENT_INFO: CodexClientInfo = Object.freeze({
  name: 'codex_control_room',
  title: 'Codex Control Room',
  version: '0.1.0',
})
const EVENT_METHODS = new Set<string>(CODEX_EVENT_METHODS)

export interface CodexRuntimeInfo {
  executablePath: string
  executableSource: ResolvedCodexExecutable['source']
  version: string | null
  serverUserAgent: string
  codexHome: string
  platformFamily: string
  platformOs: string
}

export interface CodexAdapterOptions {
  executable?: CodexExecutableResolverOptions
  resolveExecutable?: () => Promise<ResolvedCodexExecutable>
  spawnProcess?: (executablePath: string) => RpcProcess
  clientInfo?: CodexClientInfo
  idleTimeoutMs?: number
  requestTimeoutMs?: number
  maxLineBytes?: number
  onProtocolError?: JsonlRpcConnectionOptions['onProtocolError']
}

export type CodexEventListener = (event: CodexEvent) => void

/**
 * Read-only, on-demand Codex app-server adapter.
 *
 * There is deliberately no generic request escape hatch. Adding resume/send
 * or steer requires an ownership design that proves this process owns the
 * relevant idle thread or exact active turn.
 */
export class CodexAdapter {
  readonly capabilities: CodexAdapterCapabilities = CODEX_ADAPTER_CAPABILITIES

  private readonly options: CodexAdapterOptions
  private readonly idleTimeoutMs: number
  private readonly listeners = new Set<CodexEventListener>()

  private connection: JsonlRpcConnection | null = null
  private connectionPromise: Promise<JsonlRpcConnection> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private activeOperations = 0
  private disposed = false
  private runtimeInfo: CodexRuntimeInfo | null = null

  constructor(options: CodexAdapterOptions = {}) {
    this.options = options
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
    if (this.idleTimeoutMs < 0 || !Number.isFinite(this.idleTimeoutMs)) {
      throw new RangeError('idleTimeoutMs must be a non-negative finite number')
    }
  }

  getRuntimeInfo(): CodexRuntimeInfo | null {
    return this.runtimeInfo ? { ...this.runtimeInfo } : null
  }

  subscribe(listener: CodexEventListener): () => void {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async listThreads(params: ThreadListParams = {}): Promise<ThreadListResult> {
    validateLimit(params.limit)
    const result = await this.invokeRead<unknown>('thread/list', { ...params })
    if (!isThreadListResult(result)) {
      throw new CodexConnectionError('Codex returned an invalid thread/list response')
    }
    return result
  }

  async readThread(threadId: string, includeTurns = true): Promise<ThreadReadResult> {
    if (!threadId.trim()) throw new TypeError('threadId must not be empty')
    const result = await this.invokeRead<unknown>('thread/read', { threadId, includeTurns })
    if (!isThreadReadResult(result)) {
      throw new CodexConnectionError('Codex returned an invalid thread/read response')
    }
    return result
  }

  async listLoadedThreads(
    params: ThreadLoadedListParams = {},
  ): Promise<ThreadLoadedListResult> {
    validateLimit(params.limit)
    const result = await this.invokeRead<unknown>('thread/loaded/list', { ...params })
    if (!isLoadedListResult(result)) {
      throw new CodexConnectionError('Codex returned an invalid thread/loaded/list response')
    }
    return result
  }

  /** Close the idle process now. A later read reconnects and reinitializes. */
  shutdown(): void {
    this.clearIdleTimer()
    this.closeCurrentConnection()
  }

  /** Permanently stop this adapter and discard all in-memory runtime state. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.listeners.clear()
    this.shutdown()
    this.runtimeInfo = null
  }

  private async invokeRead<T>(method: string, params: unknown): Promise<T> {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
    this.activeOperations += 1
    this.clearIdleTimer()

    try {
      let lastError: unknown
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let connection: JsonlRpcConnection | null = null
        try {
          connection = await this.ensureConnection()
          return await connection.request<T>(method, params)
        } catch (error) {
          lastError = error
          if (!isRetryableConnectionFailure(error) || attempt === 1) throw error
          if (connection === this.connection) this.closeCurrentConnection()
        }
      }
      throw lastError
    } finally {
      this.activeOperations -= 1
      this.scheduleIdleShutdown()
    }
  }

  private async ensureConnection(): Promise<JsonlRpcConnection> {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
    if (this.connection && !this.connection.isClosed) return this.connection
    if (this.connectionPromise) return this.connectionPromise

    const promise = this.openConnection()
    this.connectionPromise = promise
    try {
      const connection = await promise
      if (this.disposed) {
        connection.close()
        throw new CodexConnectionError('Codex adapter was disposed while connecting')
      }
      this.connection = connection
      return connection
    } finally {
      if (this.connectionPromise === promise) this.connectionPromise = null
    }
  }

  private async openConnection(): Promise<JsonlRpcConnection> {
    const executable = this.options.resolveExecutable
      ? await this.options.resolveExecutable()
      : await resolveCodexExecutable(this.options.executable)
    const child = (this.options.spawnProcess ?? defaultSpawnProcess)(executable.path)

    let connection: JsonlRpcConnection
    connection = new JsonlRpcConnection(child, {
      requestTimeoutMs: this.options.requestTimeoutMs,
      maxLineBytes: this.options.maxLineBytes,
      onNotification: (notification) => this.dispatchNotification(notification),
      onProtocolError: this.options.onProtocolError,
      onClose: () => {
        if (this.connection === connection) this.connection = null
      },
    })

    try {
      const initializeParams: InitializeParams = {
        clientInfo: this.options.clientInfo ?? DEFAULT_CLIENT_INFO,
        capabilities: {
          experimentalApi: false,
          requestAttestation: false,
        },
      }
      const initialized = await connection.request<InitializeResult>(
        'initialize',
        initializeParams,
      )
      if (!isInitializeResult(initialized)) {
        throw new CodexConnectionError('Codex returned an invalid initialize response')
      }
      await connection.notify('initialized', {})

      this.runtimeInfo = {
        executablePath: executable.path,
        executableSource: executable.source,
        version: parseCodexVersion(initialized.userAgent),
        serverUserAgent: initialized.userAgent,
        codexHome: initialized.codexHome,
        platformFamily: initialized.platformFamily,
        platformOs: initialized.platformOs,
      }
      return connection
    } catch (error) {
      connection.close()
      throw error
    }
  }

  private dispatchNotification(notification: RpcNotification): void {
    if (!EVENT_METHODS.has(notification.method)) return
    const event: CodexEvent = {
      method: notification.method as CodexEventMethod,
      params: notification.params,
    }
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch {
        // A renderer subscriber must not break request correlation.
      }
    }
  }

  private scheduleIdleShutdown(): void {
    if (this.disposed || this.activeOperations > 0 || !this.connection) return
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.activeOperations === 0) this.closeCurrentConnection()
    }, this.idleTimeoutMs)
    this.idleTimer.unref?.()
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return
    clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private closeCurrentConnection(): void {
    const connection = this.connection
    this.connection = null
    connection?.close()
  }
}

function defaultSpawnProcess(executablePath: string): RpcProcess {
  return spawn(executablePath, ['app-server', '--stdio'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  }) as RpcProcess
}

function isRetryableConnectionFailure(error: unknown): boolean {
  return (
    !(error instanceof CodexResponseLimitError) &&
    (error instanceof CodexConnectionError || error instanceof CodexRequestTimeoutError)
  )
}

function validateLimit(limit: number | null | undefined): void {
  if (limit === null || limit === undefined) return
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1_000) {
    throw new RangeError('limit must be an integer from 1 to 1000')
  }
}

function isInitializeResult(value: unknown): value is InitializeResult {
  return (
    isRecord(value) &&
    typeof value.userAgent === 'string' &&
    typeof value.codexHome === 'string' &&
    typeof value.platformFamily === 'string' &&
    typeof value.platformOs === 'string'
  )
}

function isThreadListResult(value: unknown): value is ThreadListResult {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    value.data.every((thread) => isRecord(thread) && typeof thread.id === 'string') &&
    (typeof value.nextCursor === 'string' || value.nextCursor === null) &&
    (typeof value.backwardsCursor === 'string' || value.backwardsCursor === null)
  )
}

function isThreadReadResult(value: unknown): value is ThreadReadResult {
  return isRecord(value) && isRecord(value.thread) && typeof value.thread.id === 'string'
}

function isLoadedListResult(value: unknown): value is ThreadLoadedListResult {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    value.data.every((threadId) => typeof threadId === 'string') &&
    (typeof value.nextCursor === 'string' || value.nextCursor === null)
  )
}

function parseCodexVersion(userAgent: string): string | null {
  const match = /(?:codex(?:_cli_rs|-cli)?)[\s/]+([0-9]+(?:\.[0-9]+){1,3}(?:[-+][\w.-]+)?)/i.exec(
    userAgent,
  )
  return match?.[1] ?? null
}

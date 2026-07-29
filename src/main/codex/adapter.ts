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
  type HooksListParams,
  type HooksListResult,
  type RpcNotification,
  type RpcServerRequest,
  type RpcServerRequestResult,
  type ThreadListParams,
  type ThreadListResult,
  type ThreadLoadedListParams,
  type ThreadLoadedListResult,
  type ThreadReadResult,
  type ThreadResumeResult,
  type TurnStartResult,
  type TurnSteerResult,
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
  processId: number | null
}

export interface StopEvidenceAuthorization {
  event: 'Stop'
  observedAt: number
  expiresAt: number
}

export interface StartColdTurnInput {
  threadId: string
  text: string
  stopEvidence: StopEvidenceAuthorization
}

export interface SteerOwnedTurnInput {
  threadId: string
  turnId: string
  text: string
}

export type OwnedTurnState =
  | {
      state: 'active'
      threadId: string
      turnId: string
      connectionGeneration: number
      startedAt: number
    }
  | {
      state: 'lost'
      threadId: string
      turnId: string
      connectionGeneration: number
      startedAt: number
      reason: string
    }

export type OwnedRequestKind =
  | 'commandApproval'
  | 'fileChangeApproval'
  | 'permissionsApproval'
  | 'userInput'
  | 'mcpElicitation'

export interface OwnedServerRequest {
  requestId: string
  rpcId: string | number
  kind: OwnedRequestKind
  method: string
  threadId: string
  turnId: string
  itemId: string | null
  params: Record<string, unknown>
  observedAt: number
}

export type OwnedRequestAnswer =
  | { kind: 'approval'; decision: 'accept' | 'acceptForSession' | 'decline' | 'cancel' }
  | { kind: 'permissions'; grant: boolean; scope: 'turn' | 'session' }
  | { kind: 'userInput'; answers: Record<string, string[]> }
  | { kind: 'mcpElicitation'; action: 'decline' | 'cancel' }

export type CodexOwnershipErrorCode =
  | 'invalidInput'
  | 'stopEvidenceRequired'
  | 'alreadyOwned'
  | 'resumeNotIdle'
  | 'ownershipMismatch'
  | 'outcomeUnknown'
  | 'requestMismatch'

export class CodexOwnershipError extends Error {
  readonly code: CodexOwnershipErrorCode

  constructor(code: CodexOwnershipErrorCode, message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'CodexOwnershipError'
    this.code = code
  }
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
export type OwnedStateListener = (state: OwnedTurnState | null) => void
export type OwnedRequestListener = (requests: readonly OwnedServerRequest[]) => void

interface PendingOwnedRequest {
  request: OwnedServerRequest
  resolve: (result: RpcServerRequestResult) => void
}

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

  private readConnection: JsonlRpcConnection | null = null
  private readConnectionPromise: Promise<JsonlRpcConnection> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private activeOperations = 0
  private disposed = false
  private runtimeInfo: CodexRuntimeInfo | null = null
  private ownedConnection: JsonlRpcConnection | null = null
  private ownedState: OwnedTurnState | null = null
  private ownershipStarting = false
  private ownedGeneration = 0
  private ownedIdleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly ownedStateListeners = new Set<OwnedStateListener>()
  private readonly ownedRequestListeners = new Set<OwnedRequestListener>()
  private readonly pendingOwnedRequests = new Map<string, PendingOwnedRequest>()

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

  subscribeOwnedState(listener: OwnedStateListener): () => void {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
    this.ownedStateListeners.add(listener)
    return () => this.ownedStateListeners.delete(listener)
  }

  subscribeOwnedRequests(listener: OwnedRequestListener): () => void {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
    this.ownedRequestListeners.add(listener)
    return () => this.ownedRequestListeners.delete(listener)
  }

  getOwnedTurn(): OwnedTurnState | null {
    return this.ownedState ? { ...this.ownedState } : null
  }

  getOwnedRequests(): OwnedServerRequest[] {
    return [...this.pendingOwnedRequests.values()].map(({ request }) => ({
      ...request,
      params: { ...request.params },
    }))
  }

  async startColdTurn(input: StartColdTurnInput): Promise<OwnedTurnState> {
    this.assertUsable()
    validateThreadId(input.threadId)
    validateText(input.text)
    if (
      input.stopEvidence.event !== 'Stop' ||
      !Number.isFinite(input.stopEvidence.observedAt) ||
      !Number.isFinite(input.stopEvidence.expiresAt) ||
      input.stopEvidence.expiresAt <= Date.now()
    ) {
      throw new CodexOwnershipError(
        'stopEvidenceRequired',
        'A fresh observed Stop is required before taking over a persisted task.',
      )
    }
    if (this.ownedConnection || this.ownedState || this.ownershipStarting) {
      throw new CodexOwnershipError('alreadyOwned', 'Control Room already owns a turn.')
    }

    this.ownershipStarting = true
    const generation = ++this.ownedGeneration
    let connection: JsonlRpcConnection | null = null
    try {
      connection = await this.openConnection(
        (notification) => this.dispatchOwnedNotification(notification, generation),
        (error) => this.handleOwnedClose(generation, error),
        (request) => this.handleOwnedServerRequest(request, generation),
      )
      this.ownedConnection = connection
      const resumed = await connection.request<unknown>('thread/resume', {
        threadId: input.threadId,
      })
      if (!isThreadResumeResult(resumed) || resumed.thread.id !== input.threadId) {
        throw new CodexOwnershipError(
          'resumeNotIdle',
          'Codex did not resume the exact requested task.',
        )
      }
      if (
        resumed.thread.status?.type !== 'idle' ||
        resumed.thread.canAcceptDirectInput === false
      ) {
        throw new CodexOwnershipError(
          'resumeNotIdle',
          'The resumed task is not idle and ready for direct input.',
        )
      }

      const started = await connection.request<unknown>('turn/start', {
        threadId: input.threadId,
        input: [{ type: 'text', text: input.text.trim() }],
      })
      if (!isTurnStartResult(started)) {
        throw new CodexOwnershipError('outcomeUnknown', 'Codex returned an invalid turn/start result.')
      }
      const state: OwnedTurnState = {
        state: 'active',
        threadId: input.threadId,
        turnId: started.turn.id,
        connectionGeneration: generation,
        startedAt: Date.now(),
      }
      this.setOwnedState(state)
      return { ...state }
    } catch (error) {
      if (connection === this.ownedConnection) this.ownedConnection = null
      connection?.close()
      if (error instanceof CodexOwnershipError) throw error
      throw new CodexOwnershipError(
        'outcomeUnknown',
        'The Codex write outcome is unknown. Refresh before trying again.',
        error,
      )
    } finally {
      this.ownershipStarting = false
    }
  }

  async steerOwnedTurn(input: SteerOwnedTurnInput): Promise<OwnedTurnState> {
    this.assertUsable()
    validateThreadId(input.threadId)
    validateThreadId(input.turnId)
    validateText(input.text)
    const state = this.ownedState
    const connection = this.ownedConnection
    if (
      !state ||
      state.state !== 'active' ||
      state.threadId !== input.threadId ||
      state.turnId !== input.turnId ||
      !connection
    ) {
      throw new CodexOwnershipError(
        'ownershipMismatch',
        'Steering is allowed only for the exact active turn started by Control Room.',
      )
    }
    try {
      const result = await connection.request<unknown>('turn/steer', {
        threadId: input.threadId,
        input: [{ type: 'text', text: input.text.trim() }],
        expectedTurnId: input.turnId,
      })
      if (!isTurnSteerResult(result) || result.turnId !== input.turnId) {
        throw new CodexOwnershipError(
          'ownershipMismatch',
          'Codex did not confirm the exact turn ID for steering.',
        )
      }
      return { ...state }
    } catch (error) {
      if (error instanceof CodexOwnershipError) throw error
      throw new CodexOwnershipError(
        'outcomeUnknown',
        'The steering outcome is unknown. Control Room will not resend it automatically.',
        error,
      )
    }
  }

  answerOwnedRequest(
    requestId: string,
    threadId: string,
    turnId: string,
    answer: OwnedRequestAnswer,
  ): boolean {
    const pending = this.pendingOwnedRequests.get(requestId)
    const state = this.ownedState
    if (
      !pending ||
      !state ||
      state.state !== 'active' ||
      state.threadId !== threadId ||
      state.turnId !== turnId ||
      pending.request.threadId !== threadId ||
      pending.request.turnId !== turnId
    ) {
      return false
    }
    const result = answerResultFor(pending.request, answer)
    if (!result) return false
    this.pendingOwnedRequests.delete(requestId)
    pending.resolve({ result })
    this.emitOwnedRequests()
    return true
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

  async listHooks(params: HooksListParams = {}): Promise<HooksListResult> {
    if (params.cwds) {
      if (
        params.cwds.length > 32 ||
        params.cwds.some((cwd) => typeof cwd !== 'string' || cwd.length === 0 || cwd.length > 4_096)
      ) {
        throw new RangeError('cwds must contain at most 32 bounded absolute paths')
      }
    }
    const result = await this.invokeRead<unknown>('hooks/list', {
      ...(params.cwds ? { cwds: [...params.cwds] } : {}),
    })
    if (!isHooksListResult(result)) {
      throw new CodexConnectionError('Codex returned an invalid hooks/list response')
    }
    return result
  }

  /** Close the idle process now. A later read reconnects and reinitializes. */
  shutdown(): void {
    this.clearIdleTimer()
    this.closeReadConnection()
  }

  /** Permanently stop this adapter and discard all in-memory runtime state. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.listeners.clear()
    this.ownedStateListeners.clear()
    this.ownedRequestListeners.clear()
    this.shutdown()
    this.closeOwnedConnection()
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
          if (connection === this.readConnection) this.closeReadConnection()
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
    if (this.readConnection && !this.readConnection.isClosed) return this.readConnection
    if (this.readConnectionPromise) return this.readConnectionPromise

    let opened: JsonlRpcConnection | null = null
    const promise = this.openConnection(
      (notification) => this.dispatchNotification(notification),
      () => {
        if (this.readConnection === opened) this.readConnection = null
      },
    ).then((connection) => {
      opened = connection
      return connection
    })
    this.readConnectionPromise = promise
    try {
      const connection = await promise
      if (this.disposed) {
        connection.close()
        throw new CodexConnectionError('Codex adapter was disposed while connecting')
      }
      this.readConnection = connection
      return connection
    } finally {
      if (this.readConnectionPromise === promise) this.readConnectionPromise = null
    }
  }

  private async openConnection(
    onNotification: (notification: RpcNotification) => void,
    onClose: (error: CodexConnectionError | null) => void,
    onServerRequest?: (
      request: RpcServerRequest,
    ) => Promise<RpcServerRequestResult> | RpcServerRequestResult,
  ): Promise<JsonlRpcConnection> {
    const executable = this.options.resolveExecutable
      ? await this.options.resolveExecutable()
      : await resolveCodexExecutable(this.options.executable)
    const child = (this.options.spawnProcess ?? defaultSpawnProcess)(executable.path)

    const connection = new JsonlRpcConnection(child, {
      requestTimeoutMs: this.options.requestTimeoutMs,
      maxLineBytes: this.options.maxLineBytes,
      onNotification,
      onServerRequest,
      onProtocolError: this.options.onProtocolError,
      onClose,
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
        processId: typeof child.pid === 'number' ? child.pid : null,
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

  private dispatchOwnedNotification(
    notification: RpcNotification,
    generation: number,
  ): void {
    this.dispatchNotification(notification)
    if (notification.method !== 'turn/completed' || !isRecord(notification.params)) return
    const threadId = stringValue(notification.params.threadId)
    const turn = isRecord(notification.params.turn) ? notification.params.turn : null
    const turnId = turn ? stringValue(turn.id) : null
    const state = this.ownedState
    if (
      !state ||
      state.state !== 'active' ||
      state.connectionGeneration !== generation ||
      state.threadId !== threadId ||
      state.turnId !== turnId
    ) {
      return
    }
    this.rejectOwnedRequests('The owned turn completed before this request was answered.')
    this.setOwnedState(null)
    this.clearOwnedIdleTimer()
    this.ownedIdleTimer = setTimeout(() => {
      this.ownedIdleTimer = null
      if (!this.ownedState) this.closeOwnedConnection()
    }, this.idleTimeoutMs)
    this.ownedIdleTimer.unref?.()
  }

  private handleOwnedClose(
    generation: number,
    error: CodexConnectionError | null,
  ): void {
    if (generation !== this.ownedGeneration) return
    this.ownedConnection = null
    this.rejectOwnedRequests('The owned Codex connection closed.')
    const state = this.ownedState
    if (!state || state.connectionGeneration !== generation || state.state !== 'active') return
    this.setOwnedState({
      ...state,
      state: 'lost',
      reason: error?.message ?? 'The owned Codex connection closed.',
    })
  }

  private handleOwnedServerRequest(
    rpcRequest: RpcServerRequest,
    generation: number,
  ): Promise<RpcServerRequestResult> | RpcServerRequestResult {
    const state = this.ownedState
    const params = isRecord(rpcRequest.params) ? rpcRequest.params : null
    const kind = ownedRequestKind(rpcRequest.method)
    const threadId = params ? stringValue(params.threadId) : null
    const turnId = params ? stringValue(params.turnId) : null
    if (
      !kind ||
      !params ||
      !state ||
      state.state !== 'active' ||
      state.connectionGeneration !== generation ||
      state.threadId !== threadId ||
      state.turnId !== turnId
    ) {
      return {
        error: {
          code: -32601,
          message: 'Control Room cannot safely handle this server request',
        },
      }
    }
    if (this.pendingOwnedRequests.size >= 16) {
      return {
        error: { code: -32000, message: 'Control Room pending action limit reached' },
      }
    }

    const requestId = `${generation}:${String(rpcRequest.id)}`
    if (this.pendingOwnedRequests.has(requestId)) {
      return { error: { code: -32600, message: 'Duplicate Control Room request id' } }
    }
    const request: OwnedServerRequest = {
      requestId,
      rpcId: rpcRequest.id,
      kind,
      method: rpcRequest.method,
      threadId,
      turnId,
      itemId: stringValue(params.itemId),
      params: { ...params },
      observedAt: Date.now(),
    }
    return new Promise<RpcServerRequestResult>((resolve) => {
      this.pendingOwnedRequests.set(requestId, { request, resolve })
      this.emitOwnedRequests()
    })
  }

  private setOwnedState(state: OwnedTurnState | null): void {
    this.ownedState = state
    for (const listener of [...this.ownedStateListeners]) {
      try {
        listener(state ? { ...state } : null)
      } catch {
        // Ownership observers do not control the adapter lifecycle.
      }
    }
  }

  private emitOwnedRequests(): void {
    const requests = this.getOwnedRequests()
    for (const listener of [...this.ownedRequestListeners]) {
      try {
        listener(requests)
      } catch {
        // Request observers do not control RPC response correlation.
      }
    }
  }

  private rejectOwnedRequests(message: string): void {
    for (const pending of this.pendingOwnedRequests.values()) {
      pending.resolve({ error: { code: -32600, message } })
    }
    if (this.pendingOwnedRequests.size > 0) {
      this.pendingOwnedRequests.clear()
      this.emitOwnedRequests()
    }
  }

  private closeOwnedConnection(): void {
    this.clearOwnedIdleTimer()
    const connection = this.ownedConnection
    this.ownedConnection = null
    this.rejectOwnedRequests('The owned Codex connection closed.')
    connection?.close()
  }

  private clearOwnedIdleTimer(): void {
    if (!this.ownedIdleTimer) return
    clearTimeout(this.ownedIdleTimer)
    this.ownedIdleTimer = null
  }

  private assertUsable(): void {
    if (this.disposed) throw new CodexConnectionError('Codex adapter is disposed')
  }

  private scheduleIdleShutdown(): void {
    if (this.disposed || this.activeOperations > 0 || !this.readConnection) return
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.activeOperations === 0) this.closeReadConnection()
    }, this.idleTimeoutMs)
    this.idleTimer.unref?.()
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return
    clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private closeReadConnection(): void {
    const connection = this.readConnection
    this.readConnection = null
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

function isHooksListResult(value: unknown): value is HooksListResult {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    value.data.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.cwd === 'string' &&
        Array.isArray(entry.hooks) &&
        entry.hooks.every(
          (hook) =>
            isRecord(hook) &&
            typeof hook.eventName === 'string' &&
            (typeof hook.command === 'string' || hook.command === null) &&
            typeof hook.enabled === 'boolean' &&
            typeof hook.trustStatus === 'string',
        ) &&
        Array.isArray(entry.warnings) &&
        Array.isArray(entry.errors),
    )
  )
}

function parseCodexVersion(userAgent: string): string | null {
  const match = /(?:codex(?:_cli_rs|-cli)?)[\s/]+([0-9]+(?:\.[0-9]+){1,3}(?:[-+][\w.-]+)?)/i.exec(
    userAgent,
  )
  return match?.[1] ?? null
}

function isThreadResumeResult(value: unknown): value is ThreadResumeResult {
  return (
    isRecord(value) &&
    isRecord(value.thread) &&
    typeof value.thread.id === 'string' &&
    isRecord(value.thread.status) &&
    typeof value.thread.status.type === 'string'
  )
}

function isTurnStartResult(value: unknown): value is TurnStartResult {
  return (
    isRecord(value) &&
    isRecord(value.turn) &&
    typeof value.turn.id === 'string' &&
    value.turn.id.length > 0
  )
}

function isTurnSteerResult(value: unknown): value is TurnSteerResult {
  return isRecord(value) && typeof value.turnId === 'string' && value.turnId.length > 0
}

function ownedRequestKind(method: string): OwnedRequestKind | null {
  switch (method) {
    case 'item/commandExecution/requestApproval':
      return 'commandApproval'
    case 'item/fileChange/requestApproval':
      return 'fileChangeApproval'
    case 'item/permissions/requestApproval':
      return 'permissionsApproval'
    case 'item/tool/requestUserInput':
      return 'userInput'
    case 'mcpServer/elicitation/request':
      return 'mcpElicitation'
    default:
      return null
  }
}

function answerResultFor(request: OwnedServerRequest, answer: OwnedRequestAnswer): unknown | null {
  const kind = request.kind
  if (kind === 'commandApproval' || kind === 'fileChangeApproval') {
    if (answer.kind !== 'approval') return null
    if (
      kind === 'commandApproval' &&
      Array.isArray(request.params.availableDecisions) &&
      !request.params.availableDecisions.some((decision) => decision === answer.decision)
    ) {
      return null
    }
    return { decision: answer.decision }
  }
  if (kind === 'permissionsApproval') {
    if (answer.kind !== 'permissions') return null
    const requested = isRecord(request.params.permissions) ? request.params.permissions : {}
    const granted = Object.fromEntries(
      ['network', 'fileSystem'].flatMap((key) =>
        answer.grant && isRecord(requested[key]) ? [[key, requested[key]]] : [],
      ),
    )
    return {
      permissions: granted,
      scope: answer.scope,
    }
  }
  if (kind === 'userInput') {
    if (answer.kind !== 'userInput') return null
    const answers = Object.fromEntries(
      Object.entries(answer.answers).map(([id, values]) => [id, { answers: values }]),
    )
    return { answers }
  }
  if (kind === 'mcpElicitation' && answer.kind === 'mcpElicitation') {
    return { action: answer.action, content: null, _meta: null }
  }
  return null
}

function validateThreadId(value: string): void {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(value)) {
    throw new CodexOwnershipError('invalidInput', 'Task and turn IDs must be canonical IDs.')
  }
}

function validateText(value: string): void {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 100_000) {
    throw new CodexOwnershipError(
      'invalidInput',
      'Input must contain between 1 and 100000 characters.',
    )
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

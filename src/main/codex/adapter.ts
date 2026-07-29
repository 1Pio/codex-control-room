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
      transportActive: boolean
    }

export type OwnedRequestKind =
  | 'commandApproval'
  | 'fileChangeApproval'
  | 'permissionsApproval'
  | 'userInput'
  | 'mcpElicitation'

export type OwnedRequestAllowedDecision =
  | 'accept'
  | 'acceptForSession'
  | 'decline'
  | 'cancel'
  | 'grantTurn'
  | 'grantSession'
  | 'deny'
  | 'submit'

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
  status: 'pending' | 'answering'
  securityContextComplete: boolean
  allowedDecisions: OwnedRequestAllowedDecision[]
  answerabilityReason: string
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
  | 'desktopConflict'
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
  assertDesktopAbsentBeforeTurnStart?: () => boolean | Promise<boolean>
}

export type CodexEventListener = (event: CodexEvent) => void
export type OwnedStateListener = (state: OwnedTurnState | null) => void
export type OwnedRequestListener = (requests: readonly OwnedServerRequest[]) => void

interface PendingOwnedRequest {
  request: OwnedServerRequest
  resolve: (result: RpcServerRequestResult) => void
}

interface HeldProvisionalOwnedRequest {
  rpcRequest: RpcServerRequest
  resolve: (result: RpcServerRequestResult) => void
}

interface ProvisionalOwnedStart {
  generation: number
  threadId: string
  requests: Map<string, HeldProvisionalOwnedRequest>
}

/**
 * On-demand Codex app-server adapter with two explicit authority lanes.
 *
 * Ambient Desktop tasks are read-only. Mutations are available only on an
 * exact turn started and continuously correlated by this adapter connection.
 * There is deliberately no generic request escape hatch.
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
  private provisionalOwnedStart: ProvisionalOwnedStart | null = null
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

  hasOwnedTransportObligation(): boolean {
    return (
      this.ownershipStarting ||
      this.ownedState?.state === 'active' ||
      (this.ownedState?.state === 'lost' && this.ownedState.transportActive)
    )
  }

  getOwnedRequests(): OwnedServerRequest[] {
    return [...this.pendingOwnedRequests.values()].map(({ request }) => ({
      ...request,
      params: { ...request.params },
      allowedDecisions: [...request.allowedDecisions],
    }))
  }

  revokeOwnedTurn(
    threadId: string,
    turnId: string,
    reason: string,
    expectedGeneration: number,
  ): boolean {
    const state = this.ownedState
    if (
      !state ||
      state.state !== 'active' ||
      state.threadId !== threadId ||
      state.turnId !== turnId ||
      state.connectionGeneration !== expectedGeneration
    ) {
      return false
    }
    this.setOwnedState({
      ...state,
      state: 'lost',
      reason: reason.slice(0, 300),
      transportActive: true,
    })
    return true
  }

  releaseLostOwnedTurn(threadId: string, turnId: string): boolean {
    const state = this.ownedState
    if (
      !state ||
      state.state !== 'lost' ||
      state.threadId !== threadId ||
      state.turnId !== turnId ||
      this.ownedConnection ||
      state.transportActive
    ) {
      return false
    }
    this.setOwnedState(null)
    return true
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
      if (
        !isThreadResumeResult(resumed) ||
        resumed.thread.id !== input.threadId ||
        resumed.thread.sessionId !== input.threadId
      ) {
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

      if (input.stopEvidence.expiresAt <= Date.now()) {
        throw new CodexOwnershipError(
          'stopEvidenceRequired',
          'The observed Stop expired before Control Room could start the turn.',
        )
      }
      const assertDesktopAbsent = this.options.assertDesktopAbsentBeforeTurnStart
      if (!assertDesktopAbsent) {
        throw new CodexOwnershipError(
          'desktopConflict',
          'Control Room could not verify that ChatGPT Desktop is absent before starting the turn.',
        )
      }
      let desktopAbsent: boolean
      try {
        desktopAbsent = await assertDesktopAbsent()
      } catch (error) {
        throw new CodexOwnershipError(
          'desktopConflict',
          'Control Room could not verify that ChatGPT Desktop is absent before starting the turn.',
          error,
        )
      }
      if (desktopAbsent !== true) {
        throw new CodexOwnershipError(
          'desktopConflict',
          'ChatGPT Desktop reopened before Control Room could start the turn.',
        )
      }

      this.provisionalOwnedStart = {
        generation,
        threadId: input.threadId,
        requests: new Map(),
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
      this.promoteProvisionalOwnedRequests(state)
      return { ...state }
    } catch (error) {
      this.rejectProvisionalOwnedRequests(
        generation,
        'Control Room could not correlate this request to a confirmed owned turn.',
      )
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
      (state.state !== 'active' && !state.transportActive) ||
      state.threadId !== threadId ||
      state.turnId !== turnId ||
      pending.request.threadId !== threadId ||
      pending.request.turnId !== turnId
    ) {
      return false
    }
    const result = answerResultFor(pending.request, answer)
    if (!result) return false
    pending.request.status = 'answering'
    pending.request.allowedDecisions = []
    pending.request.answerabilityReason =
      'Answer submitted to the owned Codex transport; awaiting exact resolution.'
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
    this.ownedState = null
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
    if (notification.method === 'serverRequest/resolved') {
      this.resolveOwnedServerRequest(notification.params, generation)
      return
    }
    if (notification.method !== 'turn/completed' || !isRecord(notification.params)) return
    const threadId = stringValue(notification.params.threadId)
    const turn = isRecord(notification.params.turn) ? notification.params.turn : null
    const turnId = turn ? stringValue(turn.id) : null
    const state = this.ownedState
    if (
      !state ||
      state.connectionGeneration !== generation ||
      state.threadId !== threadId ||
      state.turnId !== turnId
    ) {
      return
    }
    this.rejectOwnedRequests('The owned turn completed before this request was answered.')
    if (state.state === 'active') this.setOwnedState(null)
    else this.setOwnedState({ ...state, transportActive: false })
    this.clearOwnedIdleTimer()
    this.ownedIdleTimer = setTimeout(() => {
      this.ownedIdleTimer = null
      if (!this.ownedState || this.ownedState.state === 'lost') this.closeOwnedConnection()
    }, this.idleTimeoutMs)
    this.ownedIdleTimer.unref?.()
  }

  private handleOwnedClose(
    generation: number,
    error: CodexConnectionError | null,
  ): void {
    if (generation !== this.ownedGeneration) return
    this.ownedConnection = null
    this.rejectProvisionalOwnedRequests(
      generation,
      'The owned Codex connection closed before the turn was confirmed.',
    )
    this.rejectOwnedRequests('The owned Codex connection closed.')
    const state = this.ownedState
    if (!state || state.connectionGeneration !== generation) return
    this.setOwnedState(
      state.state === 'active'
        ? {
            ...state,
            state: 'lost',
            reason: error?.message ?? 'The owned Codex connection closed.',
            transportActive: false,
          }
        : { ...state, transportActive: false },
    )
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
    if (!kind || !params || !threadId || !turnId) {
      return {
        error: {
          code: -32601,
          message: 'Control Room cannot safely handle this server request',
        },
      }
    }

    if (!state) {
      return this.holdProvisionalOwnedRequest(
        rpcRequest,
        generation,
        kind,
        params,
        threadId,
      )
    }
    if (
      (state.state !== 'active' && !state.transportActive) ||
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

    return new Promise<RpcServerRequestResult>((resolve) => {
      const error = this.registerOwnedServerRequest(
        rpcRequest,
        generation,
        kind,
        params,
        resolve,
      )
      if (error) resolve(error)
    })
  }

  private holdProvisionalOwnedRequest(
    rpcRequest: RpcServerRequest,
    generation: number,
    kind: OwnedRequestKind,
    params: Record<string, unknown>,
    threadId: string,
  ): Promise<RpcServerRequestResult> | RpcServerRequestResult {
    const provisional = this.provisionalOwnedStart
    if (
      !this.ownershipStarting ||
      !provisional ||
      provisional.generation !== generation ||
      provisional.threadId !== threadId ||
      !provisionalRequestIsStructurallyComplete(kind, params)
    ) {
      return {
        error: {
          code: -32601,
          message: 'Control Room cannot safely handle this server request',
        },
      }
    }
    if (this.pendingOwnedRequests.size + provisional.requests.size >= 16) {
      return {
        error: { code: -32000, message: 'Control Room pending action limit reached' },
      }
    }

    const requestId = `${generation}:${rpcIdKey(rpcRequest.id)}`
    if (
      this.pendingOwnedRequests.has(requestId) ||
      provisional.requests.has(requestId)
    ) {
      return { error: { code: -32600, message: 'Duplicate Control Room request id' } }
    }

    return new Promise<RpcServerRequestResult>((resolve) => {
      provisional.requests.set(requestId, { rpcRequest, resolve })
    })
  }

  private registerOwnedServerRequest(
    rpcRequest: RpcServerRequest,
    generation: number,
    kind: OwnedRequestKind,
    params: Record<string, unknown>,
    resolve: (result: RpcServerRequestResult) => void,
  ): RpcServerRequestResult | null {
    const threadId = stringValue(params.threadId)
    const turnId = stringValue(params.turnId)
    if (!threadId || !turnId) {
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
    const requestId = `${generation}:${rpcIdKey(rpcRequest.id)}`
    if (this.pendingOwnedRequests.has(requestId)) {
      return { error: { code: -32600, message: 'Duplicate Control Room request id' } }
    }
    const answerability = ownedRequestAnswerability(kind, params)
    if (answerability.allowedDecisions.length === 0) {
      return {
        error: {
          code: -32602,
          message: 'Control Room has no safe response for this request profile',
        },
      }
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
      status: 'pending',
      securityContextComplete: answerability.securityContextComplete,
      allowedDecisions: answerability.allowedDecisions,
      answerabilityReason: answerability.reason,
    }
    this.pendingOwnedRequests.set(requestId, { request, resolve })
    this.emitOwnedRequests()
    return null
  }

  private promoteProvisionalOwnedRequests(state: Extract<OwnedTurnState, { state: 'active' }>): void {
    const provisional = this.provisionalOwnedStart
    if (
      !provisional ||
      provisional.generation !== state.connectionGeneration ||
      provisional.threadId !== state.threadId
    ) {
      return
    }
    this.provisionalOwnedStart = null
    for (const held of provisional.requests.values()) {
      const params = isRecord(held.rpcRequest.params) ? held.rpcRequest.params : null
      const kind = ownedRequestKind(held.rpcRequest.method)
      if (
        !params ||
        !kind ||
        stringValue(params.threadId) !== state.threadId ||
        stringValue(params.turnId) !== state.turnId
      ) {
        held.resolve({
          error: {
            code: -32601,
            message: 'Control Room could not correlate this request to the confirmed owned turn',
          },
        })
        continue
      }
      const error = this.registerOwnedServerRequest(
        held.rpcRequest,
        state.connectionGeneration,
        kind,
        params,
        held.resolve,
      )
      if (error) held.resolve(error)
    }
  }

  private rejectProvisionalOwnedRequests(generation: number, message: string): void {
    const provisional = this.provisionalOwnedStart
    if (!provisional || provisional.generation !== generation) return
    this.provisionalOwnedStart = null
    for (const held of provisional.requests.values()) {
      held.resolve({ error: { code: -32600, message } })
    }
  }

  private resolveOwnedServerRequest(paramsValue: unknown, generation: number): void {
    const params = isRecord(paramsValue) ? paramsValue : null
    const threadId = params ? stringValue(params.threadId) : null
    const requestId = params?.requestId
    if (
      !params ||
      !threadId ||
      (typeof requestId !== 'string' && typeof requestId !== 'number') ||
      !Number.isFinite(typeof requestId === 'number' ? requestId : 0)
    ) {
      return
    }
    const state = this.ownedState
    if (
      !state ||
      state.connectionGeneration !== generation ||
      state.threadId !== threadId
    ) {
      return
    }
    const localRequestId = `${generation}:${rpcIdKey(requestId)}`
    const pending = this.pendingOwnedRequests.get(localRequestId)
    if (
      !pending ||
      pending.request.threadId !== threadId ||
      pending.request.turnId !== state.turnId ||
      pending.request.rpcId !== requestId
    ) {
      return
    }
    if (pending.request.status === 'pending') {
      pending.resolve({
        error: { code: -32600, message: 'Codex resolved this request elsewhere.' },
      })
    }
    this.pendingOwnedRequests.delete(localRequestId)
    this.emitOwnedRequests()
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
    this.rejectProvisionalOwnedRequests(
      this.ownedGeneration,
      'The owned Codex connection closed before the turn was confirmed.',
    )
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
            typeof hook.key === 'string' &&
            typeof hook.eventName === 'string' &&
            typeof hook.handlerType === 'string' &&
            (typeof hook.matcher === 'string' || hook.matcher === null) &&
            (typeof hook.command === 'string' || hook.command === null) &&
            typeof hook.timeoutSec === 'number' &&
            Number.isFinite(hook.timeoutSec) &&
            (typeof hook.statusMessage === 'string' || hook.statusMessage === null) &&
            ((typeof hook.additionalContextLimit === 'number' &&
              Number.isFinite(hook.additionalContextLimit)) ||
              hook.additionalContextLimit === null) &&
            typeof hook.sourcePath === 'string' &&
            typeof hook.source === 'string' &&
            (typeof hook.pluginId === 'string' || hook.pluginId === null) &&
            typeof hook.displayOrder === 'number' &&
            Number.isFinite(hook.displayOrder) &&
            typeof hook.enabled === 'boolean' &&
            typeof hook.isManaged === 'boolean' &&
            typeof hook.currentHash === 'string' &&
            typeof hook.trustStatus === 'string',
        ) &&
        Array.isArray(entry.warnings) &&
        entry.warnings.every((warning) => typeof warning === 'string') &&
        Array.isArray(entry.errors) &&
        entry.errors.every(
          (error) =>
            isRecord(error) &&
            typeof error.path === 'string' &&
            typeof error.message === 'string',
        ),
    )
  )
}

function parseCodexVersion(userAgent: string): string | null {
  const patterns = [
    /^codex desktop\/([0-9]+(?:\.[0-9]+){1,3}(?:[-+][\w.-]+)?)(?:\s|$)/i,
    /^codex(?:_cli_rs|-cli)?[\s/]+([0-9]+(?:\.[0-9]+){1,3}(?:[-+][\w.-]+)?)(?:\s|$)/i,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(userAgent)
    if (match) return match[1]
  }
  return null
}

function isThreadResumeResult(value: unknown): value is ThreadResumeResult {
  return (
    isRecord(value) &&
    isRecord(value.thread) &&
    typeof value.thread.id === 'string' &&
    typeof value.thread.sessionId === 'string' &&
    isRecord(value.thread.status) &&
    typeof value.thread.status.type === 'string'
  )
}

function isTurnStartResult(value: unknown): value is TurnStartResult {
  return (
    isRecord(value) &&
    isRecord(value.turn) &&
    typeof value.turn.id === 'string' &&
    /^[A-Za-z0-9-]{8,80}$/.test(value.turn.id)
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
  if (request.status !== 'pending') return null
  const kind = request.kind
  if (kind === 'commandApproval' || kind === 'fileChangeApproval') {
    if (answer.kind !== 'approval') return null
    if (!request.allowedDecisions.includes(answer.decision)) return null
    return { decision: answer.decision }
  }
  if (kind === 'permissionsApproval') {
    if (answer.kind !== 'permissions') return null
    const permissionDecision = answer.grant
      ? answer.scope === 'session'
        ? 'grantSession'
        : 'grantTurn'
      : 'deny'
    if (!request.allowedDecisions.includes(permissionDecision)) return null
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
    if (
      answer.kind !== 'userInput' ||
      !request.allowedDecisions.includes('submit') ||
      !answersMatchQuestions(request.params.questions, answer.answers)
    ) {
      return null
    }
    const answers = Object.fromEntries(
      Object.entries(answer.answers).map(([id, values]) => [id, { answers: values }]),
    )
    return { answers }
  }
  if (kind === 'mcpElicitation' && answer.kind === 'mcpElicitation') {
    if (!request.allowedDecisions.includes(answer.action)) return null
    return { action: answer.action, content: null, _meta: null }
  }
  return null
}

function ownedRequestAnswerability(
  kind: OwnedRequestKind,
  params: Record<string, unknown>,
): {
  securityContextComplete: boolean
  allowedDecisions: OwnedRequestAllowedDecision[]
  reason: string
} {
  const exactParams = exactBoundedJson(params, 64 * 1024)
  const bounded = exactParams !== null
  if (kind === 'commandApproval') {
    const contextComplete =
      bounded &&
      validApprovalBase(params) &&
      Object.prototype.hasOwnProperty.call(params, 'environmentId') &&
      (typeof params.environmentId === 'string' || params.environmentId === null) &&
      validOptionalCommandFields(params) &&
      ((nonEmptyString(params.command) &&
        typeof params.cwd === 'string' &&
        params.cwd.length > 0) ||
        validNetworkApprovalContext(params.networkApprovalContext))
    const runtimeDecisions: OwnedRequestAllowedDecision[] = Array.isArray(
      params.availableDecisions,
    )
      ? [...new Set(params.availableDecisions.filter(isScalarApprovalDecision))]
      : ['decline', 'cancel']
    const allowedDecisions = runtimeDecisions.filter(
      (decision) =>
        contextComplete || (decision !== 'accept' && decision !== 'acceptForSession'),
    )
    return {
      securityContextComplete: contextComplete,
      allowedDecisions,
      reason: contextComplete
        ? 'Exact command or network context is available.'
        : bounded
          ? 'Accept is unavailable because the command security context is incomplete.'
          : 'Accept is unavailable because exact request details exceed the safe display limit.',
    }
  }
  if (kind === 'fileChangeApproval') {
    return {
      securityContextComplete: false,
      allowedDecisions: ['decline', 'cancel'],
      reason: 'Accept is unavailable without an exact diff correlated to this request.',
    }
  }
  if (kind === 'permissionsApproval') {
    const permissions = isRecord(params.permissions) ? params.permissions : null
    const profileComplete = Boolean(
      permissions &&
        validPermissionProfile(permissions) &&
        (isRecord(permissions.network) || isRecord(permissions.fileSystem)),
    )
    const contextComplete =
      bounded &&
      hasOnlyKeys(params, [
        'threadId',
        'turnId',
        'itemId',
        'environmentId',
        'startedAtMs',
        'cwd',
        'reason',
        'permissions',
      ]) &&
      validApprovalBase(params) &&
      typeof params.cwd === 'string' &&
      params.cwd.length > 0 &&
      (typeof params.environmentId === 'string' || params.environmentId === null) &&
      (typeof params.reason === 'string' || params.reason === null) &&
      profileComplete
    return {
      securityContextComplete: contextComplete,
      allowedDecisions: contextComplete
        ? ['grantTurn', 'grantSession', 'deny']
        : ['deny'],
      reason: contextComplete
        ? 'The full requested permission profile is available.'
        : bounded
          ? 'Grant is unavailable because the requested permission profile is incomplete.'
          : 'Grant is unavailable because exact request details exceed the safe display limit.',
    }
  }
  if (kind === 'userInput') {
    const complete =
      bounded &&
      hasOnlyKeys(params, [
        'threadId',
        'turnId',
        'itemId',
        'questions',
        'autoResolutionMs',
      ]) &&
      nonEmptyString(params.itemId) &&
      Object.prototype.hasOwnProperty.call(params, 'autoResolutionMs') &&
      (params.autoResolutionMs === null ||
        (typeof params.autoResolutionMs === 'number' &&
          Number.isFinite(params.autoResolutionMs))) &&
      validUserInputQuestions(params.questions)
    return {
      securityContextComplete: complete,
      allowedDecisions: complete ? ['submit'] : [],
      reason: complete
        ? 'All exact question identifiers and choices are available.'
        : 'Answering is unavailable because the question set is incomplete or oversized.',
    }
  }
  return {
    securityContextComplete: bounded,
    allowedDecisions: ['decline', 'cancel'],
    reason: 'Control Room only supports declining or cancelling MCP elicitation.',
  }
}

function provisionalRequestIsStructurallyComplete(
  kind: OwnedRequestKind,
  params: Record<string, unknown>,
): boolean {
  if (
    !nonEmptyString(params.threadId) ||
    !nonEmptyString(params.turnId) ||
    exactBoundedJson(params, 64 * 1024) === null
  ) {
    return false
  }
  const answerability = ownedRequestAnswerability(kind, params)
  if (answerability.allowedDecisions.length === 0) return false
  if (kind === 'fileChangeApproval') return validApprovalBase(params)
  if (kind === 'mcpElicitation') return answerability.securityContextComplete
  return answerability.securityContextComplete
}

function validApprovalBase(params: Record<string, unknown>): boolean {
  return (
    nonEmptyString(params.threadId) &&
    nonEmptyString(params.turnId) &&
    nonEmptyString(params.itemId) &&
    typeof params.startedAtMs === 'number' &&
    Number.isFinite(params.startedAtMs)
  )
}

function validOptionalCommandFields(params: Record<string, unknown>): boolean {
  return (
    hasOnlyKeys(params, [
      'threadId',
      'turnId',
      'itemId',
      'startedAtMs',
      'approvalId',
      'environmentId',
      'reason',
      'networkApprovalContext',
      'command',
      'cwd',
      'commandActions',
      'additionalPermissions',
      'proposedExecpolicyAmendment',
      'proposedNetworkPolicyAmendments',
      'availableDecisions',
    ]) &&
    optionalNullableString(params, 'approvalId') &&
    optionalNullableString(params, 'reason') &&
    optionalNullableString(params, 'environmentId') &&
    optionalNullablePermissionProfile(params, 'additionalPermissions') &&
    optionalNullableRecord(params, 'proposedExecpolicyAmendment') &&
    optionalNullableCommandActions(params, 'commandActions') &&
    optionalNullableRecordArray(params, 'proposedNetworkPolicyAmendments') &&
    optionalKnownDecisionArray(params, 'availableDecisions')
  )
}

function optionalNullablePermissionProfile(
  value: Record<string, unknown>,
  key: string,
): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    (isRecord(value[key]) && validPermissionProfile(value[key]))
  )
}

function validPermissionProfile(value: Record<string, unknown>): boolean {
  if (
    Object.keys(value).some((key) => key !== 'network' && key !== 'fileSystem') ||
    !Object.prototype.hasOwnProperty.call(value, 'network') ||
    !Object.prototype.hasOwnProperty.call(value, 'fileSystem')
  ) {
    return false
  }
  const network = value.network
  if (
    network !== null &&
    (!isRecord(network) ||
      Object.keys(network).some((key) => key !== 'enabled') ||
      !Object.prototype.hasOwnProperty.call(network, 'enabled') ||
      (network.enabled !== null && typeof network.enabled !== 'boolean'))
  ) {
    return false
  }
  const fileSystem = value.fileSystem
  if (fileSystem === null) return true
  if (
    !isRecord(fileSystem) ||
    Object.keys(fileSystem).some(
      (key) => !['read', 'write', 'globScanMaxDepth', 'entries'].includes(key),
    ) ||
    !Object.prototype.hasOwnProperty.call(fileSystem, 'read') ||
    !Object.prototype.hasOwnProperty.call(fileSystem, 'write') ||
    !nullableStringArray(fileSystem.read) ||
    !nullableStringArray(fileSystem.write) ||
    (fileSystem.globScanMaxDepth !== undefined &&
      (typeof fileSystem.globScanMaxDepth !== 'number' ||
        !Number.isSafeInteger(fileSystem.globScanMaxDepth) ||
        fileSystem.globScanMaxDepth <= 0)) ||
    (fileSystem.entries !== undefined &&
      (!Array.isArray(fileSystem.entries) ||
        !fileSystem.entries.every(validFileSystemEntry)))
  ) {
    return false
  }
  return true
}

function nullableStringArray(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
}

function validFileSystemEntry(value: unknown): boolean {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['path', 'access']) ||
    (value.access !== 'read' && value.access !== 'write' && value.access !== 'deny') ||
    !isRecord(value.path)
  ) {
    return false
  }
  const path = value.path
  return (
    (path.type === 'path' &&
      hasOnlyKeys(path, ['type', 'path']) &&
      typeof path.path === 'string') ||
    (path.type === 'glob_pattern' &&
      hasOnlyKeys(path, ['type', 'pattern']) &&
      typeof path.pattern === 'string') ||
    (path.type === 'special' &&
      hasOnlyKeys(path, ['type', 'value']) &&
      validSpecialPath(path.value))
  )
}

function validSpecialPath(value: unknown): boolean {
  if (!isRecord(value) || typeof value.kind !== 'string') return false
  if (['root', 'minimal', 'tmpdir', 'slash_tmp'].includes(value.kind)) {
    return hasOnlyKeys(value, ['kind'])
  }
  if (value.kind === 'project_roots') {
    return (
      hasOnlyKeys(value, ['kind', 'subpath']) &&
      (value.subpath === null || typeof value.subpath === 'string')
    )
  }
  return (
    value.kind === 'unknown' &&
    hasOnlyKeys(value, ['kind', 'path', 'subpath']) &&
    typeof value.path === 'string' &&
    (value.subpath === null || typeof value.subpath === 'string')
  )
}

function optionalNullableCommandActions(
  value: Record<string, unknown>,
  key: string,
): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    (Array.isArray(value[key]) && value[key].every(validCommandAction))
  )
}

function validCommandAction(value: unknown): boolean {
  if (!isRecord(value) || typeof value.command !== 'string') return false
  switch (value.type) {
    case 'read':
      return (
        hasOnlyKeys(value, ['type', 'command', 'name', 'path']) &&
        typeof value.name === 'string' &&
        typeof value.path === 'string'
      )
    case 'listFiles':
      return (
        hasOnlyKeys(value, ['type', 'command', 'path']) &&
        (value.path === null || typeof value.path === 'string')
      )
    case 'search':
      return (
        hasOnlyKeys(value, ['type', 'command', 'query', 'path']) &&
        (value.query === null || typeof value.query === 'string') &&
        (value.path === null || typeof value.path === 'string')
      )
    case 'unknown':
      return hasOnlyKeys(value, ['type', 'command'])
    default:
      return false
  }
}

function optionalNullableString(value: Record<string, unknown>, key: string): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    typeof value[key] === 'string'
  )
}

function optionalNullableRecord(value: Record<string, unknown>, key: string): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    isRecord(value[key])
  )
}

function optionalNullableRecordArray(value: Record<string, unknown>, key: string): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    (Array.isArray(value[key]) && value[key].every(isRecord))
  )
}

function optionalKnownDecisionArray(value: Record<string, unknown>, key: string): boolean {
  return (
    !Object.prototype.hasOwnProperty.call(value, key) ||
    value[key] === null ||
    (Array.isArray(value[key]) &&
      value[key].every(
        (decision) =>
          decision === 'accept' ||
          decision === 'acceptForSession' ||
          decision === 'decline' ||
          decision === 'cancel' ||
          isRecord(decision),
      ))
  )
}

function isScalarApprovalDecision(value: unknown): value is
  | 'accept'
  | 'acceptForSession'
  | 'decline'
  | 'cancel' {
  return (
    value === 'accept' ||
    value === 'acceptForSession' ||
    value === 'decline' ||
    value === 'cancel'
  )
}

function validNetworkApprovalContext(value: unknown): boolean {
  return (
    isRecord(value) &&
    nonEmptyString(value.host) &&
    (value.protocol === 'http' ||
      value.protocol === 'https' ||
      value.protocol === 'socks5Tcp' ||
      value.protocol === 'socks5Udp')
  )
}

function validUserInputQuestions(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0 || value.length > 3) return false
  const ids = new Set<string>()
  for (const question of value) {
    if (
      !isRecord(question) ||
      !hasOnlyKeys(question, [
        'id',
        'header',
        'question',
        'isOther',
        'isSecret',
        'options',
      ]) ||
      !nonEmptyString(question.id) ||
      question.id.length > 200 ||
      ids.has(question.id) ||
      !nonEmptyString(question.header) ||
      !nonEmptyString(question.question) ||
      typeof question.isOther !== 'boolean' ||
      typeof question.isSecret !== 'boolean' ||
      !(
        question.options === null ||
        (Array.isArray(question.options) &&
          question.options.length > 0 &&
          question.options.length <= 20 &&
          question.options.every(
            (option) =>
              isRecord(option) &&
              hasOnlyKeys(option, ['label', 'description']) &&
              nonEmptyString(option.label) &&
              option.label.length <= 200 &&
              typeof option.description === 'string' &&
              option.description.length <= 4_000,
          ) &&
          new Set(
            question.options.map((option) =>
              isRecord(option) && typeof option.label === 'string' ? option.label : '',
            ),
          ).size === question.options.length)
      )
    ) {
      return false
    }
    ids.add(question.id)
  }
  return true
}

function answersMatchQuestions(
  questions: unknown,
  answers: Record<string, string[]>,
): boolean {
  if (!validUserInputQuestions(questions)) return false
  const exactQuestions = questions as Array<Record<string, unknown>>
  const ids = exactQuestions.map((question) => String(question.id))
  const answerKeys = Object.keys(answers)
  return (
    answerKeys.length === ids.length &&
    exactQuestions.every((question) => {
      const id = String(question.id)
      const values = answers[id]
      if (
        !Object.prototype.hasOwnProperty.call(answers, id) ||
        !Array.isArray(values) ||
        values.length === 0 ||
        values.length > 16 ||
        !values.every(
          (answer) => typeof answer === 'string' && answer.length > 0 && answer.length <= 4_000,
        )
      ) {
        return false
      }
      if (question.options === null || question.isOther === true) return true
      const labels = new Set(
        (question.options as Array<Record<string, unknown>>).map((option) =>
          String(option.label),
        ),
      )
      return values.every((answer) => labels.has(answer))
    })
  )
}

function exactBoundedJson(value: unknown, maximum: number, depth = 0): string | null {
  if (depth > 30) return null
  let encoded: string
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    encoded = JSON.stringify(value)
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    encoded = JSON.stringify(value)
  } else if (Array.isArray(value)) {
    const values = value.map((entry) => exactBoundedJson(entry, maximum, depth + 1))
    if (values.some((entry) => entry === null)) return null
    encoded = `[${values.join(',')}]`
  } else if (isRecord(value)) {
    const entries: string[] = []
    for (const key of Object.keys(value).sort()) {
      const entry = exactBoundedJson(value[key], maximum, depth + 1)
      if (entry === null) return null
      entries.push(`${JSON.stringify(key)}:${entry}`)
    }
    encoded = `{${entries.join(',')}}`
  } else {
    return null
  }
  return encoded.length <= maximum ? encoded : null
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys)
  return Object.keys(value).every((key) => allowed.has(key))
}

function rpcIdKey(value: string | number): string {
  return typeof value === 'number' ? `n:${value}` : `s:${value}`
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

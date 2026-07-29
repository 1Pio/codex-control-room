export type JsonObject = Record<string, unknown>

export type RpcId = number | string

export interface RpcRequest {
  id: RpcId
  method: string
  params?: unknown
}

export interface RpcNotification {
  method: string
  params?: unknown
}

export interface RpcServerRequest {
  id: RpcId
  method: string
  params?: unknown
}

export type RpcServerRequestResult =
  | { result: unknown }
  | { error: RpcErrorPayload }

export interface RpcErrorPayload {
  code: number
  message: string
  data?: unknown
}

export interface RpcSuccessResponse {
  id: RpcId
  result: unknown
}

export interface RpcErrorResponse {
  id: RpcId
  error: RpcErrorPayload
}

export type RpcResponse = RpcSuccessResponse | RpcErrorResponse

export interface CodexClientInfo {
  name: string
  title: string | null
  version: string
}

export interface InitializeParams {
  clientInfo: CodexClientInfo
  capabilities: {
    experimentalApi: false
    requestAttestation: false
    optOutNotificationMethods?: string[] | null
  } | null
}

export interface InitializeResult {
  userAgent: string
  codexHome: string
  platformFamily: string
  platformOs: string
}

export type ThreadStatus =
  | { type: 'notLoaded' }
  | { type: 'idle' }
  | { type: 'systemError' }
  | {
      type: 'active'
      activeFlags: Array<'waitingOnApproval' | 'waitingOnUserInput'>
    }

export interface CodexThread {
  id: string
  sessionId: string
  forkedFromId: string | null
  parentThreadId: string | null
  preview: string
  ephemeral: boolean
  modelProvider: string
  createdAt: number
  updatedAt: number
  recencyAt: number | null
  status: ThreadStatus
  path: string | null
  cwd: string
  cliVersion: string
  source: unknown
  threadSource: unknown | null
  agentNickname: string | null
  agentRole: string | null
  gitInfo: unknown | null
  name: string | null
  turns: unknown[]
  canAcceptDirectInput?: boolean
  [key: string]: unknown
}

export interface ThreadResumeResult {
  thread: CodexThread
}

export interface TurnStartResult {
  turn: { id: string; status: string; [key: string]: unknown }
}

export interface TurnSteerResult {
  turnId: string
}

export type ThreadSortKey = 'created_at' | 'updated_at' | 'recency_at'
export type SortDirection = 'asc' | 'desc'
export type ThreadSourceKind =
  | 'cli'
  | 'vscode'
  | 'exec'
  | 'appServer'
  | 'subAgent'
  | 'subAgentReview'
  | 'subAgentCompact'
  | 'subAgentThreadSpawn'
  | 'subAgentOther'
  | 'unknown'

export interface ThreadListParams {
  cursor?: string | null
  limit?: number | null
  sortKey?: ThreadSortKey | null
  sortDirection?: SortDirection | null
  modelProviders?: string[] | null
  sourceKinds?: ThreadSourceKind[] | null
  archived?: boolean | null
  cwd?: string | string[] | null
  useStateDbOnly?: boolean
  searchTerm?: string | null
}

export interface ThreadListResult {
  data: CodexThread[]
  nextCursor: string | null
  backwardsCursor: string | null
}

export interface ThreadReadResult {
  thread: CodexThread
}

export interface ThreadLoadedListParams {
  cursor?: string | null
  limit?: number | null
}

export interface ThreadLoadedListResult {
  data: string[]
  nextCursor: string | null
}

export interface HooksListParams {
  cwds?: string[]
}

export interface HookMetadata {
  key: string
  eventName: string
  handlerType: string
  matcher: string | null
  command: string | null
  timeoutSec: number
  statusMessage: string | null
  additionalContextLimit: number | null
  sourcePath: string
  source: string
  pluginId: string | null
  displayOrder: number
  enabled: boolean
  isManaged: boolean
  currentHash: string
  trustStatus: string
}

export interface HooksListEntry {
  cwd: string
  hooks: HookMetadata[]
  warnings: string[]
  errors: Array<{ path: string; message: string }>
}

export interface HooksListResult {
  data: HooksListEntry[]
}

export const CODEX_EVENT_METHODS = [
  'thread/started',
  'thread/status/changed',
  'thread/archived',
  'thread/deleted',
  'thread/unarchived',
  'thread/closed',
  'thread/name/updated',
  'turn/started',
  'turn/completed',
  'item/started',
  'item/completed',
  'item/agentMessage/delta',
  'serverRequest/resolved',
] as const

export type CodexEventMethod = (typeof CODEX_EVENT_METHODS)[number]

export interface CodexEvent {
  method: CodexEventMethod
  params: unknown
}

export interface CodexAdapterCapabilities {
  readonly threadList: true
  readonly threadRead: true
  readonly threadLoadedList: true
  readonly eventSubscription: true
  readonly hooksList: true
  readonly resumeAndSend: {
    readonly enabled: false
    readonly reason: string
  }
  readonly continueInNewBranch: {
    readonly enabled: false
    readonly reason: string
  }
  readonly steer: {
    readonly enabled: false
    readonly reason: string
  }
  readonly gatedOwnedControl: {
    readonly enabled: true
    readonly reason: string
  }
  readonly ownedSteer: {
    readonly enabled: true
    readonly reason: string
  }
  readonly ownedRequestAnswers: {
    readonly enabled: true
    readonly reason: string
  }
}

export const CODEX_ADAPTER_CAPABILITIES: CodexAdapterCapabilities = Object.freeze({
  threadList: true,
  threadRead: true,
  threadLoadedList: true,
  eventSubscription: true,
  hooksList: true,
  resumeAndSend: Object.freeze({
    enabled: false,
    reason: 'Original persisted Codex threads are never resumed by Control Room.',
  }),
  continueInNewBranch: Object.freeze({
    enabled: false,
    reason:
      'Not exposed by this stable read slice; safe continuation requires an experimentally pinned fork.',
  }),
  steer: Object.freeze({
    enabled: false,
    reason: 'Ambient Desktop-owned turns are never steered by Control Room.',
  }),
  gatedOwnedControl: Object.freeze({
    enabled: true,
    reason:
      'A cold turn can start only after trusted ordered shutdown evidence, Desktop absence, and exact idle resume.',
  }),
  ownedSteer: Object.freeze({
    enabled: true,
    reason: 'Steering is limited to the exact active turn started by this adapter connection.',
  }),
  ownedRequestAnswers: Object.freeze({
    enabled: true,
    reason:
      'Answers are limited to exact adapter-owned requests and request-specific safe decisions.',
  }),
})

export function isRpcId(value: unknown): value is RpcId {
  return typeof value === 'number' || typeof value === 'string'
}

export function isRpcResponse(value: unknown): value is RpcResponse {
  if (!isRecord(value) || !isRpcId(value.id)) return false
  return Object.prototype.hasOwnProperty.call(value, 'result') || isRpcErrorPayload(value.error)
}

export function isRpcNotification(value: unknown): value is RpcNotification {
  return isRecord(value) && typeof value.method === 'string' && !('id' in value)
}

export function isRpcServerRequest(value: unknown): value is RpcServerRequest {
  return (
    isRecord(value) &&
    isRpcId(value.id) &&
    typeof value.method === 'string' &&
    value.method.length > 0
  )
}

export function isRpcErrorPayload(value: unknown): value is RpcErrorPayload {
  return (
    isRecord(value) &&
    typeof value.code === 'number' &&
    Number.isFinite(value.code) &&
    typeof value.message === 'string'
  )
}

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

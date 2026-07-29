import { createHash } from 'node:crypto'

import {
  CODEX_HOOK_EVENTS,
  type CodexHookEventName,
} from './codex-hook-config'

export type HookLifecycle = 'working' | 'idle' | 'ended'

export interface HookProvenance {
  source: 'codex-hook-relay'
  trust: 'unverified'
  observedAt: number
  freshUntil: number
  fresh: boolean
  configRevision: string | null
  controlEligible: boolean
}

export interface PendingPermissionAction {
  id: string
  kind: 'permission'
  sessionId: string
  turnId: string | null
  agentId: string | null
  toolName: string
  cwd: string | null
  inputSummary: string
  inputComplete: boolean
  allowEligible: boolean
  configRevision: string | null
  observedAt: number
  expiresAt: number
}

export interface HookStopEvidence {
  event: 'Stop'
  turnId: string | null
  agentId: null
  observedAt: number
  expiresAt: number
  fresh: boolean
}

export interface HookTimelineEvent {
  id: string
  eventName: CodexHookEventName
  turnId: string | null
  agentId: string | null
  agentType: string | null
  toolName: string | null
  label: string
  observedAt: number
  late: boolean
  provenance: 'codex-hook-relay'
}

export interface HookSubagentSnapshot {
  agentId: string
  agentType: string | null
  turnId: string | null
  lifecycle: 'working' | 'stopped'
  observedAt: number
}

export interface HookSessionSnapshot {
  sessionId: string
  lifecycle: HookLifecycle
  attention: 'needs-you' | 'none'
  activeTurnId: string | null
  lastStoppedTurnId: string | null
  lastEvent: CodexHookEventName
  pendingActions: PendingPermissionAction[]
  recentEvents: HookTimelineEvent[]
  subagents: HookSubagentSnapshot[]
  stopEvidence: HookStopEvidence | null
  shutdownEvidence: {
    stopTurnId: string | null
    stopAgentId: null
    stopObservedAt: number
    sessionEndObservedAt: number
    configRevision: string
  } | null
  provenance: HookProvenance
}

export type HookIngestResult =
  | { kind: 'invalid'; reason: string }
  | { kind: 'replay'; sessionId: string }
  | { kind: 'late'; sessionId: string }
  | { kind: 'applied'; sessionId: string; pendingActionId?: string }

interface StoredSession {
  sessionId: string
  lifecycle: HookLifecycle
  activeTurnId: string | null
  lastStoppedTurnId: string | null
  lastEvent: CodexHookEventName
  pendingActions: PendingPermissionAction[]
  stopEvidence: Omit<HookStopEvidence, 'fresh'> | null
  observedAt: number
  seen: string[]
  recentEvents: HookTimelineEvent[]
  subagents: HookSubagentSnapshot[]
  configRevision: string | null
  sessionEndObservedAt: number | null
}

export interface HookLifecycleStoreOptions {
  freshnessMs?: number
  permissionTimeoutMs?: number
  maxSessions?: number
  maxFingerprintsPerSession?: number
  maxPendingActionsPerSession?: number
  maxRecentEventsPerSession?: number
  maxSubagentsPerSession?: number
}

const EVENT_NAMES = new Set<string>(CODEX_HOOK_EVENTS)
const TURN_SCOPED_EVENT_NAMES = new Set<CodexHookEventName>([
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PreCompact',
  'PostCompact',
  'UserPromptSubmit',
  'SubagentStart',
  'SubagentStop',
  'Stop',
])

/**
 * Bounded, process-local hook evidence. It is deliberately not a database and
 * does not elevate hook observations to trusted facts without Doctor evidence.
 */
export class HookLifecycleStore {
  private readonly freshnessMs: number
  private readonly permissionTimeoutMs: number
  private readonly maxSessions: number
  private readonly maxFingerprintsPerSession: number
  private readonly maxPendingActionsPerSession: number
  private readonly maxRecentEventsPerSession: number
  private readonly maxSubagentsPerSession: number
  private readonly sessions = new Map<string, StoredSession>()
  private readonly pendingEvictionListeners = new Set<(actionIds: readonly string[]) => void>()
  private trustedConfigRevision: string | null = null

  constructor(options: HookLifecycleStoreOptions = {}) {
    this.freshnessMs = positiveInteger(options.freshnessMs, 30_000, 'freshnessMs')
    this.permissionTimeoutMs = positiveInteger(
      options.permissionTimeoutMs,
      120_000,
      'permissionTimeoutMs',
    )
    this.maxSessions = positiveInteger(options.maxSessions, 256, 'maxSessions')
    this.maxFingerprintsPerSession = positiveInteger(
      options.maxFingerprintsPerSession,
      128,
      'maxFingerprintsPerSession',
    )
    this.maxPendingActionsPerSession = positiveInteger(
      options.maxPendingActionsPerSession,
      8,
      'maxPendingActionsPerSession',
    )
    this.maxRecentEventsPerSession = positiveInteger(
      options.maxRecentEventsPerSession,
      64,
      'maxRecentEventsPerSession',
    )
    this.maxSubagentsPerSession = positiveInteger(
      options.maxSubagentsPerSession,
      32,
      'maxSubagentsPerSession',
    )
  }

  setTrustedConfigRevision(revision: string | null): void {
    if (revision === this.trustedConfigRevision) return
    const pending = [...this.sessions.values()].flatMap((session) =>
      session.pendingActions.map((action) => action.id),
    )
    this.sessions.clear()
    this.trustedConfigRevision = revision
    this.emitPendingEvictions(pending)
  }

  getTrustedConfigRevision(): string | null {
    return this.trustedConfigRevision
  }

  subscribePendingEvictions(
    listener: (actionIds: readonly string[]) => void,
  ): () => void {
    this.pendingEvictionListeners.add(listener)
    return () => this.pendingEvictionListeners.delete(listener)
  }

  ingest(payload: unknown, observedAt = Date.now(), occurrenceId?: string): HookIngestResult {
    if (!isRecord(payload)) return { kind: 'invalid', reason: 'Hook payload must be an object.' }
    const sessionId = stringField(payload, 'session_id', 200)
    const event = stringField(payload, 'hook_event_name', 64)
    if (!sessionId) return { kind: 'invalid', reason: 'Hook payload has no session_id.' }
    if (!event || !EVENT_NAMES.has(event)) {
      return { kind: 'invalid', reason: 'Hook payload has an unsupported hook_event_name.' }
    }
    if (!Number.isFinite(observedAt)) {
      return { kind: 'invalid', reason: 'Hook observation time is invalid.' }
    }

    const eventName = event as CodexHookEventName
    const hasAgentId = Object.prototype.hasOwnProperty.call(payload, 'agent_id')
    const agentId = stringField(payload, 'agent_id', 200)
    if (hasAgentId && !agentId) {
      return { kind: 'invalid', reason: 'Hook payload has an invalid agent_id.' }
    }
    const turnId = stringField(payload, 'turn_id', 200)
    if (TURN_SCOPED_EVENT_NAMES.has(eventName) && !turnId) {
      return { kind: 'invalid', reason: `${eventName} hook payload has no valid turn_id.` }
    }
    if (
      (eventName === 'SubagentStart' || eventName === 'SubagentStop') &&
      !agentId
    ) {
      return { kind: 'invalid', reason: `${eventName} hook payload has no valid agent_id.` }
    }
    const fingerprint = fingerprintPayload(
      occurrenceId ? { payload, occurrence_id: occurrenceId } : payload,
    )
    let session = this.sessions.get(sessionId)
    const rootSessionStart = eventName === 'SessionStart' && agentId === null
    if (session?.seen.includes(fingerprint) && !rootSessionStart) {
      return { kind: 'replay', sessionId }
    }
    if (!session) {
      session = {
        sessionId,
        lifecycle: 'idle',
        activeTurnId: null,
        lastStoppedTurnId: null,
        lastEvent: eventName,
        pendingActions: [],
        stopEvidence: null,
        observedAt,
        seen: [],
        recentEvents: [],
        subagents: [],
        configRevision: this.trustedConfigRevision,
        sessionEndObservedAt: null,
      }
    }
    if (rootSessionStart) {
      session.seen = []
      session.recentEvents = []
      session.configRevision = this.trustedConfigRevision
    }
    rememberFingerprint(session, fingerprint, this.maxFingerprintsPerSession)

    const timelineEvent = makeTimelineEvent(
      payload,
      eventName,
      turnId,
      observedAt,
      occurrenceId ?? fingerprint.slice(0, 24),
      false,
    )
    if (isLateEvent(session, eventName, turnId, agentId)) {
      timelineEvent.late = true
      appendTimeline(session, timelineEvent, this.maxRecentEventsPerSession)
      if (eventName === 'SubagentStop') {
        updateSubagent(session, timelineEvent, this.maxSubagentsPerSession, false)
      }
      if (agentId && (eventName === 'Stop' || eventName === 'SessionEnd')) {
        stopExactSubagent(session, agentId, observedAt)
      }
      this.touch(session)
      return { kind: 'late', sessionId }
    }

    appendTimeline(session, timelineEvent, this.maxRecentEventsPerSession)
    updateSubagent(session, timelineEvent, this.maxSubagentsPerSession)

    session.observedAt = observedAt
    if (!agentId) session.lastEvent = eventName
    let pendingActionId: string | undefined

    switch (eventName) {
      case 'SessionStart':
        if (agentId) break
        this.emitPendingEvictions(session.pendingActions.map((action) => action.id))
        session.pendingActions = []
        session.lifecycle = 'idle'
        session.activeTurnId = null
        session.lastStoppedTurnId = null
        session.stopEvidence = null
        session.sessionEndObservedAt = null
        session.subagents = []
        break
      case 'SessionEnd':
        if (agentId) {
          stopExactSubagent(session, agentId, observedAt)
          this.emitPendingEvictions(
            session.pendingActions
              .filter((action) => action.agentId === agentId)
              .map((action) => action.id),
          )
          session.pendingActions = session.pendingActions.filter(
            (action) => action.agentId !== agentId,
          )
          break
        }
        session.lifecycle = 'ended'
        session.activeTurnId = null
        this.emitPendingEvictions(session.pendingActions.map((action) => action.id))
        session.pendingActions = []
        terminalizeSubagents(session, observedAt)
        session.sessionEndObservedAt =
          session.stopEvidence &&
          session.stopEvidence.observedAt <= observedAt &&
          session.stopEvidence.expiresAt > observedAt
            ? observedAt
            : null
        break
      case 'Stop':
        if (agentId) {
          stopExactSubagent(session, agentId, observedAt)
          this.emitPendingEvictions(
            session.pendingActions
              .filter((action) => action.agentId === agentId)
              .map((action) => action.id),
          )
          session.pendingActions = session.pendingActions.filter(
            (action) => action.agentId !== agentId,
          )
          break
        }
        session.lifecycle = 'idle'
        session.activeTurnId = null
        session.lastStoppedTurnId = turnId
        this.emitPendingEvictions(session.pendingActions.map((action) => action.id))
        session.pendingActions = []
        terminalizeSubagents(session, observedAt)
        session.sessionEndObservedAt = null
        session.stopEvidence = {
          event: 'Stop',
          turnId,
          agentId: null,
          observedAt,
          expiresAt: observedAt + this.freshnessMs,
        }
        break
      case 'PermissionRequest': {
        if (!agentId) {
          session.lifecycle = 'working'
          session.activeTurnId = turnId ?? session.activeTurnId
          session.stopEvidence = null
          session.sessionEndObservedAt = null
        }
        pendingActionId = `permission-${fingerprint.slice(0, 24)}`
        if (!session.pendingActions.some((action) => action.id === pendingActionId)) {
          const toolName = stringField(payload, 'tool_name', 200)
          const cwd = stringField(payload, 'cwd', 4_096)
          const input = permissionInput(payload, toolName)
          session.pendingActions.push({
            id: pendingActionId,
            kind: 'permission',
            sessionId,
            turnId,
            agentId,
            toolName: toolName ?? 'Unknown tool',
            cwd,
            inputSummary: input.summary,
            inputComplete: input.complete,
            allowEligible:
              input.allowEligible && this.trustedConfigRevision !== null,
            configRevision: this.trustedConfigRevision,
            observedAt,
            expiresAt: observedAt + this.permissionTimeoutMs,
          })
          if (session.pendingActions.length > this.maxPendingActionsPerSession) {
            const evicted = session.pendingActions.splice(
              0,
              session.pendingActions.length - this.maxPendingActionsPerSession,
            )
            this.emitPendingEvictions(evicted.map((action) => action.id))
          }
        }
        break
      }
      case 'PostToolUse':
        if (!agentId) {
          session.lifecycle = 'working'
          session.activeTurnId = turnId ?? session.activeTurnId
          session.stopEvidence = null
          session.sessionEndObservedAt = null
        }
        break
      default:
        if (!agentId) {
          session.lifecycle = 'working'
          session.activeTurnId = turnId ?? session.activeTurnId
          session.stopEvidence = null
          session.sessionEndObservedAt = null
        }
        break
    }

    this.touch(session)
    return pendingActionId
      ? { kind: 'applied', sessionId, pendingActionId }
      : { kind: 'applied', sessionId }
  }

  resolvePending(actionId: string): boolean {
    for (const session of this.sessions.values()) {
      const remaining = session.pendingActions.filter((action) => action.id !== actionId)
      if (remaining.length === session.pendingActions.length) continue
      session.pendingActions = remaining
      return true
    }
    return false
  }

  getPending(actionId: string, now = Date.now()): PendingPermissionAction | null {
    for (const session of this.sessions.values()) {
      const action = session.pendingActions.find(
        (candidate) => candidate.id === actionId && candidate.expiresAt > now,
      )
      if (action) return { ...action }
    }
    return null
  }

  get(sessionId: string, now = Date.now()): HookSessionSnapshot | null {
    const session = this.sessions.get(sessionId)
    return session ? snapshot(session, now, this.freshnessMs) : null
  }

  list(now = Date.now()): HookSessionSnapshot[] {
    return [...this.sessions.values()].map((session) =>
      snapshot(session, now, this.freshnessMs),
    )
  }

  private touch(session: StoredSession): void {
    this.sessions.delete(session.sessionId)
    this.sessions.set(session.sessionId, session)
    while (this.sessions.size > this.maxSessions) {
      const oldest = this.sessions.keys().next().value as string | undefined
      if (!oldest) break
      const evicted = this.sessions.get(oldest)
      this.sessions.delete(oldest)
      if (evicted) {
        this.emitPendingEvictions(evicted.pendingActions.map((action) => action.id))
      }
    }
  }

  private emitPendingEvictions(actionIds: readonly string[]): void {
    if (actionIds.length === 0) return
    for (const listener of [...this.pendingEvictionListeners]) {
      try {
        listener(actionIds)
      } catch {
        // Eviction cleanup must not destabilize lifecycle reduction.
      }
    }
  }
}

function snapshot(
  session: StoredSession,
  now: number,
  freshnessMs: number,
): HookSessionSnapshot {
  const freshUntil = session.observedAt + freshnessMs
  const pendingActions = session.pendingActions
    .filter((action) => action.expiresAt > now)
    .map((action) => ({ ...action }))
  return {
    sessionId: session.sessionId,
    lifecycle: session.lifecycle,
    attention: pendingActions.length > 0 ? 'needs-you' : 'none',
    activeTurnId: session.activeTurnId,
    lastStoppedTurnId: session.lastStoppedTurnId,
    lastEvent: session.lastEvent,
    pendingActions,
    recentEvents: session.recentEvents.map((event) => ({ ...event })),
    subagents: session.subagents.map((subagent) => ({ ...subagent })),
    stopEvidence: session.stopEvidence
      ? { ...session.stopEvidence, fresh: session.stopEvidence.expiresAt > now }
      : null,
    shutdownEvidence:
      session.stopEvidence &&
      session.sessionEndObservedAt !== null &&
      session.configRevision !== null
        ? {
            stopTurnId: session.stopEvidence.turnId,
            stopAgentId: null,
            stopObservedAt: session.stopEvidence.observedAt,
            sessionEndObservedAt: session.sessionEndObservedAt,
            configRevision: session.configRevision,
          }
        : null,
    provenance: {
      source: 'codex-hook-relay',
      trust: 'unverified',
      observedAt: session.observedAt,
      freshUntil,
      fresh: freshUntil > now,
      configRevision: session.configRevision,
      controlEligible: session.configRevision !== null,
    },
  }
}

function isLateEvent(
  session: StoredSession,
  event: CodexHookEventName,
  turnId: string | null,
  agentId: string | null,
): boolean {
  if (session.lifecycle === 'ended') return agentId !== null || event !== 'SessionStart'
  if (session.lifecycle !== 'idle' || !session.stopEvidence) return false
  if (agentId) return true
  if (event === 'SubagentStart') return true
  return (
    turnId === session.lastStoppedTurnId &&
    event !== 'Stop' &&
    event !== 'SessionEnd' &&
    event !== 'SessionStart'
  )
}

function rememberFingerprint(session: StoredSession, value: string, maximum: number): void {
  session.seen.push(value)
  if (session.seen.length > maximum) session.seen.splice(0, session.seen.length - maximum)
}

function fingerprintPayload(payload: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function permissionInput(
  payload: Record<string, unknown>,
  toolName: string | null,
): { summary: string; complete: boolean; allowEligible: boolean } {
  if (!Object.prototype.hasOwnProperty.call(payload, 'tool_input')) {
    return { summary: '<missing>', complete: false, allowEligible: false }
  }
  const serialized = exactJson(payload.tool_input)
  if (serialized === null) {
    return { summary: '<invalid>', complete: false, allowEligible: false }
  }
  const complete = serialized.length <= 8_000
  const summary = complete ? serialized : `${serialized.slice(0, 7_997)}...`
  const validTool = toolName !== null && /^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$/.test(toolName)
  const cwdComplete = stringField(payload, 'cwd', 4_096) !== null
  const validRelevantInput =
    toolName === 'Bash' || toolName === 'apply_patch'
      ? isRecord(payload.tool_input) &&
        cwdComplete &&
        Object.prototype.hasOwnProperty.call(payload.tool_input, 'command') &&
        typeof payload.tool_input.command === 'string' &&
        payload.tool_input.command.length > 0
      : Boolean(toolName?.startsWith('mcp__') && isRecord(payload.tool_input))
  return {
    summary,
    complete,
    allowEligible: complete && validTool && validRelevantInput,
  }
}

function exactJson(value: unknown, depth = 0): string | null {
  if (depth > 20) return null
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : null
  if (Array.isArray(value)) {
    const values = value.map((item) => exactJson(item, depth + 1))
    return values.some((item) => item === null) ? null : `[${values.join(',')}]`
  }
  if (!isRecord(value)) return null
  const entries: string[] = []
  for (const key of Object.keys(value).sort()) {
    const encoded = exactJson(value[key], depth + 1)
    if (encoded === null) return null
    entries.push(`${JSON.stringify(key)}:${encoded}`)
  }
  return `{${entries.join(',')}}`
}

function stringField(
  value: Record<string, unknown>,
  key: string,
  maximum = 1_000,
): string | null {
  const field = value[key]
  return typeof field === 'string' && field.length > 0 && field.length <= maximum
    ? field
    : null
}

function makeTimelineEvent(
  payload: Record<string, unknown>,
  eventName: CodexHookEventName,
  turnId: string | null,
  observedAt: number,
  occurrenceId: string,
  late: boolean,
): HookTimelineEvent {
  const agentId = stringField(payload, 'agent_id', 200)
  const agentType = stringField(payload, 'agent_type', 200)
  const toolName = stringField(payload, 'tool_name', 200)
  return {
    id: occurrenceId.slice(0, 200),
    eventName,
    turnId,
    agentId,
    agentType,
    toolName,
    label: eventLabel(eventName, toolName, agentType),
    observedAt,
    late,
    provenance: 'codex-hook-relay',
  }
}

function eventLabel(
  eventName: CodexHookEventName,
  toolName: string | null,
  agentType: string | null,
): string {
  if (toolName) return `${eventName}: ${toolName}`
  if (agentType) return `${eventName}: ${agentType}`
  return eventName
}

function appendTimeline(
  session: StoredSession,
  event: HookTimelineEvent,
  maximum: number,
): void {
  session.recentEvents.push(event)
  if (session.recentEvents.length > maximum) {
    session.recentEvents.splice(0, session.recentEvents.length - maximum)
  }
}

function updateSubagent(
  session: StoredSession,
  event: HookTimelineEvent,
  maximum: number,
  allowStart = true,
): void {
  if (!event.agentId || (event.eventName !== 'SubagentStart' && event.eventName !== 'SubagentStop')) {
    return
  }
  const next: HookSubagentSnapshot = {
    agentId: event.agentId,
    agentType: event.agentType,
    turnId: event.turnId,
    lifecycle:
      event.eventName === 'SubagentStart' && allowStart ? 'working' : 'stopped',
    observedAt: event.observedAt,
  }
  session.subagents = session.subagents.filter((agent) => agent.agentId !== event.agentId)
  session.subagents.push(next)
  if (session.subagents.length > maximum) {
    session.subagents.splice(0, session.subagents.length - maximum)
  }
}

function terminalizeSubagents(session: StoredSession, observedAt: number): void {
  session.subagents = session.subagents.map((agent) => ({
    ...agent,
    lifecycle: 'stopped',
    observedAt,
  }))
}

function stopExactSubagent(
  session: StoredSession,
  agentId: string,
  observedAt: number,
): void {
  session.subagents = session.subagents.map((agent) =>
    agent.agentId === agentId
      ? { ...agent, lifecycle: 'stopped', observedAt }
      : agent,
  )
}

function positiveInteger(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return resolved
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

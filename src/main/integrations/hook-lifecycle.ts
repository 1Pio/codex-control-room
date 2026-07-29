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
}

export interface PendingPermissionAction {
  id: string
  kind: 'permission'
  sessionId: string
  turnId: string | null
  toolName: string
  inputSummary: string
  inputComplete: boolean
  observedAt: number
  expiresAt: number
}

export interface HookStopEvidence {
  event: 'Stop'
  turnId: string | null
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
    const fingerprint = fingerprintPayload(
      occurrenceId ? { payload, occurrence_id: occurrenceId } : payload,
    )
    let session = this.sessions.get(sessionId)
    if (session?.seen.includes(fingerprint)) return { kind: 'replay', sessionId }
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
      }
    }
    rememberFingerprint(session, fingerprint, this.maxFingerprintsPerSession)

    const turnId = stringField(payload, 'turn_id', 200)
    const timelineEvent = makeTimelineEvent(
      payload,
      eventName,
      turnId,
      observedAt,
      occurrenceId ?? fingerprint.slice(0, 24),
      false,
    )
    if (isLateForStoppedTurn(session, eventName, turnId)) {
      timelineEvent.late = true
      appendTimeline(session, timelineEvent, this.maxRecentEventsPerSession)
      updateSubagent(session, timelineEvent, this.maxSubagentsPerSession)
      this.touch(session)
      return { kind: 'late', sessionId }
    }

    appendTimeline(session, timelineEvent, this.maxRecentEventsPerSession)
    updateSubagent(session, timelineEvent, this.maxSubagentsPerSession)

    session.observedAt = observedAt
    session.lastEvent = eventName
    let pendingActionId: string | undefined

    switch (eventName) {
      case 'SessionStart':
        session.lifecycle = 'idle'
        session.activeTurnId = null
        session.stopEvidence = null
        break
      case 'SessionEnd':
        session.lifecycle = 'ended'
        session.activeTurnId = null
        session.pendingActions = []
        session.stopEvidence = null
        break
      case 'Stop':
        session.lifecycle = 'idle'
        session.activeTurnId = null
        session.lastStoppedTurnId = turnId
        session.pendingActions = []
        session.stopEvidence = {
          event: 'Stop',
          turnId,
          observedAt,
          expiresAt: observedAt + this.freshnessMs,
        }
        break
      case 'PermissionRequest': {
        session.lifecycle = 'working'
        session.activeTurnId = turnId ?? session.activeTurnId
        session.stopEvidence = null
        pendingActionId = `permission-${fingerprint.slice(0, 24)}`
        if (!session.pendingActions.some((action) => action.id === pendingActionId)) {
          const input = summarizeInput(payload.tool_input)
          session.pendingActions.push({
            id: pendingActionId,
            kind: 'permission',
            sessionId,
            turnId,
            toolName: stringField(payload, 'tool_name', 200) ?? 'Unknown tool',
            inputSummary: input.summary,
            inputComplete: input.complete,
            observedAt,
            expiresAt: observedAt + this.permissionTimeoutMs,
          })
          if (session.pendingActions.length > this.maxPendingActionsPerSession) {
            session.pendingActions.splice(
              0,
              session.pendingActions.length - this.maxPendingActionsPerSession,
            )
          }
        }
        break
      }
      case 'PostToolUse':
        session.pendingActions = session.pendingActions.filter(
          (action) => action.turnId !== turnId,
        )
        session.lifecycle = 'working'
        session.activeTurnId = turnId ?? session.activeTurnId
        session.stopEvidence = null
        break
      default:
        session.lifecycle = 'working'
        session.activeTurnId = turnId ?? session.activeTurnId
        session.stopEvidence = null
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
      this.sessions.delete(oldest)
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
    provenance: {
      source: 'codex-hook-relay',
      trust: 'unverified',
      observedAt: session.observedAt,
      freshUntil,
      fresh: freshUntil > now,
    },
  }
}

function isLateForStoppedTurn(
  session: StoredSession,
  event: CodexHookEventName,
  turnId: string | null,
): boolean {
  return (
    session.lifecycle === 'idle' &&
    session.lastStoppedTurnId !== null &&
    turnId === session.lastStoppedTurnId &&
    event !== 'Stop' &&
    event !== 'UserPromptSubmit' &&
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

function summarizeInput(value: unknown): { summary: string; complete: boolean } {
  const serialized = typeof value === 'string' ? value : canonicalJson(value)
  return serialized.length > 8_000
    ? { summary: `${serialized.slice(0, 7_997)}...`, complete: false }
    : { summary: serialized, complete: true }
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
): void {
  if (!event.agentId || (event.eventName !== 'SubagentStart' && event.eventName !== 'SubagentStop')) {
    return
  }
  const next: HookSubagentSnapshot = {
    agentId: event.agentId,
    agentType: event.agentType,
    turnId: event.turnId,
    lifecycle: event.eventName === 'SubagentStart' ? 'working' : 'stopped',
    observedAt: event.observedAt,
  }
  session.subagents = session.subagents.filter((agent) => agent.agentId !== event.agentId)
  session.subagents.push(next)
  if (session.subagents.length > maximum) {
    session.subagents.splice(0, session.subagents.length - maximum)
  }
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

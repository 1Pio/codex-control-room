import { basename, join } from 'node:path'
import { lstat, open, readdir } from 'node:fs/promises'
import type { Stats } from 'node:fs'

import { isRecord } from './protocol'

const VOICE_UNAVAILABLE_REASON = 'Voice state is only available in Codex.'
const DEFAULT_POLL_INTERVAL_MS = 750
const DEFAULT_FRESHNESS_WINDOW_MS = 15 * 60_000
const DEFAULT_MAX_CANDIDATE_FILES = 8
const DEFAULT_MAX_TAIL_BYTES = 256 * 1024
const DEFAULT_MAX_MESSAGES = 4
const DEFAULT_MAX_MESSAGE_CHARACTERS = 16_000
const DEFAULT_MAX_VISITED_DIRECTORIES = 64
const DEFAULT_MAX_ENTRIES_PER_DIRECTORY = 128
const DEFAULT_MAX_APPEND_BYTES = 256 * 1024

export type VoiceTranscriptRole = 'user' | 'assistant'

export interface VoiceTranscriptMessage {
  id: string
  role: VoiceTranscriptRole
  text: string
  timestampMs: number
}

export interface VoiceRolloutSource {
  sourceId: string
  threadId: string | null
  modifiedAtMs: number
  observedAtMs: number
}

export type VoiceRolloutSnapshot =
  | {
      availability: 'unavailable'
      reason: string
      source: null
      messages: []
    }
  | {
      availability: 'available'
      reason: null
      source: VoiceRolloutSource
      messages: VoiceTranscriptMessage[]
    }

export interface VoiceRolloutFollowerOptions {
  codexHome: string
  pollIntervalMs?: number
  freshnessWindowMs?: number
  maxCandidateFiles?: number
  maxTailBytes?: number
  maxMessages?: number
  maxMessageCharacters?: number
  maxVisitedDirectories?: number
  maxEntriesPerDirectory?: number
  maxAppendBytes?: number
  now?: () => number
}

interface RolloutCandidate {
  path: string
  stats: Stats
}

interface TailRead {
  size: number
  stats: Stats
  lines: string[]
  trailing: Buffer
}

interface CandidateEvidence {
  candidate: RolloutCandidate
  tail: TailRead
  active: boolean
  threadId: string | null
  messages: VoiceTranscriptMessage[]
  sequence: number
}

interface SelectedRollout {
  path: string
  inode: number | bigint
  offset: number
  trailing: Buffer
  modifiedAtMs: number
  threadId: string | null
  messages: VoiceTranscriptMessage[]
  sequence: number
  active: boolean
}

type VoiceRolloutListener = (snapshot: VoiceRolloutSnapshot) => void

/**
 * Bounded, read-only follower for recent Codex voice rollout evidence.
 *
 * The follower never writes, indexes, or logs rollout content. All transcript
 * text is held only in this instance and is dropped on source change or stop.
 */
export class VoiceRolloutFollower {
  private readonly sessionsRoot: string
  private readonly pollIntervalMs: number
  private readonly freshnessWindowMs: number
  private readonly maxCandidateFiles: number
  private readonly maxTailBytes: number
  private readonly maxMessages: number
  private readonly maxMessageCharacters: number
  private readonly maxVisitedDirectories: number
  private readonly maxEntriesPerDirectory: number
  private readonly maxAppendBytes: number
  private readonly now: () => number
  private readonly listeners = new Set<VoiceRolloutListener>()

  private selected: SelectedRollout | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private enabled = false
  private refreshing: Promise<void> | null = null

  constructor(options: VoiceRolloutFollowerOptions) {
    if (!options.codexHome) throw new TypeError('codexHome must not be empty')
    this.sessionsRoot = join(options.codexHome, 'sessions')
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.freshnessWindowMs = options.freshnessWindowMs ?? DEFAULT_FRESHNESS_WINDOW_MS
    this.maxCandidateFiles = options.maxCandidateFiles ?? DEFAULT_MAX_CANDIDATE_FILES
    this.maxTailBytes = options.maxTailBytes ?? DEFAULT_MAX_TAIL_BYTES
    this.maxMessages = options.maxMessages ?? DEFAULT_MAX_MESSAGES
    this.maxMessageCharacters =
      options.maxMessageCharacters ?? DEFAULT_MAX_MESSAGE_CHARACTERS
    this.maxVisitedDirectories =
      options.maxVisitedDirectories ?? DEFAULT_MAX_VISITED_DIRECTORIES
    this.maxEntriesPerDirectory =
      options.maxEntriesPerDirectory ?? DEFAULT_MAX_ENTRIES_PER_DIRECTORY
    this.maxAppendBytes = options.maxAppendBytes ?? DEFAULT_MAX_APPEND_BYTES
    this.now = options.now ?? Date.now

    validatePositiveFinite('pollIntervalMs', this.pollIntervalMs)
    validatePositiveFinite('freshnessWindowMs', this.freshnessWindowMs)
    validatePositiveInteger('maxCandidateFiles', this.maxCandidateFiles)
    validatePositiveInteger('maxTailBytes', this.maxTailBytes)
    validatePositiveInteger('maxMessages', this.maxMessages)
    validatePositiveInteger('maxMessageCharacters', this.maxMessageCharacters)
    validatePositiveInteger('maxVisitedDirectories', this.maxVisitedDirectories)
    validatePositiveInteger('maxEntriesPerDirectory', this.maxEntriesPerDirectory)
    validatePositiveInteger('maxAppendBytes', this.maxAppendBytes)
  }

  subscribe(listener: VoiceRolloutListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot(): VoiceRolloutSnapshot {
    if (!this.selected?.active) return unavailableSnapshot()
    return {
      availability: 'available',
      reason: null,
      source: {
        sourceId: basename(this.selected.path),
        threadId: this.selected.threadId,
        modifiedAtMs: this.selected.modifiedAtMs,
        observedAtMs: this.now(),
      },
      messages: this.selected.messages.map((message) => ({ ...message })),
    }
  }

  async start(): Promise<void> {
    if (this.enabled) return this.refreshing ?? Promise.resolve()
    this.enabled = true
    await this.refresh()
    if (!this.enabled) return
    this.timer = setInterval(() => void this.refresh(), this.pollIntervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    const hadSelection = this.selected !== null
    this.enabled = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.dropSelection()
    if (hadSelection) this.publish()
  }

  async refresh(): Promise<void> {
    if (!this.enabled) return
    if (this.refreshing) return this.refreshing
    const refresh = this.performRefresh()
    this.refreshing = refresh
    try {
      await refresh
    } finally {
      if (this.refreshing === refresh) this.refreshing = null
    }
  }

  private async performRefresh(): Promise<void> {
    const evidence = await this.findActiveEvidence()
    if (!this.enabled) return

    if (!evidence) {
      if (this.selected) {
        this.dropSelection()
        this.publish()
      }
      return
    }

    if (!this.isSameSource(evidence)) {
      this.selectEvidence(evidence)
      this.publish()
      return
    }

    const selected = this.selected
    if (!selected) return
    const evidenceStats = evidence.tail.stats
    const wasModified = evidenceStats.mtimeMs !== selected.modifiedAtMs

    if (
      evidenceStats.size < selected.offset ||
      (evidenceStats.size === selected.offset && wasModified)
    ) {
      this.selectEvidence(evidence)
      this.publish()
      return
    }

    if (evidenceStats.size === selected.offset) return
    if (evidenceStats.size - selected.offset > this.maxAppendBytes) {
      this.selectEvidence(evidence)
      this.publish()
      return
    }

    const followed = await this.followAppend(selected, evidenceStats)
    if (!this.enabled || !followed) return
    if (!selected.active) {
      this.dropSelection()
    }
    this.publish()
  }

  private async findActiveEvidence(): Promise<CandidateEvidence | null> {
    const candidates = await this.discoverCandidates()
    const now = this.now()
    for (const candidate of candidates) {
      if (now - candidate.stats.mtimeMs > this.freshnessWindowMs) continue
      const evidence = await this.readEvidence(candidate)
      if (evidence?.active) return evidence
    }
    return null
  }

  private async discoverCandidates(): Promise<RolloutCandidate[]> {
    const directories: Array<{ path: string; depth: number }> = [
      { path: this.sessionsRoot, depth: 0 },
    ]
    const filePaths: string[] = []
    let visitedDirectories = 0

    while (
      directories.length > 0 &&
      visitedDirectories < this.maxVisitedDirectories &&
      filePaths.length < this.maxCandidateFiles * 8
    ) {
      const directory = directories.pop()
      if (!directory) break
      visitedDirectories += 1

      let entries
      try {
        entries = await readdir(directory.path, { withFileTypes: true })
      } catch {
        continue
      }

      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries.slice(-this.maxEntriesPerDirectory)) {
        const path = join(directory.path, entry.name)
        if (entry.isDirectory() && directory.depth < 4) {
          directories.push({ path, depth: directory.depth + 1 })
        } else if (
          entry.isFile() &&
          entry.name.startsWith('rollout-') &&
          entry.name.endsWith('.jsonl')
        ) {
          filePaths.push(path)
        }
      }
    }

    const candidates: RolloutCandidate[] = []
    for (const path of filePaths) {
      try {
        const stats = await lstat(path, { bigint: false })
        if (stats.isFile() && !stats.isSymbolicLink()) candidates.push({ path, stats })
      } catch {
        // A rollout may move between discovery and stat.
      }
    }

    return candidates
      .sort((left, right) => right.stats.mtimeMs - left.stats.mtimeMs)
      .slice(0, this.maxCandidateFiles)
  }

  private async readEvidence(candidate: RolloutCandidate): Promise<CandidateEvidence | null> {
    const tail = await this.readTail(candidate)
    if (!tail) return null

    let active = false
    let threadId: string | null = null
    let messages: VoiceTranscriptMessage[] = []
    let sequence = 0

    for (const line of tail.lines) {
      const record = parseRolloutRecord(line)
      if (!record) continue
      if (record.sessionId) threadId = record.sessionId
      if (record.realtimeActive !== undefined) {
        active = record.realtimeActive
        messages = []
        sequence = 0
      }
      if (!active || !record.message) continue
      const message = this.toMessage(record.message, tail.stats.mtimeMs, sequence)
      sequence += 1
      if (message) messages = appendBounded(messages, message, this.maxMessages)
    }

    return { candidate, tail, active, threadId, messages, sequence }
  }

  private async readTail(candidate: RolloutCandidate): Promise<TailRead | null> {
    let handle
    try {
      handle = await open(candidate.path, 'r')
      const openedStats = await handle.stat({ bigint: false })
      if (!openedStats.isFile() || openedStats.ino !== candidate.stats.ino) return null

      const size = openedStats.size
      const start = Math.max(0, size - this.maxTailBytes)
      const buffer = Buffer.alloc(size - start)
      if (buffer.length > 0) await handle.read(buffer, 0, buffer.length, start)

      let safeStart = 0
      if (start > 0) {
        const firstNewline = buffer.indexOf(0x0a)
        if (firstNewline === -1) {
          return { size, stats: openedStats, lines: [], trailing: Buffer.alloc(0) }
        }
        safeStart = firstNewline + 1
      }

      const lastNewline = buffer.lastIndexOf(0x0a)
      if (lastNewline < safeStart) {
        return {
          size,
          stats: openedStats,
          lines: [],
          trailing: start === 0 ? buffer.subarray(safeStart) : Buffer.alloc(0),
        }
      }

      const complete = buffer.subarray(safeStart, lastNewline)
      const trailing = buffer.subarray(lastNewline + 1)
      const lines = complete
        .toString('utf8')
        .split('\n')
        .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
        .filter(Boolean)
      return { size, stats: openedStats, lines, trailing: Buffer.from(trailing) }
    } catch {
      return null
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private async followAppend(selected: SelectedRollout, expectedStats: Stats): Promise<boolean> {
    let handle
    try {
      handle = await open(selected.path, 'r')
      const openedStats = await handle.stat({ bigint: false })
      if (
        !openedStats.isFile() ||
        openedStats.ino !== expectedStats.ino ||
        openedStats.ino !== selected.inode ||
        openedStats.size < selected.offset
      ) {
        return false
      }

      if (openedStats.size - selected.offset > this.maxAppendBytes) return false

      const appended = Buffer.alloc(openedStats.size - selected.offset)
      if (appended.length > 0) {
        await handle.read(appended, 0, appended.length, selected.offset)
      }
      selected.offset = openedStats.size
      selected.modifiedAtMs = openedStats.mtimeMs

      const combined =
        selected.trailing.length === 0
          ? appended
          : Buffer.concat([selected.trailing, appended])
      const lastNewline = combined.lastIndexOf(0x0a)
      if (lastNewline === -1) {
        selected.trailing =
          combined.length <= this.maxTailBytes ? combined : Buffer.alloc(0)
        return true
      }

      const complete = combined.subarray(0, lastNewline).toString('utf8').split('\n')
      const trailing = combined.subarray(lastNewline + 1)
      selected.trailing =
        trailing.length <= this.maxTailBytes ? Buffer.from(trailing) : Buffer.alloc(0)
      for (let line of complete) {
        if (line.endsWith('\r')) line = line.slice(0, -1)
        if (!line) continue
        const record = parseRolloutRecord(line)
        if (!record) continue
        if (record.sessionId) selected.threadId = record.sessionId
        if (record.realtimeActive !== undefined) {
          selected.active = record.realtimeActive
          selected.messages = []
          selected.sequence = 0
        }
        if (!selected.active || !record.message) continue
        const message = this.toMessage(
          record.message,
          openedStats.mtimeMs,
          selected.sequence,
        )
        selected.sequence += 1
        if (message) {
          selected.messages = appendBounded(
            selected.messages,
            message,
            this.maxMessages,
          )
        }
      }
      return true
    } catch {
      return false
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private toMessage(
    record: ParsedMessage,
    fallbackTimestampMs: number,
    sequence: number,
  ): VoiceTranscriptMessage | null {
    const text = record.text.slice(0, this.maxMessageCharacters)
    if (!text) return null
    const timestampMs = record.timestampMs ?? fallbackTimestampMs
    return {
      id: record.id ?? `${timestampMs}:${record.role}:${sequence}`,
      role: record.role,
      text,
      timestampMs,
    }
  }

  private isSameSource(evidence: CandidateEvidence): boolean {
    return (
      this.selected?.path === evidence.candidate.path &&
      this.selected.inode === evidence.tail.stats.ino
    )
  }

  private selectEvidence(evidence: CandidateEvidence): void {
    // Assignment replaces every prior content reference before publishing the
    // new source, so transcript text never crosses source boundaries.
    this.selected = {
      path: evidence.candidate.path,
      inode: evidence.tail.stats.ino,
      offset: evidence.tail.size,
      trailing: Buffer.from(evidence.tail.trailing),
      modifiedAtMs: evidence.tail.stats.mtimeMs,
      threadId: evidence.threadId,
      messages: evidence.messages.map((message) => ({ ...message })),
      sequence: evidence.sequence,
      active: true,
    }
  }

  private dropSelection(): void {
    this.selected = null
  }

  private publish(): void {
    const snapshot = this.getSnapshot()
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot)
      } catch {
        // Subscriber failures must not retain or destabilize source following.
      }
    }
  }
}

interface ParsedMessage {
  id: string | null
  role: VoiceTranscriptRole
  text: string
  timestampMs: number | null
}

interface ParsedRecord {
  sessionId?: string
  realtimeActive?: boolean
  message?: ParsedMessage
}

function parseRolloutRecord(line: string): ParsedRecord | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.type !== 'string' || !isRecord(value.payload)) {
    return null
  }

  if (value.type === 'session_meta') {
    return typeof value.payload.id === 'string' ? { sessionId: value.payload.id } : {}
  }

  if (value.type === 'turn_context') {
    return typeof value.payload.realtime_active === 'boolean'
      ? { realtimeActive: value.payload.realtime_active }
      : {}
  }

  if (
    value.type === 'event_msg' &&
    value.payload.type === 'realtime_conversation_closed'
  ) {
    return { realtimeActive: false }
  }

  if (value.type !== 'response_item' || value.payload.type !== 'message') return {}
  const role = value.payload.role
  if (role !== 'user' && role !== 'assistant') return {}
  if (!Array.isArray(value.payload.content)) return {}

  const textParts: string[] = []
  for (const content of value.payload.content) {
    if (!isRecord(content)) continue
    if (
      (content.type === 'input_text' || content.type === 'output_text') &&
      typeof content.text === 'string'
    ) {
      textParts.push(content.text)
    }
  }
  const text = textParts.join('\n')
  if (!text) return {}

  const parsedTimestamp = typeof value.timestamp === 'string' ? Date.parse(value.timestamp) : NaN
  return {
    message: {
      id: typeof value.payload.id === 'string' ? value.payload.id : null,
      role,
      text,
      timestampMs: Number.isFinite(parsedTimestamp) ? parsedTimestamp : null,
    },
  }
}

function appendBounded<T>(values: T[], value: T, maximum: number): T[] {
  if (values.length < maximum) return [...values, value]
  return [...values.slice(values.length - maximum + 1), value]
}

function unavailableSnapshot(): VoiceRolloutSnapshot {
  return {
    availability: 'unavailable',
    reason: VOICE_UNAVAILABLE_REASON,
    source: null,
    messages: [],
  }
}

function validatePositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`)
  }
}

function validatePositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`)
  }
}

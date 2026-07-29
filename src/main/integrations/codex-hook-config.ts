import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const CODEX_HOOK_EVENTS = [
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PreCompact',
  'PostCompact',
  'UserPromptSubmit',
  'SubagentStop',
  'Stop',
  'SessionStart',
  'SubagentStart',
  'SessionEnd',
] as const

export type CodexHookEventName = (typeof CODEX_HOOK_EVENTS)[number]

export const CONTROL_ROOM_HOOK_TAG =
  'CODEX_CONTROL_ROOM_MANAGED_HOOK=codex-control-room'
const CONTROL_ROOM_HOOK_SCHEMA_VERSION = 'CODEX_CONTROL_ROOM_HOOK_SCHEMA=1'

interface HookHandler {
  type?: unknown
  command?: unknown
  [key: string]: unknown
}

interface HookGroup {
  hooks?: unknown
  [key: string]: unknown
}

type HookDocument = Record<string, unknown> & {
  hooks?: Record<string, unknown>
}

export interface HookConfigLocation {
  hooksPath: string
}

export interface HookInstallOptions extends HookConfigLocation {
  socketPath: string
  expectedRevision?: string | null
}

export interface HookConfigInspection {
  state: 'not-installed' | 'installed' | 'needs-repair' | 'invalid'
  hooksPath: string
  socketPath: string
  missingEvents: CodexHookEventName[]
  modifiedEvents: CodexHookEventName[]
  duplicateEvents: CodexHookEventName[]
  error: string | null
  revision: string | null
  trustGuidance: string
  restartGuidance: string
}

export interface HookConfigMutationResult extends HookConfigInspection {
  changed: boolean
}

const mutationQueues = new Map<string, Promise<void>>()

export async function inspectControlRoomHooks(
  options: HookInstallOptions,
): Promise<HookConfigInspection> {
  const loaded = await loadHookDocument(options.hooksPath)
  if (loaded.kind === 'missing') {
    return inspection(options, 'not-installed', [...CODEX_HOOK_EVENTS], [], [], null, null)
  }
  if (loaded.kind === 'invalid') {
    return inspection(options, 'invalid', [...CODEX_HOOK_EVENTS], [], [], loaded.error, loaded.revision)
  }

  const missingEvents: CodexHookEventName[] = []
  const modifiedEvents: CodexHookEventName[] = []
  const duplicateEvents: CodexHookEventName[] = []
  for (const event of CODEX_HOOK_EVENTS) {
    const handlers = managedHandlers(loaded.document.hooks?.[event])
    if (handlers.length === 0) missingEvents.push(event)
    else if (handlers.length > 1) duplicateEvents.push(event)
    if (
      handlers.length > 0 &&
      handlers.some((handler) => handler.command !== managedCommand(event, options.socketPath))
    ) {
      modifiedEvents.push(event)
    }
  }

  const state =
    missingEvents.length || modifiedEvents.length || duplicateEvents.length
      ? 'needs-repair'
      : 'installed'
  return inspection(
    options,
    state,
    missingEvents,
    modifiedEvents,
    duplicateEvents,
    null,
    loaded.revision,
  )
}

export function installOrRepairControlRoomHooks(
  options: HookInstallOptions,
): Promise<HookConfigMutationResult> {
  return serializeMutation(options.hooksPath, () => installOrRepairUnlocked(options))
}

async function installOrRepairUnlocked(
  options: HookInstallOptions,
): Promise<HookConfigMutationResult> {
  const loaded = await loadHookDocument(options.hooksPath)
  if (loaded.kind === 'invalid') {
    throw new Error(`Cannot repair invalid Codex hooks JSON: ${loaded.error}`)
  }
  assertExpectedRevision(options.expectedRevision, loaded.kind === 'missing' ? null : loaded.revision)

  const document: HookDocument = loaded.kind === 'missing' ? {} : loaded.document
  const hooks = isRecord(document.hooks) ? { ...document.hooks } : {}
  for (const [event, value] of Object.entries(hooks)) {
    const groups = removeManagedHandlers(value)
    if (groups.length > 0) hooks[event] = groups
    else if (countManagedHandlers(value) > 0) delete hooks[event]
  }
  for (const event of CODEX_HOOK_EVENTS) {
    const groups = Array.isArray(hooks[event]) ? [...hooks[event]] : []
    groups.push({
      hooks: [managedHandler(event, options.socketPath)],
    })
    hooks[event] = groups
  }
  document.hooks = hooks

  const next = `${JSON.stringify(document, null, 2)}\n`
  const previous = loaded.kind === 'missing' ? null : loaded.source
  const changed = previous !== next
  if (changed) {
    await writeHookDocumentAtomically(
      options.hooksPath,
      next,
      loaded.kind === 'missing' ? null : loaded.revision,
      loaded.kind === 'missing' ? 0o600 : loaded.mode,
    )
  }
  return { ...(await inspectControlRoomHooks(options)), changed }
}

export function uninstallControlRoomHooks(
  options: HookConfigLocation & { expectedRevision?: string | null },
): Promise<{ changed: boolean }> {
  return serializeMutation(options.hooksPath, () => uninstallUnlocked(options))
}

async function uninstallUnlocked(
  options: HookConfigLocation & { expectedRevision?: string | null },
): Promise<{ changed: boolean }> {
  const loaded = await loadHookDocument(options.hooksPath)
  if (loaded.kind === 'missing') return { changed: false }
  if (loaded.kind === 'invalid') {
    throw new Error(`Cannot uninstall from invalid Codex hooks JSON: ${loaded.error}`)
  }
  assertExpectedRevision(options.expectedRevision, loaded.revision)

  const hooks = isRecord(loaded.document.hooks) ? { ...loaded.document.hooks } : {}
  let changed = false
  for (const [event, value] of Object.entries(hooks)) {
    const filtered = removeManagedHandlers(value)
    if (countManagedHandlers(value) > 0) changed = true
    if (filtered.length > 0) hooks[event] = filtered
    else delete hooks[event]
  }
  if (!changed) return { changed: false }
  loaded.document.hooks = hooks
  await writeHookDocumentAtomically(
    options.hooksPath,
    `${JSON.stringify(loaded.document, null, 2)}\n`,
    loaded.revision,
    loaded.mode,
  )
  return { changed: true }
}

function managedHandler(event: CodexHookEventName, socketPath: string): HookHandler {
  return {
    type: 'command',
    command: managedCommand(event, socketPath),
    timeout: event === 'PermissionRequest' ? 125 : 3,
    statusMessage:
      event === 'PermissionRequest' ? 'Waiting for Control Room decision' : undefined,
  }
}

function managedCommand(event: CodexHookEventName, socketPath: string): string {
  const maximumSeconds = event === 'PermissionRequest' ? 122 : 2
  return [
    CONTROL_ROOM_HOOK_TAG,
    CONTROL_ROOM_HOOK_SCHEMA_VERSION,
    '/usr/bin/curl',
    '--silent',
    '--fail',
    `--max-time ${maximumSeconds}`,
    `--unix-socket ${shellQuote(socketPath)}`,
    "--header 'Content-Type: application/json'",
    '--data-binary @-',
    'http://localhost/hook',
    '2>/dev/null || true',
  ].join(' ')
}

function managedHandlers(value: unknown): HookHandler[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((candidate) => {
    if (!isRecord(candidate) || !Array.isArray(candidate.hooks)) return []
    return candidate.hooks.filter(isManagedHandler)
  })
}

function countManagedHandlers(value: unknown): number {
  return managedHandlers(value).length
}

function removeManagedHandlers(value: unknown): HookGroup[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((candidate) => {
    if (!isRecord(candidate) || !Array.isArray(candidate.hooks)) return [candidate as HookGroup]
    const remaining = candidate.hooks.filter((handler) => !isManagedHandler(handler))
    return remaining.length > 0 ? [{ ...candidate, hooks: remaining }] : []
  })
}

function isManagedHandler(value: unknown): value is HookHandler & { command: string } {
  return (
    isRecord(value) &&
    typeof value.command === 'string' &&
    value.command.trimStart().startsWith(`${CONTROL_ROOM_HOOK_TAG} `)
  )
}

function inspection(
  options: HookInstallOptions,
  state: HookConfigInspection['state'],
  missingEvents: CodexHookEventName[],
  modifiedEvents: CodexHookEventName[],
  duplicateEvents: CodexHookEventName[],
  error: string | null,
  revision: string | null,
): HookConfigInspection {
  return {
    state,
    hooksPath: options.hooksPath,
    socketPath: options.socketPath,
    missingEvents,
    modifiedEvents,
    duplicateEvents,
    error,
    revision,
    trustGuidance:
      'Review and trust the exact Control Room command in Codex /hooks. Control Room never bypasses hook trust.',
    restartGuidance:
      'After install or repair, start a new Codex session or restart the affected session so Codex reloads hooks.',
  }
}

type LoadedDocument =
  | { kind: 'missing' }
  | { kind: 'invalid'; error: string; revision: string | null }
  | { kind: 'valid'; document: HookDocument; source: string; revision: string; mode: number }

async function loadHookDocument(path: string): Promise<LoadedDocument> {
  let mode = 0o600
  try {
    const stat = await lstat(path)
    if (stat.isSymbolicLink()) {
      return { kind: 'invalid', error: 'Refusing to follow a hooks.json symlink.', revision: null }
    }
    if (!stat.isFile()) {
      return { kind: 'invalid', error: 'hooks.json is not a regular file.', revision: null }
    }
    mode = stat.mode & 0o777
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
  }
  let source: string
  try {
    source = await readFile(path, 'utf8')
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return { kind: 'missing' }
    throw error
  }
  try {
    const parsed: unknown = JSON.parse(source)
    const revision = revisionOf(source)
    if (!isRecord(parsed)) {
      return { kind: 'invalid', error: 'Top level must be an object.', revision }
    }
    const unknownKeys = Object.keys(parsed).filter(
      (key) => key !== 'description' && key !== 'hooks',
    )
    if (unknownKeys.length > 0) {
      return {
        kind: 'invalid',
        error: `Unsupported top-level fields: ${unknownKeys.join(', ')}`,
        revision,
      }
    }
    if (parsed.hooks !== undefined && !isRecord(parsed.hooks)) {
      return { kind: 'invalid', error: 'The hooks field must be an object.', revision }
    }
    if (isRecord(parsed.hooks)) {
      for (const [event, groups] of Object.entries(parsed.hooks)) {
        if (
          !Array.isArray(groups) ||
          groups.some(
            (group) => !isRecord(group) || !Array.isArray(group.hooks),
          )
        ) {
          return {
            kind: 'invalid',
            error: `Hook event ${event} has an invalid matcher group.`,
            revision,
          }
        }
      }
    }
    return { kind: 'valid', document: parsed, source, revision, mode }
  } catch (error) {
    return {
      kind: 'invalid',
      error: error instanceof Error ? error.message : 'Unable to parse hooks.json.',
      revision: revisionOf(source),
    }
  }
}

async function writeHookDocumentAtomically(
  path: string,
  source: string,
  expectedRevision: string | null,
  mode: number,
): Promise<void> {
  const current = await loadHookDocument(path)
  if (current.kind === 'invalid') {
    throw new Error(`Codex hooks changed to an invalid file: ${current.error}`)
  }
  const currentRevision = current.kind === 'missing' ? null : current.revision
  if (currentRevision !== expectedRevision) {
    throw new Error('Codex hooks changed since inspection. Refresh Doctor before retrying.')
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporaryPath = `${path}.control-room-${process.pid}.tmp`
  const safeMode = (mode & 0o666) || 0o600
  await writeFile(temporaryPath, source, { encoding: 'utf8', mode: safeMode })
  await chmod(temporaryPath, safeMode)
  await rename(temporaryPath, path)
}

function assertExpectedRevision(
  expectedRevision: string | null | undefined,
  actualRevision: string | null,
): void {
  if (expectedRevision !== undefined && expectedRevision !== actualRevision) {
    throw new Error('Codex hooks changed since inspection. Refresh Doctor before retrying.')
  }
}

function revisionOf(source: string): string {
  return createHash('sha256').update(source).digest('hex')
}

async function serializeMutation<T>(path: string, mutation: () => Promise<T>): Promise<T> {
  const previous = mutationQueues.get(path) ?? Promise.resolve()
  let release: () => void = () => undefined
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = previous.then(() => current)
  mutationQueues.set(path, queued)
  await previous
  try {
    return await mutation()
  } finally {
    release()
    if (mutationQueues.get(path) === queued) mutationQueues.delete(path)
  }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

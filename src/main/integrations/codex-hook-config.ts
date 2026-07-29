import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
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

export interface ExpectedControlRoomHook {
  configEventName: CodexHookEventName
  eventName: string
  handlerType: 'command'
  matcher: null
  command: string
  timeoutSec: number
  statusMessage: string | null
  additionalContextLimit: null
  currentHash: string
}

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

interface ManagedHandlerEntry {
  handler: HookHandler & { command: string }
  matcher: unknown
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

interface HookMutationDependencies {
  /** Deterministic test seam after the temporary file is durable but before target revalidation. */
  beforeAtomicReplace?: () => Promise<void>
}

export interface HookConfigInspection {
  state: 'not-installed' | 'installed' | 'needs-repair' | 'invalid'
  hooksPath: string
  socketPath: string
  missingEvents: CodexHookEventName[]
  modifiedEvents: string[]
  duplicateEvents: CodexHookEventName[]
  error: string | null
  foreignTopLevelFields: string[]
  compatibilityError: string | null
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
    return inspection(options, 'not-installed', [...CODEX_HOOK_EVENTS], [], [], null, null, [])
  }
  if (loaded.kind === 'invalid') {
    return inspection(
      options,
      'invalid',
      [...CODEX_HOOK_EVENTS],
      [],
      [],
      loaded.error,
      loaded.revision,
      [],
    )
  }

  const missingEvents: CodexHookEventName[] = []
  const expectedEventNames = new Set<string>(CODEX_HOOK_EVENTS)
  const modifiedEvents = Object.entries(loaded.document.hooks ?? {})
    .filter(([event, value]) => !expectedEventNames.has(event) && countManagedHandlers(value) > 0)
    .map(([event]) => event)
    .sort()
  const duplicateEvents: CodexHookEventName[] = []
  for (const event of CODEX_HOOK_EVENTS) {
    const handlers = managedHandlers(loaded.document.hooks?.[event])
    if (handlers.length === 0) missingEvents.push(event)
    else if (handlers.length > 1) duplicateEvents.push(event)
    if (
      handlers.length > 0 &&
      handlers.some((entry) => !isExpectedManagedEntry(entry, event, options.socketPath))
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
    loaded.foreignTopLevelFields,
  )
}

export function installOrRepairControlRoomHooks(
  options: HookInstallOptions,
  dependencies: HookMutationDependencies = {},
): Promise<HookConfigMutationResult> {
  return serializeMutation(options.hooksPath, () =>
    installOrRepairUnlocked(options, dependencies),
  )
}

async function installOrRepairUnlocked(
  options: HookInstallOptions,
  dependencies: HookMutationDependencies,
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
      dependencies.beforeAtomicReplace,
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
  const expected = expectedControlRoomHook(event, socketPath)
  return {
    type: expected.handlerType,
    command: expected.command,
    timeout: expected.timeoutSec,
    statusMessage: expected.statusMessage ?? undefined,
  }
}

export function expectedControlRoomHook(
  event: CodexHookEventName,
  socketPath: string,
): ExpectedControlRoomHook {
  const command = managedCommand(event, socketPath)
  const timeoutSec = event === 'PermissionRequest' ? 125 : 3
  const statusMessage =
    event === 'PermissionRequest' ? 'Waiting for Control Room decision' : null
  const normalizedHandler: Record<string, unknown> = {
    type: 'command',
    command,
    timeout: timeoutSec,
    async: false,
    ...(statusMessage === null ? {} : { statusMessage }),
  }
  const normalizedIdentity = canonicalJson({
    event_name: hookEventKeyLabel(event),
    hooks: [normalizedHandler],
  })
  const currentHash = `sha256:${createHash('sha256')
    .update(JSON.stringify(normalizedIdentity))
    .digest('hex')}`

  return {
    configEventName: event,
    eventName: runtimeHookEventName(event),
    handlerType: 'command',
    matcher: null,
    command,
    timeoutSec,
    statusMessage,
    additionalContextLimit: null,
    currentHash,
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

function managedHandlers(value: unknown): ManagedHandlerEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((candidate) => {
    if (!isRecord(candidate) || !Array.isArray(candidate.hooks)) return []
    return candidate.hooks.filter(isManagedHandler).map((handler) => ({
      handler,
      matcher: candidate.matcher,
    }))
  })
}

function isExpectedManagedEntry(
  entry: ManagedHandlerEntry,
  event: CodexHookEventName,
  socketPath: string,
): boolean {
  const expected = expectedControlRoomHook(event, socketPath)
  const handler = entry.handler
  const expectedKeys = [
    'command',
    ...(expected.statusMessage === null ? [] : ['statusMessage']),
    'timeout',
    'type',
  ].sort()
  const actualKeys = Object.keys(handler).sort()
  return (
    actualKeys.length === expectedKeys.length &&
    actualKeys.every((key, index) => key === expectedKeys[index]) &&
    (entry.matcher === undefined || entry.matcher === null) &&
    handler.type === expected.handlerType &&
    handler.command === expected.command &&
    handler.timeout === expected.timeoutSec &&
    (expected.statusMessage === null
      ? handler.statusMessage === undefined || handler.statusMessage === null
      : handler.statusMessage === expected.statusMessage)
  )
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
  modifiedEvents: string[],
  duplicateEvents: CodexHookEventName[],
  error: string | null,
  revision: string | null,
  foreignTopLevelFields: string[],
): HookConfigInspection {
  const compatibilityError =
    foreignTopLevelFields.length > 0
      ? `Unsupported top-level fields: ${foreignTopLevelFields.join(', ')}`
      : null
  return {
    state,
    hooksPath: options.hooksPath,
    socketPath: options.socketPath,
    missingEvents,
    modifiedEvents,
    duplicateEvents,
    error,
    foreignTopLevelFields,
    compatibilityError,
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
  | {
      kind: 'valid'
      document: HookDocument
      source: string
      revision: string
      mode: number
      foreignTopLevelFields: string[]
    }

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
    return {
      kind: 'valid',
      document: parsed,
      source,
      revision,
      mode,
      foreignTopLevelFields: unknownKeys.sort(),
    }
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
  beforeAtomicReplace?: () => Promise<void>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporaryPath = `${path}.control-room-${process.pid}-${randomUUID()}.tmp`
  const safeMode = (mode & 0o666) || 0o600
  let handle: Awaited<ReturnType<typeof open>> | null = null
  let temporaryExists = false
  try {
    handle = await open(temporaryPath, 'wx', safeMode)
    temporaryExists = true
    await handle.writeFile(source, { encoding: 'utf8' })
    await handle.chmod(safeMode)
    await handle.sync()
    await handle.close()
    handle = null

    await beforeAtomicReplace?.()
    const current = await loadHookDocument(path)
    if (current.kind === 'invalid') {
      throw new Error(`Codex hooks changed to an invalid file: ${current.error}`)
    }
    const currentRevision = current.kind === 'missing' ? null : current.revision
    if (currentRevision !== expectedRevision) {
      throw new Error('Codex hooks changed since inspection. Refresh Doctor before retrying.')
    }
    await rename(temporaryPath, path)
    temporaryExists = false
  } catch (error) {
    try {
      await handle?.close()
    } catch {
      // Preserve the mutation failure; the exclusive temporary path is still cleaned below.
    }
    if (temporaryExists) {
      try {
        await unlink(temporaryPath)
      } catch (cleanupError) {
        if (!(isNodeError(cleanupError) && cleanupError.code === 'ENOENT')) {
          throw new AggregateError(
            [error, cleanupError],
            'Codex hooks mutation failed and its temporary file could not be cleaned.',
          )
        }
      }
    }
    throw error
  }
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

function hookEventKeyLabel(event: CodexHookEventName): string {
  return event.replaceAll(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
}

function runtimeHookEventName(event: CodexHookEventName): string {
  return `${event[0].toLowerCase()}${event.slice(1)}`
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalJson(value[key])]),
  )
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

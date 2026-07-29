import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { CodexAdapter } from '../codex'
import { CodexDoctor } from './codex-doctor'
import {
  CODEX_HOOK_EVENTS,
  expectedControlRoomHook,
  installOrRepairControlRoomHooks,
} from './codex-hook-config'
import type { HookRelay } from './hook-relay'

type RuntimeHook = ReturnType<typeof expectedControlRoomHook> & {
  key: string
  sourcePath: string
  source: string
  pluginId: null
  displayOrder: number
  enabled: boolean
  isManaged: boolean
  trustStatus: string
}

interface DoctorFixtureOptions {
  initialDocument?: Record<string, unknown>
  hooksForScope?: (hooks: RuntimeHook[], cwd: string) => RuntimeHook[]
  returnedCwds?: (requestedCwds: string[]) => string[]
  errorsForScope?: (cwd: string) => Array<{ path: string; message: string }>
}

async function createDoctorFixture(options: DoctorFixtureOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'control-room-doctor-'))
  const hooksPath = join(directory, 'hooks.json')
  const socketPath = join(directory, 'private-relay.sock')
  if (options.initialDocument) {
    await writeFile(hooksPath, JSON.stringify(options.initialDocument))
  }
  await installOrRepairControlRoomHooks({ hooksPath, socketPath })
  const hooks: RuntimeHook[] = CODEX_HOOK_EVENTS.map((eventName, index) => ({
    ...expectedControlRoomHook(eventName, socketPath),
    key: String(index),
    sourcePath: hooksPath,
    source: 'user',
    pluginId: null,
    displayOrder: index,
    enabled: true,
    isManaged: false,
    trustStatus: 'trusted',
  }))
  const adapter = {
    listHooks: async ({ cwds }: { cwds?: string[] }) => {
      const requestedCwds = cwds ?? ['/workspace']
      const returnedCwds = options.returnedCwds?.(requestedCwds) ?? requestedCwds
      return {
        data: returnedCwds.map((cwd) => ({
          cwd,
          hooks: options.hooksForScope?.(hooks.map((hook) => ({ ...hook })), cwd) ?? hooks,
          warnings: [],
          errors: options.errorsForScope?.(cwd) ?? [],
        })),
      }
    },
    getRuntimeInfo: () => ({
      executablePath: '/Applications/ChatGPT.app/Contents/Resources/codex',
      executableSource: 'chatgpt-bundle' as const,
      version: '0.146.0-alpha.3.1',
      serverUserAgent: 'codex_cli_rs/0.146.0-alpha.3.1',
      codexHome: directory,
      platformFamily: 'unix',
      platformOs: 'macos',
      processId: 123,
    }),
  } as unknown as CodexAdapter
  const relay = {
    getHealth: () => ({
      state: 'listening' as const,
      socketPath,
      startedAt: 1_000,
      lastError: null,
    }),
  } as unknown as HookRelay
  const doctor = new CodexDoctor({
    adapter,
    relay,
    hooksPath,
    socketPath,
    observeDesktopProcess: async () => ({
      state: 'observed',
      running: false,
      count: 0,
      observedAt: 2_000,
    }),
  })
  return { doctor, hooksPath, socketPath }
}

describe('CodexDoctor', () => {
  it('separates local integrity, runtime trust, relay health, and Desktop process state', async () => {
    const { doctor, socketPath } = await createDoctorFixture()

    const report = await doctor.inspect(['/workspace'])
    expect(report).toMatchObject({
      overall: 'ready',
      localConfig: { state: 'installed' },
      runtime: { state: 'available', untrustedEvents: [] },
      relay: { state: 'listening' },
      desktopProcess: { state: 'observed', running: false, count: 0 },
    })
    expect(report.runtime.trustedEvents).toHaveLength(CODEX_HOOK_EVENTS.length)
    expect(JSON.stringify(report)).not.toContain(socketPath)
  })

  it('does not trust a tagged command whose exact managed suffix was modified', async () => {
    const { doctor } = await createDoctorFixture({
      hooksForScope: (hooks) =>
        hooks.map((hook) =>
          hook.eventName === 'stop' ? { ...hook, command: `${hook.command} # modified` } : hook,
        ),
    })

    const report = await doctor.inspect(['/workspace'])

    expect(report.overall).not.toBe('ready')
    expect(report.runtime.trustedEvents).not.toContain('Stop')
    expect(report.runtime.untrustedEvents).toContain('Stop')
  })

  it('does not trust an otherwise exact handler with the wrong runtime hash', async () => {
    const { doctor } = await createDoctorFixture({
      hooksForScope: (hooks) =>
        hooks.map((hook) =>
          hook.eventName === 'permissionRequest'
            ? { ...hook, currentHash: 'sha256:wrong' }
            : hook,
        ),
    })

    const report = await doctor.inspect(['/workspace'])

    expect(report.overall).not.toBe('ready')
    expect(report.runtime.trustedEvents).not.toContain('PermissionRequest')
    expect(report.runtime.untrustedEvents).toContain('PermissionRequest')
  })

  it('requires every expected event in every sampled cwd', async () => {
    const { doctor } = await createDoctorFixture({
      hooksForScope: (hooks, cwd) =>
        cwd === '/workspace/two'
          ? hooks.filter((hook) => hook.eventName !== 'sessionEnd')
          : hooks,
    })

    const report = await doctor.inspect(['/workspace/one', '/workspace/two'])

    expect(report.overall).not.toBe('ready')
    expect(report.runtime.sampledCwds).toEqual(['/workspace/one', '/workspace/two'])
    expect(report.runtime.untrustedEvents).toContain('SessionEnd')
  })

  it('rejects duplicate returned scopes that omit a requested cwd', async () => {
    const { doctor } = await createDoctorFixture({
      returnedCwds: () => ['/workspace/one', '/workspace/one'],
    })

    const report = await doctor.inspect(['/workspace/one', '/workspace/two'])

    expect(report.overall).not.toBe('ready')
  })

  it('rejects extra returned scopes beyond the exact requested cwd identities', async () => {
    const { doctor } = await createDoctorFixture({
      returnedCwds: (requested) => [...requested, '/workspace/extra'],
    })

    const report = await doctor.inspect(['/workspace/one', '/workspace/two'])
    expect(report.overall).not.toBe('ready')
  })

  it('does not report ready when a runtime scope reports an error', async () => {
    const { doctor } = await createDoctorFixture({
      errorsForScope: (cwd) => [{ path: `${cwd}/hooks.json`, message: 'parse failure' }],
    })

    const report = await doctor.inspect(['/workspace'])
    expect(report.overall).not.toBe('ready')
    expect(report.runtime.errors).toContain('parse failure')
  })

  it('surfaces preserved future top-level fields as runtime-incompatible', async () => {
    const { doctor } = await createDoctorFixture({
      initialDocument: {
        description: 'User hooks',
        futureRuntimeMetadata: { revision: 7 },
        hooks: {},
      },
    })

    const report = await doctor.inspect(['/workspace'])

    expect(report).toMatchObject({
      overall: 'partial',
      localConfig: {
        state: 'installed',
        error: 'Unsupported top-level fields: futureRuntimeMetadata',
      },
    })
    expect(report.runtime.errors).toContain(
      'Unsupported top-level fields: futureRuntimeMetadata',
    )
  })
})

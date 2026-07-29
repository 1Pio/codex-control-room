import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CodexAdapter } from '../codex'
import { CHATGPT_BUNDLED_CODEX_PATH } from '../codex/executable'
import {
  CODEX_HOOK_EVENTS,
  CONTROL_ROOM_HOOK_TAG,
  expectedControlRoomHook,
  inspectControlRoomHooks,
  installOrRepairControlRoomHooks,
  uninstallControlRoomHooks,
} from './codex-hook-config'

describe('Control Room Codex hook configuration', () => {
  it('publishes the exact normalized runtime identity for each managed handler', () => {
    expect(expectedControlRoomHook('Stop', '/tmp/relay.sock')).toEqual({
      configEventName: 'Stop',
      eventName: 'stop',
      handlerType: 'command',
      matcher: null,
      command:
        "CODEX_CONTROL_ROOM_MANAGED_HOOK=codex-control-room CODEX_CONTROL_ROOM_HOOK_SCHEMA=1 /usr/bin/curl --silent --fail --max-time 2 --unix-socket '/tmp/relay.sock' --header 'Content-Type: application/json' --data-binary @- http://localhost/hook 2>/dev/null || true",
      timeoutSec: 3,
      statusMessage: null,
      additionalContextLimit: null,
      currentHash: 'sha256:47c5fe6063fbd5f1a760c666d6e018385b4ea088e5fb1c251329569dcc2d7b7a',
    })
  })

  it('matches the installed Codex runtime hash in an isolated temporary home', async () => {
    if (!existsSync(CHATGPT_BUNDLED_CODEX_PATH)) return
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), 'control-room-runtime-hash-')),
    )
    const hooksPath = join(directory, 'hooks.json')
    const socketPath = join(directory, 'relay.sock')
    await installOrRepairControlRoomHooks({ hooksPath, socketPath })
    const adapter = new CodexAdapter({
      resolveExecutable: async () => ({
        path: CHATGPT_BUNDLED_CODEX_PATH,
        source: 'chatgpt-bundle',
      }),
      spawnProcess: (executablePath) =>
        spawn(executablePath, ['app-server', '--stdio'], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, CODEX_HOME: directory },
        }),
      idleTimeoutMs: 0,
      requestTimeoutMs: 10_000,
    })

    try {
      const listed = await adapter.listHooks({ cwds: [directory] })
      const runtimeHooks = listed.data
        .flatMap((scope) => scope.hooks)
        .filter((hook) => hook.sourcePath === hooksPath)
      for (const event of CODEX_HOOK_EVENTS) {
        const expected = expectedControlRoomHook(event, socketPath)
        expect(
          runtimeHooks.find((hook) => hook.eventName === expected.eventName)?.currentHash,
        ).toBe(expected.currentHash)
      }
    } finally {
      adapter.dispose()
    }
  }, 20_000)

  it('repairs only tagged handlers and preserves every user-owned value', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-'))
    const hooksPath = join(directory, 'hooks.json')
    const userHandler = {
      type: 'command',
      command: '/usr/local/bin/my-audit-hook',
      timeout: 42,
    }
    await writeFile(
      hooksPath,
      JSON.stringify({
        description: 'My hooks',
        futureRuntimeMetadata: { revision: 7, owner: 'user' },
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [userHandler] },
            {
              matcher: '.*',
              hooks: [{ type: 'command', command: `${CONTROL_ROOM_HOOK_TAG} stale` }],
            },
          ],
          CustomFutureEvent: [
            { matcher: '*', hooks: [userHandler] },
            { hooks: [{ type: 'command', command: `${CONTROL_ROOM_HOOK_TAG} legacy` }] },
          ],
        },
      }),
    )

    const result = await installOrRepairControlRoomHooks({
      hooksPath,
      socketPath: join(directory, 'relay socket.sock'),
    })

    expect(result.changed).toBe(true)
    const written = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    expect(written.description).toBe('My hooks')
    expect(written.futureRuntimeMetadata).toEqual({ revision: 7, owner: 'user' })
    expect(written.hooks.CustomFutureEvent).toEqual([{ matcher: '*', hooks: [userHandler] }])
    expect(written.hooks.PreToolUse[0]).toEqual({ matcher: 'Bash', hooks: [userHandler] })

    for (const event of CODEX_HOOK_EVENTS) {
      const tagged = written.hooks[event]
        .flatMap((group: { hooks?: unknown[] }) => group.hooks ?? [])
        .filter(
          (handler: { command?: string }) =>
            typeof handler.command === 'string' && handler.command.includes(CONTROL_ROOM_HOOK_TAG),
        )
      expect(tagged, event).toHaveLength(1)
    }

    await expect(
      inspectControlRoomHooks({ hooksPath, socketPath: join(directory, 'relay socket.sock') }),
    ).resolves.toMatchObject({
      state: 'installed',
      missingEvents: [],
      modifiedEvents: [],
      foreignTopLevelFields: ['futureRuntimeMetadata'],
      compatibilityError: 'Unsupported top-level fields: futureRuntimeMetadata',
    })

    await uninstallControlRoomHooks({ hooksPath })
    const uninstalled = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    expect(uninstalled.description).toBe('My hooks')
    expect(uninstalled.futureRuntimeMetadata).toEqual({ revision: 7, owner: 'user' })
    expect(uninstalled.hooks.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [userHandler] }])
    expect(uninstalled.hooks.CustomFutureEvent).toEqual([{ matcher: '*', hooks: [userHandler] }])
  })

  it('marks changed managed handler metadata as needing repair', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-metadata-'))
    const hooksPath = join(directory, 'hooks.json')
    const socketPath = join(directory, 'relay.sock')
    await installOrRepairControlRoomHooks({ hooksPath, socketPath })
    const document = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    document.hooks.PermissionRequest[0].hooks[0].timeout = 124
    await writeFile(hooksPath, JSON.stringify(document))

    await expect(inspectControlRoomHooks({ hooksPath, socketPath })).resolves.toMatchObject({
      state: 'needs-repair',
      modifiedEvents: ['PermissionRequest'],
    })
  })

  it('repairs unexpected owned fields without changing a colocated foreign handler', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-owned-shape-'))
    const hooksPath = join(directory, 'hooks.json')
    const socketPath = join(directory, 'relay.sock')
    await installOrRepairControlRoomHooks({ hooksPath, socketPath })
    const document = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    const owned = document.hooks.Stop[0].hooks[0]
    document.hooks.Stop[0].hooks = [
      { ...owned, futureOwnedOption: true },
      { type: 'command', command: '/usr/bin/true', timeout: 9 },
    ]
    await writeFile(hooksPath, JSON.stringify(document))

    const inspected = await inspectControlRoomHooks({ hooksPath, socketPath })
    expect(inspected).toMatchObject({
      state: 'needs-repair',
      modifiedEvents: ['Stop'],
    })
    await installOrRepairControlRoomHooks({
      hooksPath,
      socketPath,
      expectedRevision: inspected.revision,
    })

    const repaired = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    expect(
      repaired.hooks.Stop.flatMap((group: { hooks: unknown[] }) => group.hooks),
    ).toContainEqual({ type: 'command', command: '/usr/bin/true', timeout: 9 })
    expect(JSON.stringify(repaired)).not.toContain('futureOwnedOption')
  })

  it('repairs a tagged handler under an unexpected event without changing foreign handlers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-unexpected-event-'))
    const hooksPath = join(directory, 'hooks.json')
    const socketPath = join(directory, 'relay.sock')
    await installOrRepairControlRoomHooks({ hooksPath, socketPath })
    const document = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    const foreignHandler = { type: 'command', command: '/usr/bin/true', timeout: 9 }
    document.hooks.FutureEvent = [
      {
        hooks: [document.hooks.Stop[0].hooks[0], foreignHandler],
      },
    ]
    await writeFile(hooksPath, JSON.stringify(document))

    const inspected = await inspectControlRoomHooks({ hooksPath, socketPath })
    expect(inspected).toMatchObject({
      state: 'needs-repair',
      modifiedEvents: ['FutureEvent'],
    })
    await installOrRepairControlRoomHooks({
      hooksPath,
      socketPath,
      expectedRevision: inspected.revision,
    })

    const repaired = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    expect(repaired.hooks.FutureEvent).toEqual([{ hooks: [foreignHandler] }])
    await expect(inspectControlRoomHooks({ hooksPath, socketPath })).resolves.toMatchObject({
      state: 'installed',
      modifiedEvents: [],
    })
  })

  it('refuses a stale revision and preserves the existing file mode', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-revision-'))
    const hooksPath = join(directory, 'hooks.json')
    await writeFile(hooksPath, JSON.stringify({ description: 'first', hooks: {} }))
    await chmod(hooksPath, 0o640)
    const inspected = await inspectControlRoomHooks({ hooksPath, socketPath: '/tmp/relay.sock' })
    expect(inspected.revision).toMatch(/^[a-f0-9]{64}$/)

    await writeFile(hooksPath, JSON.stringify({ description: 'changed elsewhere', hooks: {} }))
    await expect(
      installOrRepairControlRoomHooks({
        hooksPath,
        socketPath: '/tmp/relay.sock',
        expectedRevision: inspected.revision,
      }),
    ).rejects.toThrow('changed since inspection')
    expect(JSON.parse(await readFile(hooksPath, 'utf8')).description).toBe('changed elsewhere')

    const current = await inspectControlRoomHooks({ hooksPath, socketPath: '/tmp/relay.sock' })
    await installOrRepairControlRoomHooks({
      hooksPath,
      socketPath: '/tmp/relay.sock',
      expectedRevision: current.revision,
    })
    expect((await stat(hooksPath)).mode & 0o777).toBe(0o640)
  })

  it('refuses to overwrite an external edit made after its temporary file is ready', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-hooks-pre-rename-race-'))
    const hooksPath = join(directory, 'hooks.json')
    const externalDocument = { description: 'external edit wins', hooks: {} }
    await writeFile(hooksPath, JSON.stringify({ description: 'before', hooks: {} }))
    const inspected = await inspectControlRoomHooks({ hooksPath, socketPath: '/tmp/relay.sock' })

    await expect(
      installOrRepairControlRoomHooks(
        {
          hooksPath,
          socketPath: '/tmp/relay.sock',
          expectedRevision: inspected.revision,
        },
        {
          beforeAtomicReplace: async () => {
            await writeFile(hooksPath, JSON.stringify(externalDocument))
          },
        },
      ),
    ).rejects.toThrow('changed since inspection')

    expect(JSON.parse(await readFile(hooksPath, 'utf8'))).toEqual(externalDocument)
    expect(await readdir(directory)).toEqual(['hooks.json'])
  })
})

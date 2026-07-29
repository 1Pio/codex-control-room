import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CODEX_HOOK_EVENTS,
  CONTROL_ROOM_HOOK_TAG,
  inspectControlRoomHooks,
  installOrRepairControlRoomHooks,
  uninstallControlRoomHooks,
} from './codex-hook-config'

describe('Control Room Codex hook configuration', () => {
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
    ).resolves.toMatchObject({ state: 'installed', missingEvents: [], modifiedEvents: [] })

    await uninstallControlRoomHooks({ hooksPath })
    const uninstalled = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    expect(uninstalled.description).toBe('My hooks')
    expect(uninstalled.hooks.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [userHandler] }])
    expect(uninstalled.hooks.CustomFutureEvent).toEqual([{ matcher: '*', hooks: [userHandler] }])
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
})

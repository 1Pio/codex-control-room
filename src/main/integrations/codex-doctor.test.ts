import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { CodexAdapter } from '../codex'
import { CodexDoctor } from './codex-doctor'
import {
  CODEX_HOOK_EVENTS,
  installOrRepairControlRoomHooks,
} from './codex-hook-config'
import type { HookRelay } from './hook-relay'

describe('CodexDoctor', () => {
  it('separates local integrity, runtime trust, relay health, and Desktop process state', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-doctor-'))
    const hooksPath = join(directory, 'hooks.json')
    const socketPath = join(directory, 'private-relay.sock')
    await installOrRepairControlRoomHooks({ hooksPath, socketPath })
    const document = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, any>
    const hooks = CODEX_HOOK_EVENTS.map((eventName, index) => ({
      key: String(index),
      eventName,
      handlerType: 'command',
      matcher: null,
      command: document.hooks[eventName][0].hooks[0].command,
      timeoutSec: 3,
      statusMessage: null,
      additionalContextLimit: null,
      sourcePath: hooksPath,
      source: 'user',
      pluginId: null,
      displayOrder: index,
      enabled: true,
      isManaged: false,
      currentHash: `hash-${index}`,
      trustStatus: 'trusted',
    }))
    const adapter = {
      listHooks: async ({ cwds }: { cwds?: string[] }) => ({
        data: (cwds ?? ['/workspace']).map((cwd) => ({
          cwd,
          hooks,
          warnings: [],
          errors: [],
        })),
      }),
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
})

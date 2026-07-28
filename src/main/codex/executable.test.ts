import { describe, expect, it } from 'vitest'

import {
  CHATGPT_BUNDLED_CODEX_PATH,
  CodexExecutableNotFoundError,
  resolveCodexExecutable,
} from './executable'

describe('resolveCodexExecutable', () => {
  it('prefers the ChatGPT bundle over configured and PATH binaries', async () => {
    const executable = await resolveCodexExecutable({
      configuredPath: '/configured/codex',
      pathEnvironment: '/usr/local/bin:/usr/bin',
      isExecutable: async (path) =>
        [CHATGPT_BUNDLED_CODEX_PATH, '/configured/codex', '/usr/local/bin/codex'].includes(
          path,
        ),
    })

    expect(executable).toEqual({
      path: CHATGPT_BUNDLED_CODEX_PATH,
      source: 'chatgpt-bundle',
    })
  })

  it('falls back to an absolute configured path and then PATH', async () => {
    const configured = await resolveCodexExecutable({
      bundledPath: '/missing/bundled',
      configuredPath: '/configured/codex',
      pathEnvironment: '/usr/local/bin',
      isExecutable: async (path) => path === '/configured/codex',
    })
    expect(configured.source).toBe('configured')

    const discovered = await resolveCodexExecutable({
      bundledPath: '/missing/bundled',
      configuredPath: '/missing/configured',
      pathEnvironment: '/opt/bin:/usr/local/bin',
      isExecutable: async (path) => path === '/usr/local/bin/codex',
    })
    expect(discovered).toEqual({ path: '/usr/local/bin/codex', source: 'path' })
  })

  it('reports bounded attempted paths when no binary is executable', async () => {
    await expect(
      resolveCodexExecutable({
        bundledPath: '/missing/bundled',
        configuredPath: '/missing/configured',
        pathEnvironment: '/opt/bin',
        isExecutable: async () => false,
      }),
    ).rejects.toMatchObject({
      name: 'CodexExecutableNotFoundError',
      attemptedPaths: ['/missing/bundled', '/missing/configured', '/opt/bin/codex'],
    } satisfies Partial<CodexExecutableNotFoundError>)
  })
})

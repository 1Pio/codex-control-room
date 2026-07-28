import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

export const CHATGPT_BUNDLED_CODEX_PATH =
  '/Applications/ChatGPT.app/Contents/Resources/codex'

export type CodexExecutableSource = 'chatgpt-bundle' | 'configured' | 'path'

export interface ResolvedCodexExecutable {
  path: string
  source: CodexExecutableSource
}

export interface CodexExecutableResolverOptions {
  bundledPath?: string
  configuredPath?: string | null
  pathEnvironment?: string
  platform?: NodeJS.Platform
  isExecutable?: (path: string) => Promise<boolean>
}

export class CodexExecutableNotFoundError extends Error {
  readonly attemptedPaths: string[]

  constructor(attemptedPaths: string[]) {
    super(
      `Could not find an executable Codex binary. Checked: ${attemptedPaths.join(', ') || 'no paths'}`,
    )
    this.name = 'CodexExecutableNotFoundError'
    this.attemptedPaths = attemptedPaths
  }
}

export async function resolveCodexExecutable(
  options: CodexExecutableResolverOptions = {},
): Promise<ResolvedCodexExecutable> {
  const isExecutable = options.isExecutable ?? defaultIsExecutable
  const attemptedPaths: string[] = []
  const seen = new Set<string>()

  const tryPath = async (
    candidate: string | null | undefined,
    source: CodexExecutableSource,
  ): Promise<ResolvedCodexExecutable | null> => {
    if (!candidate || seen.has(candidate)) return null
    seen.add(candidate)
    attemptedPaths.push(candidate)
    return (await isExecutable(candidate)) ? { path: candidate, source } : null
  }

  const bundled = await tryPath(
    options.bundledPath ?? CHATGPT_BUNDLED_CODEX_PATH,
    'chatgpt-bundle',
  )
  if (bundled) return bundled

  if (options.configuredPath) {
    if (!isAbsolute(options.configuredPath)) {
      attemptedPaths.push(options.configuredPath)
    } else {
      const configured = await tryPath(options.configuredPath, 'configured')
      if (configured) return configured
    }
  }

  const executableName = options.platform === 'win32' ? 'codex.exe' : 'codex'
  for (const directory of (options.pathEnvironment ?? process.env.PATH ?? '').split(delimiter)) {
    if (!directory) continue
    const fromPath = await tryPath(join(directory, executableName), 'path')
    if (fromPath) return fromPath
  }

  throw new CodexExecutableNotFoundError(attemptedPaths)
}

async function defaultIsExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

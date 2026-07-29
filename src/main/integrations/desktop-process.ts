import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface DesktopProcessObservation {
  state: 'observed' | 'error'
  running: boolean
  count: number
  observedAt: number
}

export async function observeChatGptDesktopProcess(): Promise<DesktopProcessObservation> {
  const observedAt = Date.now()
  const { stdout } = await execFileAsync('/bin/ps', ['-axo', 'comm='], {
    timeout: 2_000,
    maxBuffer: 1024 * 1024,
  })
  const count = stdout
    .split('\n')
    .map((command) => command.trim())
    .filter((command) => command.length > 0 && basename(command) === 'ChatGPT').length
  return { state: 'observed', running: count > 0, count, observedAt }
}

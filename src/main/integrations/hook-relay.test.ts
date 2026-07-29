import { request } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { HookLifecycleStore } from './hook-lifecycle'
import { HookRelay } from './hook-relay'

describe('HookRelay', () => {
  it('passes PermissionRequest through on timeout and emits a decision only after user action', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-'))
    const socketPath = join(directory, 'relay.sock')
    const store = new HookLifecycleStore({ permissionTimeoutMs: 500 })
    const relay = new HookRelay({ socketPath, store, decisionTimeoutMs: 30 })
    await relay.start()

    const permission = {
      session_id: 'session-1',
      turn_id: 'turn-1',
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'pwd' },
    }
    const timedOut = await postHook(socketPath, permission)
    expect(timedOut).toEqual({ statusCode: 204, body: '' })
    expect(store.get('session-1')?.pendingActions).toEqual([])

    const nextPermission = { ...permission, tool_input: { command: 'git status' } }
    const pending = new Promise<string>((resolve) => {
      const unsubscribe = relay.subscribe((event) => {
        if (!event.pendingActionId) return
        unsubscribe()
        resolve(event.pendingActionId)
      })
    })
    const responsePromise = postHook(socketPath, nextPermission)
    const actionId = await pending
    expect(relay.decidePermission(actionId, { behavior: 'deny', message: 'Not now.' })).toBe(
      true,
    )
    const decided = await responsePromise
    expect(decided.statusCode).toBe(200)
    expect(JSON.parse(decided.body)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'Not now.' },
      },
    })

    await relay.stop()
  })
})

function postHook(
  socketPath: string,
  payload: Record<string, unknown>,
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload)
    const call = request(
      {
        socketPath,
        path: '/hook',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        response.on('end', () =>
          resolve({
            statusCode: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    call.on('error', reject)
    call.end(body)
  })
}

import { request } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { connect } from 'node:net'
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
    relay.setDecisionSurfaceAvailable(true)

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
        if (event.kind !== 'ingested' || !event.pendingActionId) return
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

  it('never allows a request without exact valid tool input and emits resolution changes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-input-'))
    const socketPath = join(directory, 'relay.sock')
    const store = new HookLifecycleStore()
    const relay = new HookRelay({ socketPath, store, decisionTimeoutMs: 500 })
    await relay.start()
    relay.setDecisionSurfaceAvailable(true)
    const changes: string[] = []
    relay.subscribe((event) => changes.push(event.kind))

    const pending = waitForPending(relay)
    const response = postHook(socketPath, {
      session_id: 'session-1',
      turn_id: 'turn-1',
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
    })
    const actionId = await pending
    expect(relay.decidePermission(actionId, { behavior: 'allow' })).toBe(false)
    expect(relay.decidePermission(actionId, { behavior: 'deny', message: 'Incomplete.' })).toBe(
      true,
    )
    await expect(response).resolves.toMatchObject({ statusCode: 200 })
    expect(changes).toEqual(['ingested', 'pending-resolved'])
    expect(store.get('session-1')?.pendingActions).toEqual([])
    await relay.stop()
  })

  it('allows only actions ingested under the exact current trusted config revision', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-trust-'))
    const socketPath = join(directory, 'relay.sock')
    const store = new HookLifecycleStore()
    const relay = new HookRelay({ socketPath, store, decisionTimeoutMs: 500 })
    await relay.start()
    relay.setDecisionSurfaceAvailable(true)

    const preTrustPending = waitForPending(relay)
    const preTrustResponse = postHook(socketPath, permissionPayload('pwd'))
    const preTrustId = await preTrustPending
    expect(relay.decidePermission(preTrustId, { behavior: 'allow' })).toBe(false)
    store.setTrustedConfigRevision('revision-1')
    await expect(preTrustResponse).resolves.toEqual({ statusCode: 204, body: '' })

    const trustedPending = waitForPending(relay)
    const trustedResponse = postHook(socketPath, permissionPayload('git status'))
    const trustedId = await trustedPending
    expect(relay.decidePermission(trustedId, { behavior: 'allow' })).toBe(true)
    await expect(trustedResponse).resolves.toMatchObject({ statusCode: 200 })

    const changedPending = waitForPending(relay)
    const changedResponse = postHook(socketPath, permissionPayload('ls'))
    await changedPending
    store.setTrustedConfigRevision('revision-2')
    await expect(changedResponse).resolves.toEqual({ statusCode: 204, body: '' })
    await relay.stop()
  })

  it('caps global waiters and connections and passes overflow through immediately', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-cap-'))
    const socketPath = join(directory, 'relay.sock')
    const store = new HookLifecycleStore()
    const relay = new HookRelay({
      socketPath,
      store,
      decisionTimeoutMs: 500,
      maxPendingDecisions: 1,
      maxConnections: 8,
    })
    await relay.start()
    relay.setDecisionSurfaceAvailable(true)
    const firstPending = waitForPending(relay)
    const firstResponse = postHook(socketPath, permissionPayload('pwd'))
    const firstId = await firstPending
    await expect(postHook(socketPath, permissionPayload('git status'))).resolves.toEqual({
      statusCode: 204,
      body: '',
    })
    expect(relay.decidePermission(firstId, { behavior: 'deny', message: 'No.' })).toBe(true)
    await firstResponse
    await relay.stop()

    const connectionSocketPath = join(directory, 'connections.sock')
    const connectionRelay = new HookRelay({
      socketPath: connectionSocketPath,
      store: new HookLifecycleStore(),
      decisionTimeoutMs: 500,
      maxPendingDecisions: 4,
      maxConnections: 1,
    })
    await connectionRelay.start()
    connectionRelay.setDecisionSurfaceAvailable(true)
    const heldPending = waitForPending(connectionRelay)
    const heldResponse = postHook(connectionSocketPath, permissionPayload('pwd'))
    const heldId = await heldPending
    await expect(postHook(connectionSocketPath, permissionPayload('ls'))).resolves.toEqual({
      statusCode: 204,
      body: '',
    })
    connectionRelay.decidePermission(heldId, { behavior: 'deny', message: 'No.' })
    await heldResponse
    await connectionRelay.stop()
  })

  it('fails through immediately without a live decision surface and resolves mid-wait loss', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-surface-'))
    const socketPath = join(directory, 'relay.sock')
    const relay = new HookRelay({
      socketPath,
      store: new HookLifecycleStore(),
      decisionTimeoutMs: 500,
    })
    await relay.start()
    await expect(postHook(socketPath, permissionPayload('pwd'))).resolves.toEqual({
      statusCode: 204,
      body: '',
    })

    relay.setDecisionSurfaceAvailable(true)
    const pending = waitForPending(relay)
    const response = postHook(socketPath, permissionPayload('git status'))
    await pending
    relay.setDecisionSurfaceAvailable(false)
    await expect(response).resolves.toEqual({ statusCode: 204, body: '' })
    await relay.stop()
  })

  it('resolves a live waiter when bounded store eviction removes its action', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-eviction-'))
    const socketPath = join(directory, 'relay.sock')
    const store = new HookLifecycleStore({ maxPendingActionsPerSession: 1 })
    const relay = new HookRelay({
      socketPath,
      store,
      decisionTimeoutMs: 500,
      maxPendingDecisions: 4,
    })
    await relay.start()
    relay.setDecisionSurfaceAvailable(true)
    const firstPending = waitForPending(relay)
    const firstResponse = postHook(socketPath, permissionPayload('pwd'))
    await firstPending
    const secondPending = waitForPending(relay)
    const secondResponse = postHook(socketPath, permissionPayload('git status'))
    const secondId = await secondPending
    await expect(firstResponse).resolves.toEqual({ statusCode: 204, body: '' })
    relay.decidePermission(secondId, { behavior: 'deny', message: 'No.' })
    await secondResponse
    await relay.stop()
  })

  it('bounds partial-body reads and does not let stalled sockets block shutdown', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'control-room-relay-stall-'))
    const socketPath = join(directory, 'relay.sock')
    const relay = new HookRelay({
      socketPath,
      store: new HookLifecycleStore(),
      bodyReadTimeoutMs: 20,
    })
    await relay.start()
    const timedOut = await partialPost(socketPath)
    expect(timedOut).toContain('204 No Content')

    const stalled = connect(socketPath)
    await new Promise<void>((resolve, reject) => {
      stalled.once('connect', resolve)
      stalled.once('error', reject)
    })
    stalled.write(
      'POST /hook HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n{',
    )
    const stalledClosed = new Promise<void>((resolve) => stalled.once('close', resolve))
    await expect(relay.stop()).resolves.toBeUndefined()
    await stalledClosed
    expect(stalled.destroyed).toBe(true)

    const oversizedSocketPath = join(directory, 'oversized.sock')
    const oversizedRelay = new HookRelay({
      socketPath: oversizedSocketPath,
      store: new HookLifecycleStore(),
      maxBodyBytes: 4,
      bodyReadTimeoutMs: 5_000,
    })
    await oversizedRelay.start()
    const oversized = await partialPost(oversizedSocketPath, '12345')
    expect(oversized).toContain('413 Payload Too Large')
    await oversizedRelay.stop()
  })
})

function waitForPending(relay: HookRelay): Promise<string> {
  return new Promise((resolve) => {
    const unsubscribe = relay.subscribe((event) => {
      if (event.kind !== 'ingested' || !event.pendingActionId) return
      unsubscribe()
      resolve(event.pendingActionId)
    })
  })
}

function permissionPayload(command: string): Record<string, unknown> {
  return {
    session_id: 'session-1',
    turn_id: 'turn-1',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    cwd: '/workspace',
    tool_input: { command },
  }
}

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

function partialPost(socketPath: string, partialBody = '{'): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath)
    const chunks: Buffer[] = []
    socket.once('connect', () => {
      socket.write(
        `POST /hook HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n${partialBody}`,
      )
    })
    socket.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    socket.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    socket.once('error', reject)
  })
}

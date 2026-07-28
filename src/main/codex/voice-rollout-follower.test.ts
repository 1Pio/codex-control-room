import { appendFile, mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { VoiceRolloutFollower } from './voice-rollout-follower'

function jsonl(record: unknown): string {
  return `${JSON.stringify(record)}\n`
}

async function createRollout(
  records: unknown[],
  name = 'rollout-2026-07-29T00-00-00-thread-one.jsonl',
): Promise<{ codexHome: string; path: string }> {
  const codexHome = await mkdtemp(join(tmpdir(), 'control-room-voice-'))
  const directory = join(codexHome, 'sessions', '2026', '07', '29')
  await mkdir(directory, { recursive: true })
  const path = join(directory, name)
  await writeFile(path, records.map(jsonl).join(''))
  return { codexHome, path }
}

const session = {
  timestamp: '2026-07-29T08:00:00.000Z',
  type: 'session_meta',
  payload: { id: 'thread-one' },
}
const activeContext = {
  timestamp: '2026-07-29T08:00:01.000Z',
  type: 'turn_context',
  payload: { realtime_active: true },
}
const userMessage = {
  timestamp: '2026-07-29T08:00:02.000Z',
  type: 'response_item',
  payload: {
    type: 'message',
    role: 'user',
    content: [{ type: 'input_text', text: 'Hello voice' }],
  },
}

describe('VoiceRolloutFollower', () => {
  it('selects one recent active rollout and emits only normal message records', async () => {
    const { codexHome } = await createRollout([
      session,
      activeContext,
      { type: 'event_msg', payload: { type: 'agent_reasoning', text: 'private' } },
      userMessage,
      {
        timestamp: '2026-07-29T08:00:03.000Z',
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Hello back' }],
        },
      },
    ])
    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })

    await follower.start()
    expect(follower.getSnapshot()).toMatchObject({
      availability: 'available',
      source: { threadId: 'thread-one' },
      messages: [
        { role: 'user', text: 'Hello voice' },
        { role: 'assistant', text: 'Hello back' },
      ],
    })
    follower.stop()
    expect(follower.getSnapshot()).toMatchObject({ availability: 'unavailable', messages: [] })
  })

  it('follows only complete appended lines and tolerates malformed JSONL', async () => {
    const { codexHome, path } = await createRollout([session, activeContext, userMessage])
    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })
    await follower.start()

    const assistant = JSON.stringify({
      timestamp: new Date().toISOString(),
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'A complete append' }],
      },
    })
    await appendFile(path, `{malformed}\n${assistant.slice(0, 20)}`)
    await follower.refresh()
    expect(follower.getSnapshot().messages).toHaveLength(1)

    await appendFile(path, `${assistant.slice(20)}\n`)
    await follower.refresh()
    expect(follower.getSnapshot().messages).toMatchObject([
      { role: 'user', text: 'Hello voice' },
      { role: 'assistant', text: 'A complete append' },
    ])
    follower.stop()
  })

  it('drops prior content before switching to a newer active source', async () => {
    const { codexHome } = await createRollout([session, activeContext, userMessage])
    const directory = join(codexHome, 'sessions', '2026', '07', '29')
    const newerPath = join(directory, 'rollout-2026-07-29T00-01-00-thread-two.jsonl')
    await writeFile(
      newerPath,
      [
        { ...session, payload: { id: 'thread-two' } },
        activeContext,
        {
          ...userMessage,
          payload: {
            ...userMessage.payload,
            content: [{ type: 'input_text', text: 'Only the new source' }],
          },
        },
      ]
        .map(jsonl)
        .join(''),
    )
    const future = new Date(Date.now() + 2_000)
    await utimes(newerPath, future, future)

    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })
    await follower.start()

    const snapshot = follower.getSnapshot()
    expect(snapshot).toMatchObject({
      availability: 'available',
      source: { threadId: 'thread-two' },
      messages: [{ text: 'Only the new source' }],
    })
    expect(snapshot.messages.some((message) => message.text === 'Hello voice')).toBe(false)
    follower.stop()
  })

  it('becomes unavailable when the latest context is not realtime active', async () => {
    const { codexHome } = await createRollout([
      session,
      activeContext,
      userMessage,
      { type: 'turn_context', payload: { realtime_active: false } },
    ])
    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })

    await follower.start()
    expect(follower.getSnapshot()).toMatchObject({
      availability: 'unavailable',
      source: null,
      messages: [],
    })
    follower.stop()
  })

  it('drops transcript evidence when Codex records the voice conversation closing', async () => {
    const { codexHome } = await createRollout([
      session,
      activeContext,
      userMessage,
      {
        timestamp: '2026-07-29T08:00:04.000Z',
        type: 'event_msg',
        payload: { type: 'realtime_conversation_closed' },
      },
    ])
    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })

    await follower.start()
    expect(follower.getSnapshot()).toMatchObject({
      availability: 'unavailable',
      source: null,
      messages: [],
    })
    follower.stop()
  })

  it('does not treat a turn context without realtime_active as a close', async () => {
    const { codexHome } = await createRollout([
      session,
      activeContext,
      userMessage,
      { type: 'turn_context', payload: { cwd: '/tmp/example' } },
    ])
    const follower = new VoiceRolloutFollower({
      codexHome,
      pollIntervalMs: 60_000,
      now: () => Date.now(),
    })

    await follower.start()
    expect(follower.getSnapshot()).toMatchObject({
      availability: 'available',
      messages: [{ text: 'Hello voice' }],
    })
    follower.stop()
  })
})

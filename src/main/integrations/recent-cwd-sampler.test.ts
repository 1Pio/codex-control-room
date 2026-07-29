import { describe, expect, it } from 'vitest'

import { RecentCwdSampler } from './recent-cwd-sampler'

describe('RecentCwdSampler', () => {
  it('retains the newest 32 unique working directories from newest-first input', () => {
    const sampler = new RecentCwdSampler()
    const newestFirst = Array.from({ length: 40 }, (_, index) => `/workspace/cwd-${index}`)

    sampler.replaceFromRecencyOrder([
      newestFirst[0],
      newestFirst[0],
      ...newestFirst.slice(1),
    ])

    expect(sampler.list()).toEqual(newestFirst.slice(0, 32))
    expect(sampler.list()).not.toContain('/workspace/cwd-39')
  })

  it('promotes the current working directory without duplicating it', () => {
    const sampler = new RecentCwdSampler(3)
    sampler.replaceFromRecencyOrder(['/one', '/two', '/three'])

    sampler.prioritize('/two')
    sampler.prioritize('/four')

    expect(sampler.list()).toEqual(['/four', '/two', '/one'])
  })

  it('ignores empty and oversized paths without displacing representative scopes', () => {
    const sampler = new RecentCwdSampler(2)
    sampler.replaceFromRecencyOrder(['', `/${'x'.repeat(4_097)}`, '/one', '/two'])
    sampler.prioritize(`/${'y'.repeat(4_097)}`)
    expect(sampler.list()).toEqual(['/one', '/two'])
  })
})

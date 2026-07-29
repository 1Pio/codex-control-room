import { describe, expect, it } from 'vitest'

import { boundDiscoveryPage } from './thread-discovery'

describe('boundDiscoveryPage', () => {
  it('takes only the remaining capacity from an oversized page', () => {
    const result = boundDiscoveryPage(
      Array.from({ length: 250 }, (_, index) => `thread-${index}`),
      4_900,
      5_000,
      null,
    )

    expect(result.accepted).toHaveLength(100)
    expect(result).toMatchObject({
      nextCursor: null,
      truncated: true,
      shouldContinue: false,
    })
  })

  it('marks an exact ceiling as truncated when the server reports another page', () => {
    const result = boundDiscoveryPage(
      Array.from({ length: 100 }, (_, index) => `thread-${index}`),
      4_900,
      5_000,
      'next-page',
    )

    expect(result.accepted).toHaveLength(100)
    expect(result).toMatchObject({
      nextCursor: 'next-page',
      truncated: true,
      shouldContinue: false,
    })
  })

  it('does not claim truncation when an exact ceiling is the complete result', () => {
    const result = boundDiscoveryPage(
      Array.from({ length: 100 }, (_, index) => `thread-${index}`),
      4_900,
      5_000,
      null,
    )

    expect(result).toMatchObject({
      truncated: false,
      shouldContinue: false,
    })
  })
})

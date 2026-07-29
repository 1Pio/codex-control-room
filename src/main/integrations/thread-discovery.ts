export interface BoundedDiscoveryPage<T> {
  accepted: T[]
  nextCursor: string | null
  truncated: boolean
  shouldContinue: boolean
}

export function boundDiscoveryPage<T>(
  page: readonly T[],
  loadedCount: number,
  ceiling: number,
  nextCursor: string | null,
): BoundedDiscoveryPage<T> {
  if (!Number.isSafeInteger(loadedCount) || loadedCount < 0) {
    throw new RangeError('loadedCount must be a non-negative safe integer')
  }
  if (!Number.isSafeInteger(ceiling) || ceiling <= 0 || loadedCount > ceiling) {
    throw new RangeError('ceiling must be a positive safe integer at least as large as loadedCount')
  }

  const remaining = ceiling - loadedCount
  const accepted = page.slice(0, remaining)
  const overflow = page.length > accepted.length
  const reachedCeiling = loadedCount + accepted.length === ceiling
  return {
    accepted,
    nextCursor,
    truncated: overflow || (reachedCeiling && nextCursor !== null),
    shouldContinue: !overflow && !reachedCeiling && nextCursor !== null,
  }
}

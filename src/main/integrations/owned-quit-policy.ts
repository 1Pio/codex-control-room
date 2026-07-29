import type { OwnedTurnState } from '../codex'

export function ownedStateBlocksQuit(
  state: OwnedTurnState | null,
  ownershipStarting = false,
): boolean {
  return (
    ownershipStarting ||
    state?.state === 'active' ||
    (state?.state === 'lost' && state.transportActive)
  )
}

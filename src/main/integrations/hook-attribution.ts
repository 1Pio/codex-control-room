export interface HookAttributionThread {
  id: string
  sessionId: string
}

/** Exact hook-action attribution within a session tree. */
export function hookActionTargetsThread(
  hookSessionId: string,
  agentId: string | null,
  thread: HookAttributionThread,
): boolean {
  if (thread.sessionId !== hookSessionId) return false
  return agentId === null
    ? thread.id === hookSessionId
    : thread.id === agentId
}

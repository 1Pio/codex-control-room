import type {
  CodexThread,
  CodexThreadListResponse,
  CodexThreadReadResponse,
  CodexTurn,
} from "../../shared/protocol";

export type ObservationSourceKind =
  | "codex-hook"
  | "codex-thread-list"
  | "codex-thread-read"
  | "codex-rollout"
  | "owned-app-server"
  | "process-observer";

export interface ObservationRef {
  kind: ObservationSourceKind;
  sourceId: string;
  observationId: string;
  observedAt: number;
  staleAfterMs: number;
}

export type SourceHealth = "fresh" | "stale" | "unavailable" | "error";

export interface SourceState {
  source: ObservationRef;
  health: SourceHealth;
  reason: string;
}

export type SessionLifecycle =
  | {
      kind: "unknown";
      reason: string;
      provenance: ObservationRef;
    }
  | {
      kind: "working";
      activity: "thinking" | "reading" | "editing" | "running" | "searching" | "other";
      label: string | null;
      turnId: string | null;
      provenance: ObservationRef;
    }
  | {
      kind: "waiting";
      reason: string;
      turnId: string | null;
      provenance: ObservationRef;
    }
  | {
      kind: "idle" | "completed" | "interrupted";
      turnId: string | null;
      provenance: ObservationRef;
    }
  | {
      kind: "failed";
      reason: string;
      turnId: string | null;
      provenance: ObservationRef;
    };

export type SessionAttention =
  | { kind: "none" }
  | {
      kind: "signal";
      reason: string;
      provenance: ObservationRef;
    }
  | {
      kind: "pending-action";
      actionIds: readonly string[];
      reason: string;
      provenance: ObservationRef;
    };

export interface SessionFreshness {
  kind: SourceHealth | "persisted";
  observedAt: number | null;
  sourceIds: readonly string[];
  reason: string;
}

export type CapabilityName =
  | "observe"
  | "open"
  | "resume"
  | "followup"
  | "steer"
  | "answer";

export type SessionCapability =
  | {
      available: true;
      reason: string;
      handle: string | null;
      provenance: ObservationRef;
    }
  | {
      available: false;
      reason: string;
      handle: null;
      provenance: ObservationRef | null;
    };

export type SessionCapabilities = Readonly<Record<CapabilityName, SessionCapability>>;

export type SessionEvent =
  | TranscriptSessionEvent
  | ToolSessionEvent
  | StatusSessionEvent
  | SubagentSessionEvent;

interface SessionEventBase {
  id: string;
  sourceEventId: string;
  sessionId: string;
  turnId: string | null;
  occurredAt: number | null;
  provenance: ObservationRef;
}

export interface TranscriptSessionEvent extends SessionEventBase {
  kind: "transcript";
  role: "user" | "assistant" | "system";
  text: string;
  streaming: boolean;
}

export interface ToolSessionEvent extends SessionEventBase {
  kind: "tool";
  toolKind: string;
  label: string;
  status: "started" | "completed" | "failed" | "unknown";
}

export interface StatusSessionEvent extends SessionEventBase {
  kind: "status";
  status: string;
  label: string;
}

export interface SubagentSessionEvent extends SessionEventBase {
  kind: "subagent";
  childSessionId: string;
  status: string;
}

export interface SessionTurn {
  id: string;
  sessionId: string;
  status: CodexTurn["status"];
  startedAt: number | null;
  completedAt: number | null;
  eventIds: readonly string[];
  provenance: ObservationRef;
}

export type PendingActionKind = "approval" | "question" | "plan";

export interface PendingAction {
  id: string;
  sessionId: string;
  turnId: string | null;
  itemId: string | null;
  kind: PendingActionKind;
  title: string;
  detail: string | null;
  responseHandle: string | null;
  provenance: ObservationRef;
}

export interface OwnedTurnControl {
  providerSessionId: string;
  turnId: string;
  connectionGeneration: string;
  controlHandle: string;
  provenance: ObservationRef;
}

export interface SessionRecord {
  id: string;
  provider: "codex";
  providerSessionId: string;
  parentSessionId: string | null;
  ownedTurnControl: OwnedTurnControl | null;
  projectId: string;
  title: string;
  titleProvenance: ObservationRef;
  cwd: string | null;
  updatedAt: number;
  lifecycle: SessionLifecycle;
  attention: SessionAttention;
  capabilities: SessionCapabilities;
  turnIds: readonly string[];
  eventIds: readonly string[];
  subagentIds: readonly string[];
  pendingActionIds: readonly string[];
  provenance: readonly ObservationRef[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string | null;
  sessionIds: readonly string[];
  provenance: readonly ObservationRef[];
}

export interface LiveRoomState {
  now: number;
  sourcesById: Readonly<Record<string, SourceState>>;
  projectsById: Readonly<Record<string, ProjectRecord>>;
  sessionsById: Readonly<Record<string, SessionRecord>>;
  turnsById: Readonly<Record<string, SessionTurn>>;
  eventsById: Readonly<Record<string, SessionEvent>>;
  pendingActionsById: Readonly<Record<string, PendingAction>>;
  appliedObservations: Readonly<Record<string, true>>;
}

export interface LiveRoomSessionView extends SessionRecord {
  freshness: SessionFreshness;
}

export interface LiveRoomProjectView extends ProjectRecord {
  sessions: readonly LiveRoomSessionView[];
}

export type HookLifecycleSnapshot =
  | { kind: "unknown"; reason: string }
  | {
      kind: "working";
      activity: "thinking" | "reading" | "editing" | "running" | "searching" | "other";
      label?: string | null;
      turnId?: string | null;
    }
  | { kind: "waiting"; reason: string; turnId?: string | null }
  | { kind: "idle" | "completed" | "interrupted"; turnId?: string | null }
  | { kind: "failed"; reason: string; turnId?: string | null };

export type HookEventSnapshot =
  | {
      id: string;
      kind: "transcript";
      turnId?: string | null;
      occurredAt?: number | null;
      role: "user" | "assistant" | "system";
      text: string;
      streaming?: boolean;
    }
  | {
      id: string;
      kind: "tool";
      turnId?: string | null;
      occurredAt?: number | null;
      toolKind: string;
      label: string;
      status: ToolSessionEvent["status"];
    }
  | {
      id: string;
      kind: "status";
      turnId?: string | null;
      occurredAt?: number | null;
      status: string;
      label: string;
    };

export interface HookPendingActionSnapshot {
  id: string;
  kind: PendingActionKind;
  turnId?: string | null;
  itemId?: string | null;
  title: string;
  detail?: string | null;
  responseHandle?: string | null;
}

export interface HookSubagentSnapshot {
  providerSessionId: string;
  title: string;
  lifecycle: HookLifecycleSnapshot;
}

export interface CodexHookSessionSnapshot {
  providerSessionId: string;
  title?: string;
  cwd?: string | null;
  gitOrigin?: string | null;
  lifecycle: HookLifecycleSnapshot;
  resumableProviderId?: string | null;
  events?: readonly HookEventSnapshot[];
  subagents?: readonly HookSubagentSnapshot[];
  pendingActions?: readonly HookPendingActionSnapshot[];
}

export type LiveRoomAction =
  | {
      type: "codex/thread-list";
      source: ObservationRef & { kind: "codex-thread-list" };
      data: CodexThreadListResponse;
    }
  | {
      type: "codex/thread-read";
      source: ObservationRef & { kind: "codex-thread-read" };
      data: CodexThreadReadResponse;
    }
  | {
      type: "codex/hook-snapshot";
      source: ObservationRef & { kind: "codex-hook" };
      sessions: readonly CodexHookSessionSnapshot[];
    }
  | {
      type: "codex/owned-turn";
      source: ObservationRef & { kind: "owned-app-server" };
      providerSessionId: string;
      turnId: string;
      connectionGeneration: string;
      controlHandle: string;
    }
  | {
      type: "source/status";
      source: ObservationRef;
      health: Exclude<SourceHealth, "fresh">;
      reason: string;
    }
  | { type: "clock/tick"; now: number };

export function createLiveRoomState(now = Date.now()): LiveRoomState {
  return {
    now,
    sourcesById: {},
    projectsById: {},
    sessionsById: {},
    turnsById: {},
    eventsById: {},
    pendingActionsById: {},
    appliedObservations: {},
  };
}

export function reduceLiveRoomInputs(
  initial: LiveRoomState,
  actions: readonly LiveRoomAction[],
): LiveRoomState {
  return actions.reduce(liveRoomReducer, initial);
}

export function liveRoomReducer(
  state: LiveRoomState,
  action: LiveRoomAction,
): LiveRoomState {
  if (action.type === "clock/tick") {
    return tickSources(state, action.now);
  }

  const observationKey = `${action.source.sourceId}:${action.source.observationId}`;
  if (state.appliedObservations[observationKey]) return state;
  const currentSource = state.sourcesById[action.source.sourceId]?.source;
  if (currentSource && compareObservationRefs(action.source, currentSource) < 0) {
    return markObservationApplied(state, observationKey);
  }

  if (action.type === "source/status") {
    return applySourceStatus(state, action, observationKey);
  }
  if (action.type === "codex/thread-read") {
    return applyThreadRead(state, action.source, action.data, observationKey);
  }
  if (action.type === "codex/hook-snapshot") {
    return applyHookSnapshot(state, action.source, action.sessions, observationKey);
  }
  if (action.type === "codex/owned-turn") {
    return applyOwnedTurn(state, action, observationKey);
  }
  return applyThreadList(state, action.source, action.data, observationKey);
}

function compareObservationRefs(left: ObservationRef, right: ObservationRef): number {
  return left.observedAt - right.observedAt ||
    left.observationId.localeCompare(right.observationId);
}

const FACT_SOURCE_PRIORITY: Readonly<Record<ObservationSourceKind, number>> = {
  "codex-thread-list": 1,
  "codex-rollout": 2,
  "process-observer": 3,
  "codex-thread-read": 3,
  "codex-hook": 4,
  "owned-app-server": 5,
};

function shouldReplaceFact(previous: ObservationRef, incoming: ObservationRef): boolean {
  const priorityDelta = FACT_SOURCE_PRIORITY[incoming.kind] - FACT_SOURCE_PRIORITY[previous.kind];
  return priorityDelta > 0 ||
    (priorityDelta === 0 && compareObservationRefs(incoming, previous) >= 0);
}

function markObservationApplied(
  state: LiveRoomState,
  observationKey: string,
): LiveRoomState {
  return {
    ...state,
    appliedObservations: {
      ...state.appliedObservations,
      [observationKey]: true,
    },
  };
}

export function selectLiveRoomProjects(state: LiveRoomState): LiveRoomProjectView[] {
  return Object.values(state.projectsById)
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
    .map((project) => ({
      ...project,
      sessionIds: sortSessionIds(state, project.sessionIds),
      sessions: sortSessionIds(state, project.sessionIds)
        .flatMap((sessionId) => {
          const session = selectSession(state, sessionId);
          return session ? [session] : [];
        }),
    }));
}

export function selectSession(
  state: LiveRoomState,
  sessionId: string,
): LiveRoomSessionView | null {
  const session = state.sessionsById[sessionId];
  if (!session) return null;
  return {
    ...session,
    freshness: sessionFreshness(state, session),
    capabilities: effectiveCapabilities(state, session),
  };
}

export function selectAttentionSessions(state: LiveRoomState): LiveRoomSessionView[] {
  return Object.keys(state.sessionsById)
    .flatMap((sessionId) => {
      const session = selectSession(state, sessionId);
      return session?.attention.kind === "none" ? [] : session ? [session] : [];
    })
    .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
}

export function selectProjectSessions(
  state: LiveRoomState,
  projectId: string,
): LiveRoomSessionView[] {
  const project = state.projectsById[projectId];
  if (!project) return [];
  return sortSessionIds(state, project.sessionIds).flatMap((sessionId) => {
    const session = selectSession(state, sessionId);
    return session ? [session] : [];
  });
}

export function selectSubagents(
  state: LiveRoomState,
  parentSessionId: string,
): LiveRoomSessionView[] {
  const parent = state.sessionsById[parentSessionId];
  if (!parent) return [];
  return sortSessionIds(state, parent.subagentIds).flatMap((sessionId) => {
    const session = selectSession(state, sessionId);
    return session ? [session] : [];
  });
}

export function selectSessionTranscript(
  state: LiveRoomState,
  sessionId: string,
): TranscriptSessionEvent[] {
  return selectSessionEvents(state, sessionId)
    .filter((event): event is TranscriptSessionEvent => event.kind === "transcript");
}

export function selectSessionTimeline(
  state: LiveRoomState,
  sessionId: string,
): SessionEvent[] {
  return selectSessionEvents(state, sessionId);
}

export function selectSessionTurns(
  state: LiveRoomState,
  sessionId: string,
): SessionTurn[] {
  const session = state.sessionsById[sessionId];
  if (!session) return [];
  return session.turnIds
    .flatMap((turnId) => state.turnsById[turnId] ? [state.turnsById[turnId]] : [])
    .sort((left, right) =>
      (left.startedAt ?? left.provenance.observedAt) -
        (right.startedAt ?? right.provenance.observedAt) ||
      left.id.localeCompare(right.id),
    );
}

export function selectPendingActions(
  state: LiveRoomState,
  sessionId?: string,
): PendingAction[] {
  return Object.values(state.pendingActionsById)
    .filter((action) => !sessionId || action.sessionId === sessionId)
    .filter(
      (action) =>
        sourceStateForProvenance(state, action.provenance)?.health === "fresh",
    )
    .sort(compareObservedEntities);
}

function applyThreadList(
  state: LiveRoomState,
  source: ObservationRef,
  data: CodexThreadListResponse,
  observationKey: string,
): LiveRoomState {
  let next = registerFreshSource(state, source, observationKey);
  const originsByCwd = collectOriginsByCwd(data.data);
  for (const thread of data.data) {
    next = upsertThread(next, thread, source, originsByCwd, false);
  }
  return next;
}

function applyThreadRead(
  state: LiveRoomState,
  source: ObservationRef,
  data: CodexThreadReadResponse,
  observationKey: string,
): LiveRoomState {
  let next = registerFreshSource(state, source, observationKey);
  const originsByCwd = collectOriginsByCwd([data.thread]);
  next = upsertThread(next, data.thread, source, originsByCwd, true);
  return projectThreadEvents(next, data.thread, source);
}

function applyHookSnapshot(
  state: LiveRoomState,
  source: ObservationRef,
  sessions: readonly CodexHookSessionSnapshot[],
  observationKey: string,
): LiveRoomState {
  let next = registerFreshSource(state, source, observationKey);
  next = reconcileOmittedHookSessions(next, source, sessions);
  for (const snapshot of sessions) {
    next = upsertHookSession(next, snapshot, source);
  }
  return next;
}

function reconcileOmittedHookSessions(
  state: LiveRoomState,
  source: ObservationRef,
  snapshots: readonly CodexHookSessionSnapshot[],
): LiveRoomState {
  const includedProviderIds = new Set<string>();
  for (const snapshot of snapshots) {
    includedProviderIds.add(snapshot.providerSessionId);
    for (const subagent of snapshot.subagents ?? []) {
      includedProviderIds.add(subagent.providerSessionId);
    }
  }

  let changed = false;
  const pendingActionsById = { ...state.pendingActionsById };
  const sessionsById = { ...state.sessionsById };
  for (const session of Object.values(state.sessionsById)) {
    const observedBySource = session.provenance.some(
      (provenance) =>
        provenance.kind === "codex-hook" && provenance.sourceId === source.sourceId,
    );
    if (!observedBySource || includedProviderIds.has(session.providerSessionId)) continue;

    const omissionReason =
      "Session was not present in the source's current complete hook snapshot.";
    const lifecycleOwnedBySource =
      session.lifecycle.provenance.kind === "codex-hook" &&
      session.lifecycle.provenance.sourceId === source.sourceId;
    const attentionOwnedBySource =
      session.attention.kind !== "none" &&
      session.attention.provenance.kind === "codex-hook" &&
      session.attention.provenance.sourceId === source.sourceId;
    const capabilities = { ...session.capabilities };
    for (const name of Object.keys(capabilities) as CapabilityName[]) {
      const capability = capabilities[name];
      if (
        capability.available &&
        capability.provenance.kind === "codex-hook" &&
        capability.provenance.sourceId === source.sourceId
      ) {
        capabilities[name] = unavailableCapability(omissionReason, capability.provenance);
      }
    }

    const pendingActionIds = session.pendingActionIds.filter((actionId) => {
      const action = pendingActionsById[actionId];
      const ownedBySource =
        action?.provenance.kind === "codex-hook" &&
        action.provenance.sourceId === source.sourceId;
      if (ownedBySource) delete pendingActionsById[actionId];
      return !ownedBySource;
    });
    sessionsById[session.id] = {
      ...session,
      lifecycle: lifecycleOwnedBySource
        ? {
            kind: "unknown",
            reason: omissionReason,
            provenance: session.lifecycle.provenance,
          }
        : session.lifecycle,
      attention: attentionOwnedBySource ? { kind: "none" } : session.attention,
      capabilities,
      pendingActionIds,
    };
    changed = true;
  }

  return changed ? { ...state, sessionsById, pendingActionsById } : state;
}

function applyOwnedTurn(
  state: LiveRoomState,
  action: Extract<LiveRoomAction, { type: "codex/owned-turn" }>,
  observationKey: string,
): LiveRoomState {
  let next = registerFreshSource(state, action.source, observationKey);
  const sessionId = liveRoomSessionId("codex", action.providerSessionId);
  let session = next.sessionsById[sessionId];
  if (!session) {
    const project: Omit<ProjectRecord, "sessionIds" | "provenance"> = {
      id: "project:ungrouped",
      name: "Ungrouped",
      path: null,
    };
    const capabilities = baseThreadCapabilities(action.providerSessionId, action.source);
    session = {
      id: sessionId,
      provider: "codex",
      providerSessionId: action.providerSessionId,
      parentSessionId: null,
      ownedTurnControl: null,
      projectId: project.id,
      title: "Untitled session",
      titleProvenance: action.source,
      cwd: null,
      updatedAt: action.source.observedAt,
      lifecycle: {
        kind: "unknown",
        reason: "Turn ownership does not describe current activity.",
        provenance: action.source,
      },
      attention: { kind: "none" },
      capabilities,
      turnIds: [],
      eventIds: [],
      subagentIds: [],
      pendingActionIds: [],
      provenance: [action.source],
    };
    next = {
      ...next,
      projectsById: addSessionToProject(
        next.projectsById,
        project,
        sessionId,
        action.source,
      ),
      sessionsById: { ...next.sessionsById, [sessionId]: session },
    };
  }

  const control: OwnedTurnControl = {
    providerSessionId: action.providerSessionId,
    turnId: action.turnId,
    connectionGeneration: action.connectionGeneration,
    controlHandle: action.controlHandle,
    provenance: action.source,
  };
  const lifecycleTurnId = "turnId" in session.lifecycle ? session.lifecycle.turnId : null;
  const exactLiveTurn =
    session.lifecycle.kind === "working" && lifecycleTurnId === action.turnId;
  const steer = exactLiveTurn
    ? availableCapability(
        "This app owns the exact active turn on the recorded connection generation.",
        action.controlHandle,
        action.source,
      )
    : unavailableCapability(
        "The owned control does not match the session's reported active turn.",
        action.source,
      );
  return {
    ...next,
    sessionsById: {
      ...next.sessionsById,
      [sessionId]: {
        ...session,
        ownedTurnControl: control,
        capabilities: { ...session.capabilities, steer },
        provenance: appendUniqueProvenance(session.provenance, action.source),
      },
    },
  };
}

function upsertHookSession(
  state: LiveRoomState,
  snapshot: CodexHookSessionSnapshot,
  source: ObservationRef,
): LiveRoomState {
  const sessionId = liveRoomSessionId("codex", snapshot.providerSessionId);
  const previous = state.sessionsById[sessionId];
  const project = hookProject(state, previous, snapshot, source);
  const incomingLifecycle = lifecycleFromHook(snapshot.lifecycle, source);
  const lifecycle = previous && !shouldReplaceFact(previous.lifecycle.provenance, source)
    ? previous.lifecycle
    : incomingLifecycle;
  const ownedTurnControl = matchingFreshOwnedTurnControl(
    state,
    previous?.ownedTurnControl ?? null,
    lifecycle,
  );
  const capabilities = hookCapabilities(
    previous?.capabilities,
    snapshot,
    source,
    ownedTurnControl,
  );
  const pendingActions = snapshot.pendingActions ?? [];
  const pendingActionIds = pendingActions.map((action) => action.id);
  const answerableAction = pendingActions.find((action) => action.responseHandle);
  if (answerableAction?.responseHandle) {
    capabilities.answer = availableCapability(
      "The hook supplied an exact pending-action response handle.",
      answerableAction.responseHandle,
      source,
    );
  }
  const attention: SessionAttention = pendingActions.length
    ? {
        kind: "pending-action",
        actionIds: pendingActionIds,
        reason: pendingActions[0]?.title ?? "Action required",
        provenance: source,
      }
    : lifecycle.kind === "waiting"
      ? { kind: "signal", reason: lifecycle.reason, provenance: source }
      : { kind: "none" };
  const session: SessionRecord = {
    id: sessionId,
    provider: "codex",
    providerSessionId: snapshot.providerSessionId,
    parentSessionId: previous?.parentSessionId ?? null,
    ownedTurnControl,
    projectId: project.id,
    title:
      previous && !shouldReplaceFact(previous.titleProvenance, source)
        ? previous.title
        : snapshot.title?.trim() || previous?.title || "Untitled session",
    titleProvenance:
      previous && !shouldReplaceFact(previous.titleProvenance, source)
        ? previous.titleProvenance
        : snapshot.title?.trim()
          ? source
          : previous?.titleProvenance ?? source,
    cwd: normalizeCwd(snapshot.cwd) ?? previous?.cwd ?? project.path,
    updatedAt: Math.max(previous?.updatedAt ?? 0, source.observedAt),
    lifecycle,
    attention,
    capabilities,
    turnIds: previous?.turnIds ?? [],
    eventIds: previous?.eventIds ?? [],
    subagentIds: previous?.subagentIds ?? [],
    pendingActionIds,
    provenance: appendUniqueProvenance(previous?.provenance ?? [], source),
  };
  let next: LiveRoomState = {
    ...state,
    projectsById: addSessionToProject(
      removeSessionFromPreviousProject(state.projectsById, previous, project.id),
      project,
      sessionId,
      source,
    ),
    sessionsById: { ...state.sessionsById, [sessionId]: session },
  };
  next = projectHookEvents(next, sessionId, snapshot.events ?? [], source);
  next = projectHookLifecycleEvent(next, sessionId, lifecycle, source);
  next = projectPendingActions(next, sessionId, pendingActions, source);
  next = projectHookSubagents(next, sessionId, snapshot.subagents ?? [], source);
  return next;
}

function hookProject(
  state: LiveRoomState,
  previous: SessionRecord | undefined,
  snapshot: CodexHookSessionSnapshot,
  source: ObservationRef,
): Omit<ProjectRecord, "sessionIds" | "provenance"> {
  if (!snapshot.cwd && !snapshot.gitOrigin && previous) {
    const project = state.projectsById[previous.projectId];
    if (project) return { id: project.id, name: project.name, path: project.path };
  }
  const cwd = normalizeCwd(snapshot.cwd);
  const origin = normalizeGitOrigin(snapshot.gitOrigin);
  if (origin) {
    return {
      id: `project:git:${origin}`,
      name: repositoryName(origin) ?? (cwd ? basename(cwd) : "Repository"),
      path: cwd,
    };
  }
  if (cwd) return { id: `project:cwd:${cwd}`, name: basename(cwd), path: cwd };
  void source;
  return { id: "project:ungrouped", name: "Ungrouped", path: null };
}

function hookCapabilities(
  previous: SessionCapabilities | undefined,
  snapshot: CodexHookSessionSnapshot,
  source: ObservationRef,
  ownedTurnControl: OwnedTurnControl | null,
): Record<CapabilityName, SessionCapability> {
  const observedCapabilities = baseThreadCapabilities(snapshot.providerSessionId, source);
  const base = previous
    ? {
        ...previous,
        observe: observedCapabilities.observe,
        open: observedCapabilities.open,
      }
    : { ...observedCapabilities };
  const canColdResume =
    snapshot.resumableProviderId &&
    (snapshot.lifecycle.kind === "idle" ||
      snapshot.lifecycle.kind === "completed" ||
      snapshot.lifecycle.kind === "interrupted");
  if (canColdResume && snapshot.resumableProviderId) {
    base.resume = availableCapability(
      "The hook supplied an exact resumable provider ID; dispatch still requires explicit confirmation and writer acquisition.",
      snapshot.resumableProviderId,
      source,
    );
    base.followup = availableCapability(
      "Cold follow-up is eligible through the resumable provider ID after explicit confirmation.",
      snapshot.resumableProviderId,
      source,
    );
  } else {
    base.resume = unavailableCapability(
      snapshot.resumableProviderId
        ? "A working or waiting session cannot be cold-resumed."
        : "No resumable provider ID has been observed.",
      source,
    );
    base.followup = unavailableCapability(
      snapshot.resumableProviderId
        ? "Follow-up is unavailable while the session is working or waiting."
        : "Follow-up requires a resumable provider ID.",
      source,
    );
  }
  base.steer = ownedTurnControl
    ? availableCapability(
        "This app owns the exact active turn on the recorded connection generation.",
        ownedTurnControl.controlHandle,
        ownedTurnControl.provenance,
      )
    : unavailableCapability(
        "Steering requires a fresh app-owned control for the exact active turn; hooks alone cannot grant it.",
        source,
      );
  base.answer = unavailableCapability(
    "Answering requires a pending action response handle.",
    source,
  );
  return base;
}

function matchingFreshOwnedTurnControl(
  state: LiveRoomState,
  control: OwnedTurnControl | null,
  lifecycle: SessionLifecycle,
): OwnedTurnControl | null {
  if (!control || lifecycle.kind !== "working" || lifecycle.turnId !== control.turnId) {
    return null;
  }
  return sourceStateForProvenance(state, control.provenance)?.health === "fresh"
    ? control
    : null;
}

function lifecycleFromHook(
  lifecycle: HookLifecycleSnapshot,
  source: ObservationRef,
): SessionLifecycle {
  switch (lifecycle.kind) {
    case "unknown":
      return { ...lifecycle, provenance: source };
    case "working":
      return {
        ...lifecycle,
        label: lifecycle.label ?? null,
        turnId: lifecycle.turnId ?? null,
        provenance: source,
      };
    case "waiting":
    case "failed":
      return { ...lifecycle, turnId: lifecycle.turnId ?? null, provenance: source };
    case "idle":
    case "completed":
    case "interrupted":
      return { kind: lifecycle.kind, turnId: lifecycle.turnId ?? null, provenance: source };
  }
}

function projectHookEvents(
  state: LiveRoomState,
  sessionId: string,
  snapshots: readonly HookEventSnapshot[],
  source: ObservationRef,
): LiveRoomState {
  const session = state.sessionsById[sessionId];
  if (!session || !snapshots.length) return state;
  const eventsById = { ...state.eventsById };
  const eventIds = [...session.eventIds];
  for (const snapshot of snapshots) {
    const id = `${sessionId}:event:${snapshot.id}`;
    const base = {
      id,
      sourceEventId: snapshot.id,
      sessionId,
      turnId: snapshot.turnId ?? null,
      occurredAt: snapshot.occurredAt ?? source.observedAt,
      provenance: source,
    };
    const event: SessionEvent = snapshot.kind === "transcript"
      ? {
          ...base,
          kind: "transcript",
          role: snapshot.role,
          text: snapshot.text,
          streaming: snapshot.streaming ?? false,
        }
      : snapshot.kind === "tool"
        ? {
            ...base,
            kind: "tool",
            toolKind: snapshot.toolKind,
            label: snapshot.label,
            status: snapshot.status,
          }
        : {
            ...base,
            kind: "status",
            status: snapshot.status,
            label: snapshot.label,
          };
    eventsById[id] = event;
    if (!eventIds.includes(id)) eventIds.push(id);
  }
  return {
    ...state,
    eventsById,
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: { ...session, eventIds },
    },
  };
}

function projectHookLifecycleEvent(
  state: LiveRoomState,
  sessionId: string,
  lifecycle: SessionLifecycle,
  source: ObservationRef,
): LiveRoomState {
  const session = state.sessionsById[sessionId];
  if (!session) return state;
  const id = `${sessionId}:event:${source.observationId}:lifecycle`;
  const event: StatusSessionEvent = {
    id,
    sourceEventId: `${source.observationId}:lifecycle`,
    sessionId,
    turnId: "turnId" in lifecycle ? lifecycle.turnId : null,
    occurredAt: source.observedAt,
    provenance: source,
    kind: "status",
    status: lifecycle.kind,
    label: lifecycle.kind === "working"
      ? lifecycle.label ?? lifecycle.activity
      : "reason" in lifecycle
        ? lifecycle.reason
        : lifecycle.kind,
  };
  return {
    ...state,
    eventsById: { ...state.eventsById, [id]: event },
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: {
        ...session,
        eventIds: appendUnique(session.eventIds, id),
      },
    },
  };
}

function projectPendingActions(
  state: LiveRoomState,
  sessionId: string,
  snapshots: readonly HookPendingActionSnapshot[],
  source: ObservationRef,
): LiveRoomState {
  const pendingActionsById = Object.fromEntries(
    Object.entries(state.pendingActionsById).filter(
      ([, action]) => action.sessionId !== sessionId,
    ),
  );
  for (const snapshot of snapshots) {
    pendingActionsById[snapshot.id] = {
      id: snapshot.id,
      sessionId,
      turnId: snapshot.turnId ?? null,
      itemId: snapshot.itemId ?? null,
      kind: snapshot.kind,
      title: snapshot.title,
      detail: snapshot.detail ?? null,
      responseHandle: snapshot.responseHandle ?? null,
      provenance: source,
    };
  }
  return { ...state, pendingActionsById };
}

function projectHookSubagents(
  state: LiveRoomState,
  parentSessionId: string,
  snapshots: readonly HookSubagentSnapshot[],
  source: ObservationRef,
): LiveRoomState {
  let next = state;
  for (const snapshot of snapshots) {
    const parent = next.sessionsById[parentSessionId];
    if (!parent) break;
    const childSessionId = liveRoomSessionId("codex", snapshot.providerSessionId);
    const previousChild = next.sessionsById[childSessionId];
    const lifecycle = lifecycleFromHook(snapshot.lifecycle, source);
    const ownedTurnControl = matchingFreshOwnedTurnControl(
      next,
      previousChild?.ownedTurnControl ?? null,
      lifecycle,
    );
    const child: SessionRecord = {
      id: childSessionId,
      provider: "codex",
      providerSessionId: snapshot.providerSessionId,
      parentSessionId,
      ownedTurnControl,
      projectId: parent.projectId,
      title: snapshot.title,
      titleProvenance: source,
      cwd: parent.cwd,
      updatedAt: source.observedAt,
      lifecycle,
      attention: { kind: "none" },
      capabilities: hookCapabilities(
        previousChild?.capabilities,
        { providerSessionId: snapshot.providerSessionId, lifecycle: snapshot.lifecycle },
        source,
        ownedTurnControl,
      ),
      turnIds: previousChild?.turnIds ?? [],
      eventIds: previousChild?.eventIds ?? [],
      subagentIds: previousChild?.subagentIds ?? [],
      pendingActionIds: previousChild?.pendingActionIds ?? [],
      provenance: appendUniqueProvenance(previousChild?.provenance ?? [], source),
    };
    const eventId = `${parentSessionId}:event:${source.observationId}:subagent:${snapshot.providerSessionId}`;
    const subagentEvent: SubagentSessionEvent = {
      id: eventId,
      sourceEventId: `${source.observationId}:subagent:${snapshot.providerSessionId}`,
      sessionId: parentSessionId,
      turnId: null,
      occurredAt: source.observedAt,
      provenance: source,
      kind: "subagent",
      childSessionId,
      status: snapshot.lifecycle.kind,
    };
    next = {
      ...next,
      sessionsById: {
        ...next.sessionsById,
        [childSessionId]: child,
        [parentSessionId]: {
          ...parent,
          subagentIds: appendUnique(parent.subagentIds, childSessionId),
          eventIds: appendUnique(parent.eventIds, eventId),
        },
      },
      eventsById: { ...next.eventsById, [eventId]: subagentEvent },
    };
  }
  return next;
}

function registerFreshSource(
  state: LiveRoomState,
  source: ObservationRef,
  observationKey: string,
): LiveRoomState {
  return {
    ...state,
    now: Math.max(state.now, source.observedAt),
    sourcesById: {
      ...state.sourcesById,
      [source.sourceId]: {
        source,
        health: "fresh",
        reason: "Source observation is current.",
      },
    },
    appliedObservations: {
      ...state.appliedObservations,
      [observationKey]: true,
    },
  };
}

function upsertThread(
  state: LiveRoomState,
  thread: CodexThread,
  source: ObservationRef,
  originsByCwd: ReadonlyMap<string, ReadonlySet<string>>,
  includeReadTruth: boolean,
): LiveRoomState {
  const sessionId = liveRoomSessionId("codex", thread.id);
  const project = projectForThread(thread, originsByCwd, source);
  const previous = state.sessionsById[sessionId];
  const provenance = appendUniqueProvenance(previous?.provenance ?? [], source);
  const incomingTitle = thread.name?.trim() || thread.preview?.trim();
  const keepPreviousTitle = previous && !shouldReplaceFact(previous.titleProvenance, source);
  const title = keepPreviousTitle
    ? previous.title
    : incomingTitle || previous?.title || "Untitled session";
  const titleProvenance = keepPreviousTitle
    ? previous.titleProvenance
    : source;
  const lifecycle = lifecycleFromThread(thread, source, includeReadTruth, previous?.lifecycle);
  const attention = attentionFromThread(thread, source, previous?.attention);
  const threadCapabilities = baseThreadCapabilities(thread.id, source);
  const capabilities = previous
    ? {
        ...previous.capabilities,
        observe: threadCapabilities.observe,
        open: threadCapabilities.open,
      }
    : threadCapabilities;
  const session: SessionRecord = {
    id: sessionId,
    provider: "codex",
    providerSessionId: thread.id,
    parentSessionId: previous?.parentSessionId ?? null,
    ownedTurnControl: previous?.ownedTurnControl ?? null,
    projectId: project.id,
    title,
    titleProvenance,
    cwd: normalizeCwd(thread.cwd),
    updatedAt: secondsToMilliseconds(thread.updatedAt) ?? source.observedAt,
    lifecycle,
    attention,
    capabilities,
    turnIds: previous?.turnIds ?? [],
    eventIds: previous?.eventIds ?? [],
    subagentIds: previous?.subagentIds ?? [],
    pendingActionIds: previous?.pendingActionIds ?? [],
    provenance,
  };

  const projectsById = removeSessionFromPreviousProject(
    state.projectsById,
    previous,
    project.id,
  );
  const previousProject = projectsById[project.id];
  const nextProject: ProjectRecord = {
    ...project,
    path: previousProject?.path === project.path ? project.path : previousProject?.path ?? project.path,
    sessionIds: appendUnique(previousProject?.sessionIds ?? [], sessionId),
    provenance: appendUniqueProvenance(previousProject?.provenance ?? [], source),
  };

  return {
    ...state,
    projectsById: { ...projectsById, [project.id]: nextProject },
    sessionsById: { ...state.sessionsById, [sessionId]: session },
  };
}

function lifecycleFromThread(
  thread: CodexThread,
  source: ObservationRef,
  includeReadTruth: boolean,
  previous: SessionLifecycle | undefined,
): SessionLifecycle {
  if (previous && !shouldReplaceFact(previous.provenance, source)) return previous;
  if (source.kind === "codex-thread-list" || thread.status.type === "notLoaded") {
    return {
      kind: "unknown",
      reason: "Persisted thread state does not prove a live lifecycle.",
      provenance: source,
    };
  }
  if (thread.status.type === "systemError") {
    return { kind: "failed", reason: "Codex reported a system error.", turnId: null, provenance: source };
  }
  if (thread.status.type === "idle") {
    return { kind: "idle", turnId: null, provenance: source };
  }
  const waiting = thread.status.activeFlags.some(
    (flag) => flag === "waitingOnApproval" || flag === "waitingOnUserInput",
  );
  if (waiting) {
    return {
      kind: "waiting",
      reason: thread.status.activeFlags.includes("waitingOnApproval")
        ? "Codex reported that approval is required."
        : "Codex reported that user input is required.",
      turnId: includeReadTruth ? latestTurn(thread.turns)?.id ?? null : null,
      provenance: source,
    };
  }
  return {
    kind: "working",
    activity: "other",
    label: null,
    turnId: includeReadTruth ? latestTurn(thread.turns)?.id ?? null : null,
    provenance: source,
  };
}

function attentionFromThread(
  thread: CodexThread,
  source: ObservationRef,
  previous: SessionAttention | undefined,
): SessionAttention {
  if (source.kind === "codex-thread-list" || thread.status.type !== "active") {
    return previous ?? { kind: "none" };
  }
  if (thread.status.activeFlags.includes("waitingOnApproval")) {
    return {
      kind: "signal",
      reason: "Approval is required, but no response handle is available.",
      provenance: source,
    };
  }
  if (thread.status.activeFlags.includes("waitingOnUserInput")) {
    return {
      kind: "signal",
      reason: "User input is required, but no response handle is available.",
      provenance: source,
    };
  }
  return previous ?? { kind: "none" };
}

function baseThreadCapabilities(
  providerSessionId: string,
  source: ObservationRef,
): SessionCapabilities {
  return {
    observe: availableCapability("Thread identity is available from Codex.", null, source),
    open: availableCapability(
      "The exact Codex thread ID can be opened in Codex.",
      providerSessionId,
      source,
    ),
    resume: unavailableCapability(
      "No resumable provider ID has been observed.",
      source,
    ),
    followup: unavailableCapability(
      "Follow-up requires a resumable provider ID.",
      source,
    ),
    steer: unavailableCapability(
      "Steering requires an exact active turn handle.",
      source,
    ),
    answer: unavailableCapability(
      "Answering requires a pending action response handle.",
      source,
    ),
  };
}

function projectThreadEvents(
  state: LiveRoomState,
  thread: CodexThread,
  source: ObservationRef,
): LiveRoomState {
  const sessionId = liveRoomSessionId("codex", thread.id);
  const session = state.sessionsById[sessionId];
  if (!session) return state;
  const turnsById = { ...state.turnsById };
  const eventsById = { ...state.eventsById };
  const turnIds = [...session.turnIds];
  const sessionEventIds = [...session.eventIds];

  for (const turn of thread.turns ?? []) {
    const turnId = `${sessionId}:turn:${turn.id}`;
    const eventIds: string[] = [];
    for (const item of turn.items ?? []) {
      const event = eventFromThreadItem(item, sessionId, turnId, turn, source);
      if (!event) continue;
      eventsById[event.id] = event;
      eventIds.push(event.id);
      if (!sessionEventIds.includes(event.id)) sessionEventIds.push(event.id);
    }
    turnsById[turnId] = {
      id: turnId,
      sessionId,
      status: turn.status,
      startedAt: secondsToMilliseconds(turn.startedAt) ?? null,
      completedAt: secondsToMilliseconds(turn.completedAt) ?? null,
      eventIds,
      provenance: source,
    };
    if (!turnIds.includes(turnId)) turnIds.push(turnId);
  }

  return {
    ...state,
    turnsById,
    eventsById,
    sessionsById: {
      ...state.sessionsById,
      [sessionId]: { ...session, turnIds, eventIds: sessionEventIds },
    },
  };
}

function eventFromThreadItem(
  item: NonNullable<CodexTurn["items"]>[number],
  sessionId: string,
  turnId: string,
  turn: CodexTurn,
  source: ObservationRef,
): SessionEvent | null {
  const rawId = typeof item.id === "string" ? item.id : null;
  if (!rawId) return null;
  const id = `${sessionId}:event:${rawId}`;
  const occurredAt = secondsToMilliseconds(turn.completedAt ?? turn.startedAt) ?? null;
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const text = item.content
      .flatMap((part) => part.type === "text" && typeof part.text === "string" ? [part.text] : [])
      .join("\n")
      .trim();
    if (!text) return null;
    return {
      id,
      sourceEventId: rawId,
      sessionId,
      turnId,
      kind: "transcript",
      role: "user",
      text,
      streaming: false,
      occurredAt: secondsToMilliseconds(turn.startedAt) ?? occurredAt,
      provenance: source,
    };
  }
  if (item.type === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
    return {
      id,
      sourceEventId: rawId,
      sessionId,
      turnId,
      kind: "transcript",
      role: "assistant",
      text: item.text.trim(),
      streaming: turn.status === "inProgress",
      occurredAt,
      provenance: source,
    };
  }
  return {
    id,
    sourceEventId: rawId,
    sessionId,
    turnId,
    kind: "tool",
    toolKind: item.type,
    label: itemLabel(item),
    status: toolStatus(item),
    occurredAt,
    provenance: source,
  };
}

function itemLabel(item: NonNullable<CodexTurn["items"]>[number]): string {
  const record = item as Record<string, unknown>;
  for (const key of ["name", "title", "command", "path", "server", "tool"] as const) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return item.type;
}

function toolStatus(
  item: NonNullable<CodexTurn["items"]>[number],
): ToolSessionEvent["status"] {
  const status = (item as Record<string, unknown>).status;
  return status === "started" || status === "completed" || status === "failed"
    ? status
    : "unknown";
}

function applySourceStatus(
  state: LiveRoomState,
  action: Extract<LiveRoomAction, { type: "source/status" }>,
  observationKey: string,
): LiveRoomState {
  return {
    ...state,
    now: Math.max(state.now, action.source.observedAt),
    sourcesById: {
      ...state.sourcesById,
      [action.source.sourceId]: {
        source: action.source,
        health: action.health,
        reason: action.reason,
      },
    },
    appliedObservations: {
      ...state.appliedObservations,
      [observationKey]: true,
    },
  };
}

function tickSources(state: LiveRoomState, now: number): LiveRoomState {
  let changed = state.now !== now;
  const sourcesById: Record<string, SourceState> = {};
  for (const [sourceId, current] of Object.entries(state.sourcesById)) {
    const shouldBeStale =
      current.health === "fresh" &&
      now - current.source.observedAt > current.source.staleAfterMs;
    sourcesById[sourceId] = shouldBeStale
      ? {
          ...current,
          health: "stale",
          reason: "The source has not produced a fresh observation within its freshness window.",
        }
      : current;
    changed ||= shouldBeStale;
  }
  return changed ? { ...state, now, sourcesById } : state;
}

function sessionFreshness(
  state: LiveRoomState,
  session: SessionRecord,
): SessionFreshness {
  const sourceStates = session.provenance
    .map((source) => sourceStateForProvenance(state, source))
    .filter((source): source is SourceState => Boolean(source));
  const sourceIds = [...new Set(sourceStates.map((source) => source.source.sourceId))].sort();
  const latestObservedAt = sourceStates.reduce<number | null>(
    (latest, source) => latest === null || source.source.observedAt > latest
      ? source.source.observedAt
      : latest,
    null,
  );
  const lifecycleSource = sourceStateForProvenance(
    state,
    session.lifecycle.provenance,
  );
  const relevantSources = lifecycleSource ? [lifecycleSource] : sourceStates;
  if (relevantSources.some((source) => source.health === "fresh")) {
    return {
      kind: "fresh",
      observedAt: lifecycleSource?.source.observedAt ?? latestObservedAt,
      sourceIds,
      reason: "The source of the reported lifecycle is current.",
    };
  }
  const error = relevantSources.find((source) => source.health === "error");
  if (error) {
    return { kind: "error", observedAt: latestObservedAt, sourceIds, reason: error.reason };
  }
  const unavailable = relevantSources.find((source) => source.health === "unavailable");
  if (unavailable) {
    return { kind: "unavailable", observedAt: latestObservedAt, sourceIds, reason: unavailable.reason };
  }
  const stale = relevantSources.find((source) => source.health === "stale");
  if (stale) {
    return {
      kind: "stale",
      observedAt: lifecycleSource?.source.observedAt ?? latestObservedAt,
      sourceIds,
      reason: stale.reason,
    };
  }
  return {
    kind: "persisted",
    observedAt: latestObservedAt,
    sourceIds,
    reason: "Only persisted session identity is available.",
  };
}

function effectiveCapabilities(
  state: LiveRoomState,
  session: SessionRecord,
): SessionCapabilities {
  const capabilities = { ...session.capabilities };
  for (const name of Object.keys(capabilities) as CapabilityName[]) {
    const capability = capabilities[name];
    if (!capability.available) continue;
    if (name === "steer") {
      const control = session.ownedTurnControl;
      const lifecycleTurnId = "turnId" in session.lifecycle
        ? session.lifecycle.turnId
        : null;
      if (
        !control ||
        session.lifecycle.kind !== "working" ||
        lifecycleTurnId !== control.turnId ||
        capability.handle !== control.controlHandle
      ) {
        capabilities.steer = unavailableCapability(
          "Steering requires a current control for the exact active turn.",
          capability.provenance,
        );
        continue;
      }
    }
    const source = sourceStateForProvenance(state, capability.provenance);
    if (source?.health === "fresh") continue;
    capabilities[name] = unavailableCapability(
      `The ${name} source is ${source?.health ?? "unavailable"}: ${source?.reason ?? "No source state is available."}`,
      capability.provenance,
    );
  }
  return capabilities;
}

function sourceStateForProvenance(
  state: LiveRoomState,
  provenance: ObservationRef,
): SourceState | null {
  const current = state.sourcesById[provenance.sourceId];
  if (!current) return null;
  if (
    !isCompleteSnapshotSource(provenance.kind) ||
    sameObservationIdentity(current.source, provenance)
  ) {
    return current;
  }
  return {
    source: provenance,
    health: current.health === "fresh" ? "stale" : current.health,
    reason: current.health === "fresh"
      ? "A newer complete snapshot did not refresh this entity's claim."
      : current.reason,
  };
}

function isCompleteSnapshotSource(kind: ObservationSourceKind): boolean {
  return kind === "codex-hook" || kind === "codex-thread-list";
}

function sameObservationIdentity(
  left: ObservationRef,
  right: ObservationRef,
): boolean {
  return left.kind === right.kind &&
    left.sourceId === right.sourceId &&
    left.observationId === right.observationId &&
    left.observedAt === right.observedAt;
}

function selectSessionEvents(state: LiveRoomState, sessionId: string): SessionEvent[] {
  const session = state.sessionsById[sessionId];
  if (!session) return [];
  return session.eventIds
    .flatMap((eventId) => state.eventsById[eventId] ? [state.eventsById[eventId]] : [])
    .sort(compareObservedEntities);
}

function compareObservedEntities(
  left: Pick<SessionEvent | PendingAction, "id" | "provenance"> & { occurredAt?: number | null },
  right: Pick<SessionEvent | PendingAction, "id" | "provenance"> & { occurredAt?: number | null },
): number {
  const leftTime = left.occurredAt ?? left.provenance.observedAt;
  const rightTime = right.occurredAt ?? right.provenance.observedAt;
  return leftTime - rightTime || left.id.localeCompare(right.id);
}

function sortSessionIds(state: LiveRoomState, ids: readonly string[]): string[] {
  return [...ids].sort((leftId, rightId) => {
    const left = state.sessionsById[leftId];
    const right = state.sessionsById[rightId];
    if (!left || !right) return leftId.localeCompare(rightId);
    return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
  });
}

function availableCapability(
  reason: string,
  handle: string | null,
  provenance: ObservationRef,
): SessionCapability {
  return { available: true, reason, handle, provenance };
}

function unavailableCapability(
  reason: string,
  provenance: ObservationRef | null,
): SessionCapability {
  return { available: false, reason, handle: null, provenance };
}

export function liveRoomSessionId(provider: "codex", providerSessionId: string): string {
  return `${provider}:${providerSessionId}`;
}

function collectOriginsByCwd(
  threads: readonly CodexThread[],
): Map<string, Set<string>> {
  const origins = new Map<string, Set<string>>();
  for (const thread of threads) {
    const cwd = normalizeCwd(thread.cwd);
    const origin = normalizeGitOrigin(thread.gitInfo?.originUrl);
    if (!cwd || !origin) continue;
    const values = origins.get(cwd) ?? new Set<string>();
    values.add(origin);
    origins.set(cwd, values);
  }
  return origins;
}

function projectForThread(
  thread: CodexThread,
  originsByCwd: ReadonlyMap<string, ReadonlySet<string>>,
  source: ObservationRef,
): Omit<ProjectRecord, "sessionIds" | "provenance"> {
  const cwd = normalizeCwd(thread.cwd);
  const explicitOrigin = normalizeGitOrigin(thread.gitInfo?.originUrl);
  const knownOrigins = cwd ? originsByCwd.get(cwd) : undefined;
  const inferredOrigin = !explicitOrigin && knownOrigins?.size === 1
    ? knownOrigins.values().next().value ?? null
    : null;
  const origin = explicitOrigin ?? inferredOrigin;
  if (origin) {
    return {
      id: `project:git:${origin}`,
      name: repositoryName(origin) ?? (cwd ? basename(cwd) : "Repository"),
      path: cwd,
    };
  }
  if (cwd && (!knownOrigins || knownOrigins.size === 0)) {
    return { id: `project:cwd:${cwd}`, name: basename(cwd), path: cwd };
  }
  void source;
  return { id: "project:ungrouped", name: "Ungrouped", path: null };
}

function addSessionToProject(
  projects: Readonly<Record<string, ProjectRecord>>,
  project: Omit<ProjectRecord, "sessionIds" | "provenance">,
  sessionId: string,
  source: ObservationRef,
): Readonly<Record<string, ProjectRecord>> {
  const previous = projects[project.id];
  return {
    ...projects,
    [project.id]: {
      ...project,
      path: previous?.path ?? project.path,
      sessionIds: appendUnique(previous?.sessionIds ?? [], sessionId),
      provenance: appendUniqueProvenance(previous?.provenance ?? [], source),
    },
  };
}

function removeSessionFromPreviousProject(
  projects: Readonly<Record<string, ProjectRecord>>,
  previous: SessionRecord | undefined,
  nextProjectId: string,
): Readonly<Record<string, ProjectRecord>> {
  if (!previous || previous.projectId === nextProjectId) return projects;
  const previousProject = projects[previous.projectId];
  if (!previousProject) return projects;
  return {
    ...projects,
    [previous.projectId]: {
      ...previousProject,
      sessionIds: previousProject.sessionIds.filter((id) => id !== previous.id),
    },
  };
}

function appendUnique(values: readonly string[], value: string): string[] {
  return values.includes(value) ? [...values] : [...values, value];
}

function appendUniqueProvenance(
  values: readonly ObservationRef[],
  value: ObservationRef,
): ObservationRef[] {
  return values.some(
    (current) =>
      current.sourceId === value.sourceId &&
      current.observationId === value.observationId,
  )
    ? [...values]
    : [...values, value];
}

function latestTurn(turns: readonly CodexTurn[] | undefined): CodexTurn | undefined {
  return turns?.reduce<CodexTurn | undefined>((latest, turn) => {
    if (!latest) return turn;
    return (turn.completedAt ?? turn.startedAt ?? 0) >=
      (latest.completedAt ?? latest.startedAt ?? 0)
      ? turn
      : latest;
  }, undefined);
}

function normalizeGitOrigin(originUrl: string | null | undefined): string | null {
  const value = originUrl?.trim();
  if (!value) return null;
  const scpLike = value.match(/^(?:[^@/]+@)?([^/:]+):(.+)$/);
  if (scpLike && !value.includes("://")) {
    return normalizeRemoteParts(scpLike[1], scpLike[2]);
  }
  try {
    const url = new URL(value);
    if (url.protocol === "file:") return `file:${trimGitSuffix(url.pathname)}`;
    return normalizeRemoteParts(url.host, url.pathname);
  } catch {
    return value.startsWith("/") ? `file:${trimGitSuffix(value)}` : null;
  }
}

function normalizeRemoteParts(host: string, path: string): string {
  return `${host.toLowerCase()}/${trimGitSuffix(path).replace(/^\/+/, "")}`;
}

function trimGitSuffix(value: string): string {
  return value.replace(/\/+$/, "").replace(/\.git$/i, "");
}

function normalizeCwd(cwd: string | null | undefined): string | null {
  const value = cwd?.trim();
  if (!value || !value.startsWith("/")) return null;
  return value.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
}

function repositoryName(origin: string): string | null {
  return origin.split("/").filter(Boolean).at(-1) ?? null;
}

function basename(path: string): string {
  return path === "/" ? "Root" : path.split("/").filter(Boolean).at(-1) ?? path;
}

function secondsToMilliseconds(value: number | null | undefined): number | undefined {
  return value == null ? undefined : value * 1_000;
}

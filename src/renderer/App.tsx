import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  CommandPalette,
  FocusedSessionSurface,
  ProjectBayRail,
  RecentVoiceEvidenceLayer,
  SettingsDoctorPanel,
  type CommandItem,
  type SessionAction,
} from "./components";
import { formatRelativeTime } from "./components/format";
import {
  createLiveRoomState,
  liveRoomReducer,
  liveRoomSessionId,
  selectAttentionSessions,
  selectLiveRoomProjects,
  selectSession,
  selectSessionTimeline,
  selectSessionTranscript,
  type LiveRoomProjectView,
  type LiveRoomSessionView,
  type ObservationRef,
} from "./state";
import {
  WorldCanvas,
  arrangeWorldPanelAnchor,
  compileWorldLayout,
  resolveDayCycle,
  type WorldFocus,
  type WorldInstrumentProjection,
  type WorldPanelAnchor,
  type WorldPanelProjection,
} from "./world";
import {
  DEFAULT_APP_PREFERENCES,
  DEFAULT_SPATIAL_PANEL_PLACEMENT,
  clampSpatialPanelPlacement,
  type AppPreferences,
  type CodexDoctorReport,
  type CodexThread,
  type ControlRoomBridge,
  type ControlRoomSnapshot,
  type HookRelaySnapshot,
  type HookSessionView,
  type OwnedPendingRequestView,
  type OwnedRequestAllowedDecision,
  type OwnedRequestAnswer,
  type SessionCapabilityMatrix,
  type SpatialPanelFocus,
  type SpatialPanelPlacement,
  type VoiceEvidenceSnapshot,
} from "../shared";
import {
  accessibilityOverride,
  boundProjectBays,
  buildWorldModel,
  cycleTheme,
  doctorChecks,
  doctorStatement,
  eventsToTimeline,
  findHookForSession,
  findThreadAndProject,
  hookPermissionActions,
  hookSessionsByProvider,
  latestVoiceExchange,
  lifecycleDetail,
  mapHookSessions,
  newestHookSessions,
  newestOwnedRequestList,
  newestOwnedTurn,
  ownedRequestActions,
  ownedRequestsForSession,
  projectToBay,
  qualityForPreference,
  requestEvidence,
  sessionReason,
  sessionStateLabel,
  sessionStateRank,
  sourceIndicator,
  steeringForSession,
  transcriptToEntries,
  voiceMessage,
} from "./viewProjection";

const fixtureBridge = import.meta.env.VITE_CONTROL_ROOM_FIXTURE === "1"
  ? (await import("./fixtures")).fixtureBridge
  : null;

const POLL_INTERVAL_MS = 30_000;
const TIMEZONES = [
  "Asia/Dubai",
  "UTC",
  "Europe/Berlin",
  "America/New_York",
  "Asia/Tokyo",
] as const;

const EMPTY_VOICE: VoiceEvidenceSnapshot = {
  availability: "unavailable",
  reason: "Waiting for recent rollout evidence.",
  source: null,
  messages: [],
};

const UNAVAILABLE_SNAPSHOT: ControlRoomSnapshot = {
  threadList: { data: [], nextCursor: null },
  observedAt: 0,
  adapterState: "error",
  error: "The secure Control Room bridge is unavailable.",
  runtime: null,
  scope: { loadedThreads: 0, truncated: false, ceiling: 0, sourceKinds: [] },
  capabilities: {
    readThreads: true,
    sendToDesktopOwnedThread: false,
    sendReason: "The secure Control Room bridge is unavailable.",
  },
};

const unavailableBridge: ControlRoomBridge = {
  async refresh() { return UNAVAILABLE_SNAPSHOT; },
  async readThread() { return { ok: false, error: UNAVAILABLE_SNAPSHOT.error ?? "Unavailable" }; },
  async getVoiceSnapshot() { return EMPTY_VOICE; },
  onVoiceSnapshot() { return () => undefined; },
  async getPreferences() { return structuredClone(DEFAULT_APP_PREFERENCES); },
  async updatePreferences() { return structuredClone(DEFAULT_APP_PREFERENCES); },
  async openThreadInCodex() { return { ok: false, error: UNAVAILABLE_SNAPSHOT.error ?? "Unavailable" }; },
};

function bridgeForEnvironment(): ControlRoomBridge {
  if (fixtureBridge) return fixtureBridge;
  return window.controlRoom ?? unavailableBridge;
}

export function App() {
  const bridge = useMemo(bridgeForEnvironment, []);
  const [room, dispatch] = useReducer(liveRoomReducer, undefined, () => createLiveRoomState());
  const [snapshot, setSnapshot] = useState<ControlRoomSnapshot | null>(null);
  const [hookSnapshot, setHookSnapshot] = useState<HookRelaySnapshot | null>(null);
  const [voice, setVoice] = useState<VoiceEvidenceSnapshot>(EMPTY_VOICE);
  const [preferences, setPreferences] = useState<AppPreferences>(
    structuredClone(DEFAULT_APP_PREFERENCES),
  );
  const [focus, setFocus] = useState<WorldFocus>("overview");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [readState, setReadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [readError, setReadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [activeCommandId, setActiveCommandId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [doctor, setDoctor] = useState<CodexDoctorReport | null>(null);
  const [doctorRunning, setDoctorRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [composerValue, setComposerValue] = useState("");
  const [composerSending, setComposerSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [takeoverConfirmed, setTakeoverConfirmed] = useState(false);
  const [arrangeMode, setArrangeMode] = useState(false);
  const [panelPlacements, setPanelPlacements] = useState<
    AppPreferences["layout"]["panelPlacements"]
  >(() => structuredClone(DEFAULT_APP_PREFERENCES.layout.panelPlacements));
  const arrangementAvailable = useSpatialArrangementAvailability();
  const [instrumentProjections, setInstrumentProjections] = useState<
    readonly WorldInstrumentProjection[]
  >([]);
  const [hoveredInstrumentId, setHoveredInstrumentId] = useState<string | null>(null);
  const [revealedInstrumentId, setRevealedInstrumentId] = useState<string | null>(null);
  const latestThreadsRef = useRef<readonly CodexThread[]>([]);
  const latestCapabilitiesRef = useRef<Readonly<Record<string, SessionCapabilityMatrix>>>({});
  const latestPanelProjectionsRef = useRef<readonly WorldPanelProjection[]>([]);
  const instrumentRevealTimerRef = useRef<number | null>(null);
  const initialPreferenceApplied = useRef(false);

  useEffect(() => {
    setPanelPlacements(structuredClone(preferences.layout.panelPlacements));
  }, [preferences.layout.panelPlacements]);

  useEffect(() => {
    if (!arrangementAvailable) setArrangeMode(false);
  }, [arrangementAvailable]);

  useEffect(() => () => {
    if (instrumentRevealTimerRef.current !== null) {
      window.clearTimeout(instrumentRevealTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (focus === "overview") return;
    setHoveredInstrumentId(null);
    setRevealedInstrumentId(null);
    if (instrumentRevealTimerRef.current !== null) {
      window.clearTimeout(instrumentRevealTimerRef.current);
      instrumentRevealTimerRef.current = null;
    }
  }, [focus]);

  const applyHookEvidence = useCallback((
    sessions: readonly HookSessionView[],
    observedAt: number,
    threads: readonly CodexThread[],
    capabilities: Readonly<Record<string, SessionCapabilityMatrix>>,
  ) => {
    const source: ObservationRef & { kind: "codex-hook" } = {
      kind: "codex-hook",
      sourceId: "codex-hook-relay",
      observationId: `hooks:${observedAt}`,
      observedAt,
      staleAfterMs: 45_000,
    };
    dispatch({
      type: "codex/hook-snapshot",
      source,
      sessions: mapHookSessions(sessions, threads, capabilities),
    });
  }, []);

  const applySnapshot = useCallback((next: ControlRoomSnapshot) => {
    latestThreadsRef.current = next.threadList.data;
    latestCapabilitiesRef.current = next.sessionCapabilities ?? {};
    setSnapshot(next);
    const source: ObservationRef & { kind: "codex-thread-list" } = {
      kind: "codex-thread-list",
      sourceId: "codex-thread-list",
      observationId: `list:${next.observedAt}`,
      observedAt: next.observedAt,
      staleAfterMs: 90_000,
    };
    dispatch({ type: "codex/thread-list", source, data: next.threadList });
    applyHookEvidence(
      next.hookSessions ?? [],
      next.observedAt,
      next.threadList.data,
      next.sessionCapabilities ?? {},
    );
  }, [applyHookEvidence]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await bridge.refresh();
      applySnapshot(next);
      if (next.error) setNotice(next.error);
    } catch (error) {
      setNotice(errorMessage(error, "Codex state could not be refreshed."));
    } finally {
      setRefreshing(false);
    }
  }, [applySnapshot, bridge]);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      bridge.getPreferences(),
      bridge.getVoiceSnapshot(),
      bridge.refresh(),
      bridge.getHookSnapshot?.() ?? Promise.resolve(null),
    ]).then(([nextPreferences, nextVoice, nextSnapshot, nextHooks]) => {
      if (!alive) return;
      setPreferences(nextPreferences);
      setVoice(nextVoice);
      applySnapshot(nextSnapshot);
      if (nextHooks) {
        setHookSnapshot(nextHooks);
        applyHookEvidence(
          nextHooks.sessions,
          nextHooks.observedAt,
          nextSnapshot.threadList.data,
          nextSnapshot.sessionCapabilities ?? {},
        );
      }
    }).catch((error: unknown) => {
      if (alive) setNotice(errorMessage(error, "Control Room could not start."));
    });

    const stopVoice = bridge.onVoiceSnapshot((next) => {
      if (alive) setVoice(next);
    });
    const stopHooks = bridge.onHookSnapshot?.((next) => {
      if (!alive) return;
      setHookSnapshot(next);
      applyHookEvidence(
        next.sessions,
        next.observedAt,
        latestThreadsRef.current,
        latestCapabilitiesRef.current,
      );
    }) ?? (() => undefined);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_INTERVAL_MS);
    const clock = window.setInterval(() => {
      dispatch({ type: "clock/tick", now: Date.now() });
    }, 10_000);
    return () => {
      alive = false;
      stopVoice();
      stopHooks();
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  // The snapshot callback intentionally reads capability truth from each hook payload path.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyHookEvidence, applySnapshot, bridge, refresh]);

  const allProjects = useMemo(() => selectLiveRoomProjects(room), [room]);
  const sessionViewsById = useMemo(
    () => Object.fromEntries(
      allProjects.flatMap((project) => project.sessions.map((session) => [session.id, session])),
    ) as Readonly<Record<string, LiveRoomSessionView>>,
    [allProjects],
  );
  const attentionSessions = useMemo(() => selectAttentionSessions(room), [room]);
  const visibleProjects = useMemo(
    () => boundProjectBays(allProjects, selectedProjectId, selectedSessionId),
    [allProjects, selectedProjectId, selectedSessionId],
  );
  const visibleSessionCount = useMemo(
    () => visibleProjects.reduce((count, project) => count + project.sessions.length, 0),
    [visibleProjects],
  );
  const availableSessionCount = useMemo(
    () => allProjects.reduce((count, project) => count + project.sessions.length, 0),
    [allProjects],
  );
  const workingSetPartial = visibleProjects.length < allProjects.length || visibleSessionCount < availableSessionCount;
  const selectedSession = selectedSessionId ? selectSession(room, selectedSessionId) : null;
  const selectedProject = selectedSession
    ? allProjects.find((project) => project.id === selectedSession.projectId) ?? null
    : selectedProjectId
      ? allProjects.find((project) => project.id === selectedProjectId) ?? null
      : null;

  useEffect(() => {
    if (!allProjects.length) {
      setSelectedProjectId(null);
      setSelectedSessionId(null);
      return;
    }
    if (selectedSessionId && room.sessionsById[selectedSessionId]) return;
    const preferredProviderId = !initialPreferenceApplied.current
      ? preferences.layout.selectedThreadId
      : null;
    initialPreferenceApplied.current = true;
    const preferred = preferredProviderId
      ? room.sessionsById[liveRoomSessionId("codex", preferredProviderId)]
      : null;
    const next = preferred ?? attentionSessions[0] ?? allProjects[0]?.sessions[0] ?? null;
    setSelectedProjectId(next?.projectId ?? allProjects[0].id);
    setSelectedSessionId(next?.id ?? null);
  }, [allProjects, attentionSessions, preferences.layout.selectedThreadId, room.sessionsById, selectedSessionId]);

  useEffect(() => {
    setComposerValue("");
    setComposerError(null);
    setTakeoverConfirmed(false);
    if (!selectedSession) {
      setReadState("idle");
      setReadError(null);
      return;
    }
    if (selectedSession.parentSessionId) {
      setReadState("ready");
      setReadError(null);
      return;
    }
    let alive = true;
    setReadState("loading");
    setReadError(null);
    void bridge.readThread(selectedSession.providerSessionId).then((result) => {
      if (!alive) return;
      if (!result.ok) {
        setReadState("error");
        setReadError(result.error);
        return;
      }
      const observedAt = Date.now();
      dispatch({
        type: "codex/thread-read",
        source: {
          kind: "codex-thread-read",
          sourceId: `codex-thread-read:${selectedSession.providerSessionId}`,
          observationId: `read:${selectedSession.providerSessionId}:${observedAt}`,
          observedAt,
          staleAfterMs: 90_000,
        },
        data: result.data,
      });
      setReadState("ready");
      void bridge.updatePreferences({ selectedThreadId: selectedSession.providerSessionId })
        .then(setPreferences)
        .catch(() => undefined);
    }).catch((error: unknown) => {
      if (!alive) return;
      setReadState("error");
      setReadError(errorMessage(error, "The transcript could not be read."));
    });
    return () => { alive = false; };
  }, [bridge, selectedSession?.id]);

  const revealInstrumentIdentity = useCallback((sessionId: string) => {
    setRevealedInstrumentId(sessionId);
    if (instrumentRevealTimerRef.current !== null) {
      window.clearTimeout(instrumentRevealTimerRef.current);
    }
    instrumentRevealTimerRef.current = window.setTimeout(() => {
      setRevealedInstrumentId((current) => current === sessionId ? null : current);
      instrumentRevealTimerRef.current = null;
    }, 4_500);
  }, []);

  const selectSessionById = useCallback((sessionId: string, nextFocus: WorldFocus = "project") => {
    const session = room.sessionsById[sessionId];
    if (!session) return;
    setSelectedProjectId(session.projectId);
    setSelectedSessionId(session.id);
    if (nextFocus === "overview") revealInstrumentIdentity(session.id);
    setFocus(nextFocus);
  }, [revealInstrumentIdentity, room.sessionsById]);

  const selectProviderThread = useCallback((threadId: string) => {
    selectSessionById(liveRoomSessionId("codex", threadId));
  }, [selectSessionById]);

  const openInCodex = useCallback(async (threadId = selectedSession?.providerSessionId) => {
    if (!threadId) return;
    const result = await bridge.openThreadInCodex(threadId);
    if (!result.ok) setNotice(result.error ?? "Codex could not open this task.");
  }, [bridge, selectedSession?.providerSessionId]);

  const updatePreferences = useCallback(async (
    patch: Parameters<ControlRoomBridge["updatePreferences"]>[0],
  ) => {
    try {
      setPreferences(await bridge.updatePreferences(patch));
    } catch (error) {
      setNotice(errorMessage(error, "The preference could not be saved."));
    }
  }, [bridge]);

  const runDoctor = useCallback(async () => {
    if (!bridge.runDoctor) {
      setNotice("Settings Doctor is unavailable in this build.");
      return;
    }
    setDoctorRunning(true);
    try {
      setDoctor(await bridge.runDoctor());
    } catch (error) {
      setNotice(errorMessage(error, "Settings Doctor could not run."));
    } finally {
      setDoctorRunning(false);
    }
  }, [bridge]);

  const openSettings = useCallback(() => {
    setSettingsOpen(true);
    void runDoctor();
  }, [runDoctor]);

  const repairHooks = useCallback(async () => {
    if (!bridge.repairCodexHooks) return;
    setDoctorRunning(true);
    try {
      const result = await bridge.repairCodexHooks(doctor?.localConfig.revision ?? null);
      if (!result.ok) {
        setNotice(result.error);
      } else if (result.doctor) {
        setDoctor(result.doctor);
      } else {
        await runDoctor();
      }
    } catch (error) {
      setNotice(errorMessage(error, "Codex hooks could not be installed or repaired."));
    } finally {
      setDoctorRunning(false);
    }
  }, [bridge, doctor?.localConfig.revision, runDoctor]);

  const uninstallHooks = useCallback(async () => {
    if (!bridge.uninstallCodexHooks || !doctor?.localConfig.revision) return;
    setDoctorRunning(true);
    try {
      const result = await bridge.uninstallCodexHooks(doctor.localConfig.revision);
      if (!result.ok) {
        setNotice(result.error);
      } else if (result.doctor) {
        setDoctor(result.doctor);
      } else {
        await runDoctor();
      }
    } catch (error) {
      setNotice(errorMessage(error, "Control Room hooks could not be uninstalled."));
    } finally {
      setDoctorRunning(false);
    }
  }, [bridge, doctor?.localConfig.revision, runDoctor]);

  const decidePermission = useCallback(async (
    actionId: string,
    decision: "allow" | "deny",
  ) => {
    if (!bridge.decideHookPermission) return;
    const result = await bridge.decideHookPermission(
      actionId,
      decision === "allow"
        ? { behavior: "allow" }
        : { behavior: "deny", message: "Denied explicitly in Codex Control Room." },
    );
    if (!result.ok) setNotice(result.error ?? "The permission decision was not accepted.");
    await refresh();
  }, [bridge, refresh]);

  const answerOwned = useCallback(async (
    request: OwnedPendingRequestView,
    decision: OwnedRequestAllowedDecision,
    userAnswers?: Record<string, string[]>,
  ) => {
    if (!bridge.answerOwnedRequest) return;
    if (!request.answerable || !request.allowedDecisions.includes(decision)) {
      setNotice("That exact response is no longer authorized for this request.");
      return;
    }
    const answer: OwnedRequestAnswer = request.kind === "permissionsApproval"
      ? { kind: "permissions", grant: decision === "grantTurn" || decision === "grantSession", scope: decision === "grantSession" ? "session" : "turn" }
      : request.kind === "userInput"
        ? { kind: "userInput", answers: userAnswers ?? {} }
      : request.kind === "mcpElicitation"
        ? { kind: "mcpElicitation", action: decision === "cancel" ? "cancel" : "decline" }
        : { kind: "approval", decision: decision === "accept" || decision === "acceptForSession" || decision === "cancel" ? decision : "decline" };
    const result = await bridge.answerOwnedRequest(
      request.requestId,
      request.threadId,
      request.turnId,
      answer,
    );
    if (!result.ok) setNotice(result.error ?? "The owned request answer was not accepted.");
    await refresh();
  }, [bridge, refresh]);

  const releaseLostOwnedTurn = useCallback(async (threadId: string, turnId: string) => {
    if (!bridge.releaseLostOwnedTurn) return;
    try {
      const result = await bridge.releaseLostOwnedTurn(threadId, turnId);
      if (!result.ok) setNotice(result.error ?? "The ended Control Room turn could not be released.");
      await refresh();
    } catch (error) {
      setNotice(errorMessage(error, "The ended Control Room turn could not be released."));
    }
  }, [bridge, refresh]);

  const sendSteering = useCallback(async (mode: "owned" | "takeover", text: string) => {
    if (!selectedSession) return;
    setComposerSending(true);
    setComposerError(null);
    try {
      const owned = snapshot?.ownedTurn;
      const result = mode === "owned"
        ? owned?.state === "active" && bridge.steerOwnedTurn
          ? await bridge.steerOwnedTurn(owned.threadId, owned.turnId, text)
          : { ok: false as const, code: "ownershipLost", error: "Exact owned-turn control is no longer available." }
        : bridge.startColdTurn
          ? await bridge.startColdTurn(selectedSession.providerSessionId, text, true)
          : { ok: false as const, code: "unsupported", error: "Takeover is unavailable in this build." };
      if (!result.ok) {
        setComposerError(result.error);
        return;
      }
      setComposerValue("");
      setTakeoverConfirmed(false);
      await refresh();
    } catch (error) {
      setComposerError(errorMessage(error, "The message could not be sent."));
    } finally {
      setComposerSending(false);
    }
  }, [bridge, refresh, selectedSession, snapshot?.ownedTurn]);

  const selectedCapability = selectedSession
    ? snapshot?.sessionCapabilities?.[selectedSession.providerSessionId] ?? null
    : null;
  const effectiveHooks = useMemo(
    () => newestHookSessions(
      snapshot?.hookSessions ?? [],
      snapshot?.observedAt ?? -1,
      hookSnapshot?.sessions ?? [],
      hookSnapshot?.observedAt ?? -1,
    ),
    [hookSnapshot?.observedAt, hookSnapshot?.sessions, snapshot?.hookSessions, snapshot?.observedAt],
  );
  const rawHook = selectedSession
    ? findHookForSession(selectedSession, snapshot?.threadList.data ?? [], effectiveHooks)
    : null;
  const hooksByProviderId = useMemo(
    () => hookSessionsByProvider(snapshot?.threadList.data ?? [], effectiveHooks),
    [effectiveHooks, snapshot?.threadList.data],
  );
  const transcript = useMemo(
    () => selectedSessionId ? selectSessionTranscript(room, selectedSessionId) : [],
    [room, selectedSessionId],
  );
  const timelineEvents = useMemo(
    () => selectedSessionId ? selectSessionTimeline(room, selectedSessionId) : [],
    [room, selectedSessionId],
  );
  const transcriptEntries = useMemo(() => transcriptToEntries(transcript), [transcript]);
  const timeline = useMemo(
    () => eventsToTimeline(timelineEvents, selectedSession?.lifecycle.kind === "working"),
    [timelineEvents, selectedSession?.lifecycle.kind],
  );
  const ambientActions = useMemo(
    () => rawHook && selectedSession ? hookPermissionActions(rawHook, selectedSession.providerSessionId, decidePermission) : [],
    [decidePermission, rawHook, selectedSession],
  );
  const allOwnedRequests = useMemo(() => newestOwnedRequestList(
    snapshot?.ownedRequests ?? [],
    snapshot?.observedAt ?? -1,
    hookSnapshot?.ownedRequests ?? [],
    hookSnapshot?.observedAt ?? -1,
  ),
  [hookSnapshot?.observedAt, hookSnapshot?.ownedRequests, snapshot?.observedAt, snapshot?.ownedRequests]);
  const effectiveOwnedTurn = newestOwnedTurn(
    snapshot?.ownedTurn ?? null,
    snapshot?.observedAt ?? -1,
    hookSnapshot?.ownedTurn ?? null,
    hookSnapshot?.observedAt ?? -1,
  );
  const selectedOwnedRequests = useMemo(
    () => ownedRequestsForSession(
      allOwnedRequests,
      selectedSession,
      effectiveOwnedTurn,
    ),
    [allOwnedRequests, effectiveOwnedTurn, selectedSession],
  );
  const ownedActions = useMemo(
    () => ownedRequestActions(
      selectedOwnedRequests,
      selectedSession,
      effectiveOwnedTurn,
      answerOwned,
    ),
    [answerOwned, effectiveOwnedTurn, selectedOwnedRequests, selectedSession],
  );
  const releaseActions: SessionAction[] = selectedSession &&
    effectiveOwnedTurn?.state === "lost" &&
    !effectiveOwnedTurn.transportActive &&
    effectiveOwnedTurn.threadId === selectedSession.providerSessionId
    ? [{
        id: `release:${effectiveOwnedTurn.threadId}:${effectiveOwnedTurn.turnId}`,
        label: "Release ended Control Room turn",
        onInvoke: () => void releaseLostOwnedTurn(effectiveOwnedTurn.threadId, effectiveOwnedTurn.turnId),
      }]
    : [];
  const sessionActions = [...ambientActions, ...ownedActions, ...releaseActions];
  const steering = selectedSession
    ? steeringForSession({
        session: selectedSession,
        capability: selectedCapability,
        ownedTurn: effectiveOwnedTurn,
        value: composerValue,
        sending: composerSending,
        error: composerError,
        takeoverConfirmed,
        onValueChange: setComposerValue,
        onTakeoverConfirmed: setTakeoverConfirmed,
        onOwned: (text) => sendSteering("owned", text),
        onTakeover: (text) => sendSteering("takeover", text),
      })
    : undefined;

  const projectBays = useMemo(
    () => visibleProjects.map((project) => projectToBay(project, hooksByProviderId)),
    [hooksByProviderId, visibleProjects],
  );
  const worldModel = useMemo(
    () => buildWorldModel(room, visibleProjects, selectedProjectId, selectedSessionId, snapshot, voice, hooksByProviderId),
    [hooksByProviderId, room, selectedProjectId, selectedSessionId, snapshot, visibleProjects, voice],
  );
  const authoredWorldLayout = useMemo(
    () => compileWorldLayout(worldModel),
    [worldModel],
  );
  const arrangedPanelAnchors = useMemo(
    () => authoredWorldLayout.panelAnchors.map((anchor) =>
      arrangeWorldPanelAnchor(anchor, panelPlacements[anchor.focus])),
    [authoredWorldLayout.panelAnchors, panelPlacements],
  );
  const voiceTarget = voice.availability === "available"
    ? findThreadAndProject(allProjects, voice.source.threadId)
    : null;
  const identifiedInstrumentId = hoveredInstrumentId ?? revealedInstrumentId;
  const identifiedInstrument = identifiedInstrumentId
    ? sessionViewsById[identifiedInstrumentId] ?? null
    : null;
  const identifiedInstrumentProject = identifiedInstrument
    ? allProjects.find((project) => project.id === identifiedInstrument.projectId) ?? null
    : null;
  const identifiedInstrumentHook = identifiedInstrument
    ? findHookForSession(
        identifiedInstrument,
        snapshot?.threadList.data ?? [],
        effectiveHooks,
      )
    : null;
  const dayCycle = resolveDayCycle({
    timezone: preferences.time.timezone,
    phaseOverride: preferences.time.mode === "static" ? preferences.time.phaseOverride : undefined,
  });
  const appearance = dayCycle.daylight > 0.58 ? "day" : dayCycle.twilight > 0.2 ? "twilight" : "night";
  const quality = qualityForPreference(preferences.rendering.quality);
  const reducedMotion = accessibilityOverride(preferences.rendering.reducedMotion);
  const themeVariables = useMemo(
    () => cycleTheme(dayCycle.daylight, dayCycle.twilight),
    [dayCycle.daylight, dayCycle.twilight],
  );

  const updatePanelProjections = useCallback((projections: readonly WorldPanelProjection[]) => {
    latestPanelProjectionsRef.current = projections;
    const projectedIds = new Set(projections.map((panel) => panel.id));
    document.querySelectorAll<HTMLElement>(".spatial-panel[data-panel-id]").forEach((panel) => {
      if (!projectedIds.has(panel.dataset.panelId ?? "")) panel.dataset.visible = "false";
    });
    for (const projection of projections) {
      const panel = document.querySelector<HTMLElement>(
        `.spatial-panel[data-panel-id="${CSS.escape(projection.id)}"]`,
      );
      if (!panel) continue;
      panel.style.setProperty("--panel-x", `${projection.x}px`);
      panel.style.setProperty("--panel-y", `${projection.y}px`);
      panel.style.setProperty("--panel-width", `${projection.width}px`);
      panel.style.setProperty("--panel-height", `${projection.height}px`);
      panel.style.setProperty("--panel-base-width", `${projection.baseWidth}px`);
      panel.style.setProperty("--panel-base-height", `${projection.baseHeight}px`);
      panel.style.setProperty("--panel-transform", `matrix3d(${projection.matrix3d.join(",")})`);
      panel.style.zIndex = String((projection.active ? 30 : 10) + Math.round((1 - projection.depth) * 4));
      panel.dataset.visible = projection.visible ? "true" : "false";
      panel.dataset.projectedWidth = String(Math.round(projection.width));
      panel.dataset.projectedHeight = String(Math.round(projection.height));
    }
  }, []);

  const commitPanelPlacement = useCallback((
    targetFocus: SpatialPanelFocus,
    placement: SpatialPanelPlacement,
  ) => {
    const next = clampSpatialPanelPlacement(placement);
    setPanelPlacements((current) => ({ ...current, [targetFocus]: next }));
    void updatePreferences({
      panelPlacement: { focus: targetFocus, placement: next },
    });
  }, [updatePreferences]);

  const resetPanelPlacement = useCallback((targetFocus: SpatialPanelFocus) => {
    commitPanelPlacement(targetFocus, { ...DEFAULT_SPATIAL_PANEL_PLACEMENT });
  }, [commitPanelPlacement]);

  const beginPanelArrangement = useCallback((
    kind: "move" | "resize",
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (!arrangeMode || !arrangementAvailable || event.button !== 0) return;
    const targetFocus = focus;
    const panelId = panelIdForFocus(targetFocus);
    const projection = latestPanelProjectionsRef.current.find((item) => item.id === panelId);
    const authoredAnchor = authoredWorldLayout.panelAnchors.find((item) => item.id === panelId);
    if (!projection || !projection.visible || !authoredAnchor) return;

    event.preventDefault();
    event.stopPropagation();
    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    const startPlacement = panelPlacements[targetFocus];
    let latestPlacement = startPlacement;
    captureTarget.setPointerCapture(pointerId);

    const updateDraft = (next: SpatialPanelPlacement) => {
      latestPlacement = clampSpatialPanelPlacement(next);
      setPanelPlacements((current) => ({
        ...current,
        [targetFocus]: latestPlacement,
      }));
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      pointer.preventDefault();
      const deltaX = pointer.clientX - startX;
      const deltaY = pointer.clientY - startY;
      updateDraft(kind === "move"
        ? translatedPanelPlacement(
            startPlacement,
            authoredAnchor,
            projection,
            deltaX,
            deltaY,
          )
        : resizedPanelPlacement(startPlacement, projection, deltaX, deltaY));
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      if (captureTarget.hasPointerCapture(pointerId)) {
        captureTarget.releasePointerCapture(pointerId);
      }
    };
    const finish = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      cleanup();
      commitPanelPlacement(targetFocus, latestPlacement);
    };
    const cancel = () => {
      cleanup();
      setPanelPlacements((current) => ({ ...current, [targetFocus]: startPlacement }));
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
  }, [arrangeMode, arrangementAvailable, authoredWorldLayout.panelAnchors, commitPanelPlacement, focus, panelPlacements]);

  const flatVisibleSessions = visibleProjects.flatMap((project) => project.sessions);
  const commandResult = useMemo<{ items: CommandItem[]; label: string }>(() => {
    const query = paletteQuery.trim().toLowerCase();
    const navigation: CommandItem[] = [
      { id: "room:overview", label: "Return to project bays", shortcut: ["Esc"] },
      { id: "room:focus", label: "Focus selected task", shortcut: ["Enter"], disabled: !selectedSession },
      { id: "room:attention", label: "Next task needing attention", shortcut: ["N"], disabled: !attentionSessions.length },
      { id: "room:voice", label: "Lift recent voice evidence", shortcut: ["V"], disabled: voice.availability !== "available" },
      { id: "room:doctor", label: "Open Settings Doctor", shortcut: [","] },
      { id: "room:refresh", label: "Refresh Codex state", shortcut: ["R"] },
      { id: "room:open", label: "Open selected task in Codex", shortcut: ["O"], disabled: !selectedSession },
    ];
    const allTaskCommands = allProjects.flatMap((project) => project.sessions.map((session) => ({
      id: `session:${session.providerSessionId}`,
      label: session.title,
      description: `${project.name} · ${sessionStateLabel(session)}`,
    })));
    if (query) {
      const matches = [...navigation, ...allTaskCommands].filter((command) =>
        `${command.label} ${command.description ?? ""}`.toLowerCase().includes(query));
      return {
        items: matches.slice(0, 60),
        label: matches.length > 60 ? `Showing 60 of ${matches.length} matches.` : `${matches.length} matches.`,
      };
    }
    const boundedSessions = [...new Map(
      [...attentionSessions, ...allProjects.flatMap((project) => project.sessions)]
        .sort((left, right) => sessionStateRank(right) - sessionStateRank(left) || right.updatedAt - left.updatedAt)
        .map((session) => [session.providerSessionId, session]),
    ).values()].slice(0, 20);
    const boundedIds = new Set(boundedSessions.map((session) => session.providerSessionId));
    const tasks = allTaskCommands.filter((command) => boundedIds.has(command.id.slice(8)));
    return {
      items: [...navigation, ...tasks],
      label: `${navigation.length} commands and ${tasks.length} attention or recent tasks shown. Type to search all ${allTaskCommands.length} loaded tasks.`,
    };
  }, [allProjects, attentionSessions, paletteQuery, selectedSession, voice.availability]);
  const commands = commandResult.items;

  const executeCommand = useCallback((id: string) => {
    if (id.startsWith("session:")) selectProviderThread(id.slice(8));
    else if (id === "room:overview") setFocus("overview");
    else if (id === "room:focus" && selectedSession) setFocus("project");
    else if (id === "room:attention" && attentionSessions[0]) selectSessionById(attentionSessions[0].id);
    else if (id === "room:voice") setFocus("voice");
    else if (id === "room:doctor") openSettings();
    else if (id === "room:refresh") void refresh();
    else if (id === "room:open") void openInCodex();
    setPaletteOpen(false);
    setPaletteQuery("");
  }, [attentionSessions, openInCodex, openSettings, refresh, selectProviderThread, selectSessionById, selectedSession]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return;
      if (settingsOpen && event.key === "Escape") {
        event.preventDefault();
        setSettingsOpen(false);
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k" &&
        !keyboardTargetIsTextInput(event.target)
      ) {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (keyboardTargetIsTextInput(event.target)) return;
      if ((event.key === "Enter" || event.key === " ") && keyboardTargetIsNativeControl(event.target)) return;
      if (settingsOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          setSettingsOpen(false);
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || paletteOpen) return;
      const key = event.key.toLowerCase();
      if (key === "a") {
        event.preventDefault();
        if (!arrangementAvailable) {
          setNotice("Docked layout fixes panels in place. Use a window wider than 1320px and taller than 700px to arrange them in 3D.");
        } else {
          setArrangeMode((current) => !current);
        }
      } else if (arrangeMode && key === "escape") {
        event.preventDefault();
        setArrangeMode(false);
      } else if (arrangeMode && key === "backspace") {
        event.preventDefault();
        resetPanelPlacement(focus);
      } else if (arrangeMode && ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key)) {
        event.preventDefault();
        const step = event.shiftKey ? 0.4 : 0.12;
        const current = panelPlacements[focus];
        commitPanelPlacement(focus, {
          ...current,
          offsetX: current.offsetX + (key === "arrowleft" ? -step : key === "arrowright" ? step : 0),
          offsetY: current.offsetY + (key === "arrowdown" ? -step : key === "arrowup" ? step : 0),
        });
      } else if (arrangeMode && (key === "[" || key === "]")) {
        event.preventDefault();
        const current = panelPlacements[focus];
        commitPanelPlacement(focus, {
          ...current,
          scale: current.scale + (key === "]" ? 0.04 : -0.04),
        });
      } else if (key === "escape") {
        event.preventDefault();
        setFocus("overview");
      } else if (key === "enter" && selectedSession) {
        event.preventDefault();
        setFocus("project");
      } else if (key === "j" || key === "k") {
        event.preventDefault();
        moveSession(flatVisibleSessions, selectedSessionId, key === "j" ? 1 : -1, selectSessionById, focus);
      } else if (key === "h" || key === "l") {
        event.preventDefault();
        moveProject(visibleProjects, selectedProjectId, key === "l" ? 1 : -1, setSelectedProjectId, setSelectedSessionId);
      } else if (key === "n" && attentionSessions.length) {
        event.preventDefault();
        moveAttention(attentionSessions, selectedSessionId, selectSessionById, focus);
      } else if (key === "o") {
        event.preventDefault();
        void openInCodex();
      } else if (key === "v" && voice.availability === "available") {
        event.preventDefault();
        setFocus((current) => current === "voice" ? "overview" : "voice");
      } else if (key === "r") {
        event.preventDefault();
        void refresh();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [arrangeMode, arrangementAvailable, attentionSessions, commitPanelPlacement, flatVisibleSessions, focus, openInCodex, paletteOpen, panelPlacements, refresh, resetPanelPlacement, selectSessionById, selectedProjectId, selectedSession, selectedSessionId, settingsOpen, visibleProjects, voice.availability]);

  useEffect(() => {
    if (settingsOpen || paletteOpen) return;
    const panelId = focus === "overview" ? "overview-attention" : focus === "voice" ? "voice-exchange" : "project-thread";
    let observer: MutationObserver | null = null;
    const focusPanel = () => {
      const panel = document.querySelector<HTMLElement>(`[data-panel-id='${panelId}'][data-active='true']`);
      if (!panel) return;
      const preferredOverviewTarget = focus === "overview"
        ? panel.querySelector<HTMLElement>("[aria-current='page']")
        : null;
      const target = focus === "overview"
        ? preferredOverviewTarget ?? panel.querySelector<HTMLElement>("h2, button")
        : panel.querySelector<HTMLElement>("h1, h2, button");
      if (!target) return;
      if (/^H[1-6]$/.test(target.tagName)) target.tabIndex = -1;
      if (focus === "overview") target.scrollIntoView({ block: "nearest", inline: "nearest" });
      target.focus({ preventScroll: true });
      if (preferredOverviewTarget) observer?.disconnect();
    };
    const panel = document.querySelector<HTMLElement>(`[data-panel-id='${panelId}'][data-active='true']`);
    if (focus === "overview" && panel) {
      observer = new MutationObserver(focusPanel);
      observer.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current"] });
    }
    const frame = window.requestAnimationFrame(focusPanel);
    const settle = window.setTimeout(focusPanel, 120);
    const lateSettle = window.setTimeout(focusPanel, 700);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.clearTimeout(lateSettle);
      observer?.disconnect();
    };
  }, [focus, paletteOpen, selectedSessionId, settingsOpen, visibleSessionCount]);

  const arrangementForPanel = (targetFocus: SpatialPanelFocus): SpatialPanelArrangement => ({
    enabled: arrangeMode && arrangementAvailable && focus === targetFocus,
    placement: panelPlacements[targetFocus],
    onBegin: beginPanelArrangement,
    onReset: () => resetPanelPlacement(targetFocus),
  });

  return (
    <main
      className="control-room"
      data-appearance={appearance}
      data-contrast={preferences.rendering.increasedContrast}
      data-transparency={preferences.rendering.reducedTransparency}
      data-motion={reducedMotion === undefined ? "system" : reducedMotion ? "reduced" : "full"}
      data-quality={quality}
      data-focus={focus}
      data-arrange={arrangeMode && arrangementAvailable ? "active" : "inactive"}
      style={themeVariables}
    >
      <WorldCanvas
        focus={focus}
        timezone={preferences.time.timezone}
        worldModel={worldModel}
        dayPhaseOverride={preferences.time.mode === "static" ? preferences.time.phaseOverride : undefined}
        reducedMotion={reducedMotion}
        quality={quality}
        className="control-room__world"
        maxPointerLookDegrees={12}
        panelAnchors={arrangedPanelAnchors}
        onPanelProjectionChange={updatePanelProjections}
        onInstrumentProjectionChange={setInstrumentProjections}
        onSelectSession={(id) => selectSessionById(id)}
      />

      <InstrumentIdentityLayer
        enabled={focus === "overview" && arrangementAvailable}
        projections={instrumentProjections}
        sessionsById={sessionViewsById}
        selectedSessionId={selectedSessionId}
        identified={identifiedInstrument && identifiedInstrumentProject ? {
          session: identifiedInstrument,
          projectName: identifiedInstrumentProject.name,
          projection: instrumentProjections.find((item) => item.sessionId === identifiedInstrument.id) ?? null,
          detail: identifiedInstrument.attention.kind !== "none"
            ? identifiedInstrument.attention.reason
            : sessionReason(identifiedInstrument, identifiedInstrumentHook),
          sourceAge: identifiedInstrument.freshness.observedAt
            ? formatRelativeTime(identifiedInstrument.freshness.observedAt)
            : "Source age unavailable",
        } : null}
        onHover={setHoveredInstrumentId}
        onReveal={revealInstrumentIdentity}
        onSelect={(id) => selectSessionById(id)}
      />

      <LiveRoomToolbar
        focus={focus}
        localTimeLabel={dayCycle.localTimeLabel}
        connection={snapshot?.adapterState ?? "connecting"}
        attentionCount={attentionSessions.length}
        refreshing={refreshing}
        voiceAvailable={voice.availability === "available"}
        arrangeMode={arrangeMode}
        arrangementAvailable={arrangementAvailable}
        onOverview={() => setFocus("overview")}
        onTask={() => selectedSession && setFocus("project")}
        onVoice={() => setFocus("voice")}
        onArrange={() => {
          if (!arrangementAvailable) {
            setNotice("Docked layout fixes panels in place. Use a window wider than 1320px and taller than 700px to arrange them in 3D.");
          } else {
            setArrangeMode((current) => !current);
          }
        }}
        onRefresh={() => void refresh()}
        onCommands={() => setPaletteOpen(true)}
        onSettings={openSettings}
      />

      {!arrangementAvailable ? (
        <p className="control-room__arrange-unavailable" role="status">
          Docked layout fixes panels in place. Enlarge the window to arrange in 3D.
        </p>
      ) : arrangeMode ? (
        <p className="control-room__arrange-guide" role="status">
          Drag the panel handles · Arrow keys nudge · [ ] resize · Backspace resets · Esc exits
        </p>
      ) : null}

      <SpatialPanel id="overview-attention" active={focus === "overview"} arrangement={arrangementForPanel("overview")}>
        <ProjectBayRail
          projects={projectBays}
          countLabel={`${visibleSessionCount} shown of ${snapshot?.scope.loadedThreads ?? availableSessionCount} loaded`}
          selectedProjectId={selectedProjectId}
          selectedSessionId={selectedSessionId}
          state={snapshot?.adapterState === "error"
            ? "error"
            : snapshot?.scope.truncated || workingSetPartial ? "partial" : projectBays.length ? "ready" : snapshot ? "empty" : "loading"}
          stateMessage={snapshot?.error ?? (snapshot?.scope.truncated || workingSetPartial
            ? `Showing ${visibleSessionCount} of ${snapshot?.scope.loadedThreads ?? availableSessionCount} loaded tasks in the bounded room. Search still covers every loaded task.`
            : undefined)}
          onSelectProject={(projectId) => {
            const project = visibleProjects.find((candidate) => candidate.id === projectId);
            setSelectedProjectId(projectId);
            if (project?.sessions[0]) setSelectedSessionId(project.sessions[0].id);
          }}
          onSelectSession={(_, sessionId) => selectSessionById(sessionId)}
        />
      </SpatialPanel>

      <SpatialPanel id="project-thread" active={focus === "project"} arrangement={arrangementForPanel("project")}>
        {selectedSession ? (
          <FocusedSessionSurface
            instrument={{
              projectName: selectedProject?.name ?? "Ungrouped",
              sessionTitle: selectedSession.title,
              sessionLabel: selectedSession.parentSessionId ? "Linked subagent" : "Focused Codex task",
              detail: lifecycleDetail(selectedSession, rawHook),
              source: sourceIndicator(selectedSession),
              connection: {
                state: snapshot?.adapterState === "connected" ? "connected" : "error",
                label: snapshot?.adapterState === "connected" ? "Codex observed" : "Codex unavailable",
                detail: selectedCapability?.observe.reason,
              },
              actions: selectedSession.parentSessionId ? [] : [{
                id: "open-codex",
                label: "Open in Codex",
                shortcut: "O",
                onInvoke: () => void openInCodex(),
              }],
            }}
            entries={transcriptEntries}
            timeline={timeline}
            currentTimelineItemId={timeline.find((item) => item.state === "current")?.id}
            loadState={readState === "loading" ? "loading" : readState === "error" ? "error" : transcriptEntries.length ? "ready" : "empty"}
            loadMessage={readError ?? (selectedSession.parentSessionId
              ? "This linked subagent has only the bounded hook evidence Codex exposed."
              : undefined)}
            partialMessage={selectedSession.freshness.kind === "stale" ? selectedSession.freshness.reason : undefined}
            streaming={selectedSession.lifecycle.kind === "working"}
            actions={sessionActions}
            actionDescription={requestEvidence(rawHook, selectedSession.providerSessionId, selectedOwnedRequests, answerOwned)}
            steering={steering}
          />
        ) : (
          <section className="live-room__empty-focus">
            <p>Choose a task from a project bay or its instrument in the garden.</p>
          </section>
        )}
      </SpatialPanel>

      <SpatialPanel id="voice-source" active={false}>
        <section className="live-room__voice-source">
          <span>Read-only rollout evidence</span>
          <strong>{voiceTarget?.session.title ?? "Recent voice source"}</strong>
        </section>
      </SpatialPanel>

      <SpatialPanel id="voice-exchange" active={focus === "voice"} arrangement={arrangementForPanel("voice")}>
        <VoiceEvidence
          voice={voice}
          target={voiceTarget}
          onOpen={voiceTarget ? () => void openInCodex(voiceTarget.session.providerSessionId) : undefined}
        />
      </SpatialPanel>

      {settingsOpen ? (
        <SettingsOverlay
          doctor={doctor}
          running={doctorRunning}
          preferences={preferences}
          onClose={() => setSettingsOpen(false)}
          onRun={() => void runDoctor()}
          onRepair={() => void repairHooks()}
          onUninstall={() => void uninstallHooks()}
          onGuidance={(message) => setNotice(message)}
          onUpdate={updatePreferences}
        />
      ) : null}

      {notice ? (
        <button className="control-room__notice" type="button" onClick={() => setNotice(null)}>
          <span>{notice}</span><span aria-hidden="true">Dismiss</span>
        </button>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        query={paletteQuery}
      commands={commands}
      resultLabel={commandResult.label}
        activeCommandId={activeCommandId}
        onQueryChange={(query) => { setPaletteQuery(query); setActiveCommandId(null); }}
        onActiveCommandChange={setActiveCommandId}
        onExecute={executeCommand}
        onClose={() => setPaletteOpen(false)}
      />
    </main>
  );
}

interface SpatialPanelArrangement {
  enabled: boolean;
  placement: SpatialPanelPlacement;
  onBegin: (kind: "move" | "resize", event: ReactPointerEvent<HTMLElement>) => void;
  onReset: () => void;
}

function InstrumentIdentityLayer(props: {
  enabled: boolean;
  projections: readonly WorldInstrumentProjection[];
  sessionsById: Readonly<Record<string, LiveRoomSessionView>>;
  selectedSessionId: string | null;
  identified: {
    session: LiveRoomSessionView;
    projectName: string;
    projection: WorldInstrumentProjection | null;
    detail: string;
    sourceAge: string;
  } | null;
  onHover: (sessionId: string | null) => void;
  onReveal: (sessionId: string) => void;
  onSelect: (sessionId: string) => void;
}) {
  if (!props.enabled) return null;
  const visible = props.projections.filter((projection) =>
    projection.visible && Boolean(props.sessionsById[projection.sessionId]));
  const card = props.identified?.projection?.visible ? props.identified : null;
  return (
    <div className="instrument-identity-layer" aria-label="Spatial task instruments">
      {visible.map((projection) => {
        const session = props.sessionsById[projection.sessionId];
        return (
          <button
            key={session.id}
            className="instrument-identity-layer__target"
            data-session-id={session.id}
            data-selected={session.id === props.selectedSessionId ? "true" : "false"}
            style={{
              "--instrument-x": `${projection.x}px`,
              "--instrument-y": `${projection.y}px`,
            } as CSSProperties}
            type="button"
            tabIndex={session.id === props.selectedSessionId ? 0 : -1}
            aria-label={`${session.title}. ${sessionStateLabel(session)}. Reveal task and focus it.`}
            onPointerEnter={() => props.onHover(session.id)}
            onPointerLeave={() => props.onHover(null)}
            onFocus={() => props.onHover(session.id)}
            onBlur={() => props.onHover(null)}
            onClick={() => {
              props.onReveal(session.id);
              props.onSelect(session.id);
            }}
          />
        );
      })}
      {card ? (
        <aside
          className="instrument-identity-card"
          role="status"
          aria-live="polite"
          style={{
            "--instrument-x": `${card.projection?.x ?? 0}px`,
            "--instrument-y": `${card.projection?.y ?? 0}px`,
          } as CSSProperties}
        >
          <p>{card.projectName}</p>
          <h2>{card.session.title}</h2>
          <dl>
            <div><dt>State</dt><dd>{sessionStateLabel(card.session)}</dd></div>
            <div><dt>Why</dt><dd>{card.detail}</dd></div>
            <div><dt>Source</dt><dd>{card.sourceAge}</dd></div>
          </dl>
        </aside>
      ) : null}
    </div>
  );
}

function SpatialPanel({
  id,
  active,
  arrangement,
  children,
}: {
  id: string;
  active: boolean;
  arrangement?: SpatialPanelArrangement;
  children: ReactNode;
}) {
  return (
    <div
      className={`spatial-panel ${active ? "spatial-panel--active" : "spatial-panel--ambient"}`}
      aria-hidden={!active}
      inert={!active}
      data-active={active ? "true" : "false"}
      data-visible="false"
      data-panel-id={id}
      data-placement-x={arrangement?.placement.offsetX ?? 0}
      data-placement-y={arrangement?.placement.offsetY ?? 0}
      data-placement-scale={arrangement?.placement.scale ?? 1}
    >
      {children}
      {arrangement?.enabled ? (
        <div className="spatial-panel__arrange-tools" role="toolbar" aria-label="Arrange active spatial panel">
          <button
            className="spatial-panel__move-handle"
            type="button"
            aria-label="Move active spatial panel. Arrow keys nudge and Backspace resets."
            onPointerDown={(event) => arrangement.onBegin("move", event)}
          >
            <span aria-hidden="true">Move panel</span>
          </button>
          <button type="button" onClick={arrangement.onReset}>Reset</button>
          <button
            className="spatial-panel__resize-handle"
            type="button"
            aria-label="Resize active spatial panel"
            onPointerDown={(event) => arrangement.onBegin("resize", event)}
          >
            <span aria-hidden="true">↘</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function LiveRoomToolbar(props: {
  focus: WorldFocus;
  localTimeLabel: string;
  connection: "connected" | "error" | "connecting";
  attentionCount: number;
  refreshing: boolean;
  voiceAvailable: boolean;
  arrangeMode: boolean;
  arrangementAvailable: boolean;
  onOverview: () => void;
  onTask: () => void;
  onVoice: () => void;
  onArrange: () => void;
  onRefresh: () => void;
  onCommands: () => void;
  onSettings: () => void;
}) {
  return (
    <header className="control-room__toolbar" aria-label="Live Room controls">
      <div className="control-room__identity">
        <span className="control-room__mark" aria-hidden="true" />
        <div><strong>Live Room</strong><span>Codex is authoritative</span></div>
      </div>
      <nav className="control-room__focus" aria-label="Room focus">
        <button type="button" aria-pressed={props.focus === "overview"} onClick={props.onOverview}>Projects <kbd>Esc</kbd></button>
        <button type="button" aria-pressed={props.focus === "project"} onClick={props.onTask}>Task <kbd>Enter</kbd></button>
        <button type="button" aria-pressed={props.focus === "voice"} disabled={!props.voiceAvailable} onClick={props.onVoice}>Voice <kbd>V</kbd></button>
        <button
          type="button"
          aria-pressed={props.arrangementAvailable ? props.arrangeMode : false}
          aria-disabled={!props.arrangementAvailable}
          title={props.arrangementAvailable ? "Arrange the active physical panel" : "Docked layout fixes panels in place"}
          onClick={props.onArrange}
        >Arrange <kbd>A</kbd></button>
      </nav>
      <div className="control-room__actions">
        <span className="control-room__connection" data-state={props.connection}>
          <span aria-hidden="true" />
          {props.connection === "connected" ? "Observed" : props.connection}
        </span>
        {props.attentionCount ? <span className="control-room__attention">{props.attentionCount} need you</span> : null}
        <button type="button" aria-label="Search tasks and commands" onClick={props.onCommands}>Search <kbd>⌘K</kbd></button>
        <button type="button" aria-label="Refresh Codex state" disabled={props.refreshing} onClick={props.onRefresh}>{props.refreshing ? "Refreshing" : "Refresh"}</button>
        <button type="button" aria-label={`World time ${props.localTimeLabel}. Open Settings Doctor`} onClick={props.onSettings}>{props.localTimeLabel} · Doctor</button>
      </div>
    </header>
  );
}

function VoiceEvidence({ voice, target, onOpen }: {
  voice: VoiceEvidenceSnapshot;
  target: { project: LiveRoomProjectView; session: LiveRoomSessionView } | null;
  onOpen?: () => void;
}) {
  if (voice.availability === "unavailable") {
    return <RecentVoiceEvidenceLayer state="unavailable" reason={voice.reason} />;
  }
  const exchange = latestVoiceExchange(voice.messages);
  return (
    <RecentVoiceEvidenceLayer
      state={Date.now() - voice.source.modifiedAtMs > 15 * 60_000 ? "partial" : "available"}
      partialReason="This is older persisted rollout evidence, not proof of a currently active voice conversation."
      projectName={target?.project.name ?? "Unmapped rollout"}
      sessionTitle={target?.session.title ?? voice.source.sourceId}
      source={{
        authority: "rollout-evidence",
        label: "Recent transcript evidence",
        observedLabel: formatRelativeTime(voice.source.modifiedAtMs),
        detail: "Read-only local rollout evidence. It does not assert live voice state.",
      }}
      latestUser={exchange.user ? voiceMessage(exchange.user, "You") : undefined}
      latestAssistant={exchange.assistant ? voiceMessage(exchange.assistant, "Codex") : undefined}
      onOpenSession={onOpen}
    />
  );
}

function SettingsOverlay(props: {
  doctor: CodexDoctorReport | null;
  running: boolean;
  preferences: AppPreferences;
  onClose: () => void;
  onRun: () => void;
  onRepair: () => void;
  onUninstall: () => void;
  onGuidance: (message: string) => void;
  onUpdate: (patch: Parameters<ControlRoomBridge["updatePreferences"]>[0]) => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
    ) ?? []);
    focusable()[0]?.focus();
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const targets = focusable();
      if (!targets.length) return;
      const current = targets.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? current <= 0 ? targets.length - 1 : current - 1
        : current < 0 || current === targets.length - 1 ? 0 : current + 1;
      event.preventDefault();
      targets[next]?.focus();
    };
    dialog?.addEventListener("keydown", trapTab);
    return () => {
      dialog?.removeEventListener("keydown", trapTab);
      previousFocus?.focus();
    };
  }, []);
  const checks = doctorChecks(props.doctor);
  return (
    <div className="live-room__settings-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) props.onClose();
    }}>
      <section ref={dialogRef} className="live-room__settings" role="dialog" aria-modal="true" aria-label="Settings and Doctor">
        <header className="live-room__settings-heading">
          <div><p>Control Room</p><h1>Settings Doctor</h1></div>
          <button type="button" onClick={props.onClose}>Close <kbd>Esc</kbd></button>
        </header>
        <div className="live-room__settings-grid">
          <SettingsDoctorPanel
            state={!props.doctor ? "loading" : props.doctor.overall === "ready" ? "ready" : props.doctor.overall === "unavailable" ? "unavailable" : "partial"}
            statement={doctorStatement(props.doctor)}
            checks={checks}
            source={props.doctor ? {
              authority: props.doctor.runtime.untrustedEvents.length ? "partial" : "live",
              label: props.doctor.runtime.untrustedEvents.length ? "Trust review required" : "Runtime checked",
            } : undefined}
            connection={props.doctor ? {
              state: props.doctor.relay.state === "listening" ? "connected" : "error",
              label: props.doctor.relay.state === "listening" ? "Relay listening" : "Relay unavailable",
            } : undefined}
            observedLabel={props.doctor ? formatRelativeTime(props.doctor.observedAt) : undefined}
            running={props.running}
            onRun={props.onRun}
            onCheckAction={(id) => {
              if (id === "hooks") props.onRepair();
              else if (id === "trust" && props.doctor) props.onGuidance(props.doctor.trustGuidance);
              else if (props.doctor) props.onGuidance(props.doctor.restartGuidance);
            }}
          />
          <WorldSettings preferences={props.preferences} onUpdate={props.onUpdate} />
        </div>
        {props.doctor?.localConfig.state === "installed" && props.doctor.localConfig.revision ? (
          <footer className="live-room__settings-footer">
            <p>Only the tagged Control Room hook entries are removed. Codex settings, credentials, analytics, and foreign hooks are left alone.</p>
            <button type="button" className="lr-button lr-button--danger" disabled={props.running} onClick={props.onUninstall}>Remove Control Room hooks</button>
          </footer>
        ) : null}
      </section>
    </div>
  );
}

function WorldSettings({ preferences, onUpdate }: {
  preferences: AppPreferences;
  onUpdate: (patch: Parameters<ControlRoomBridge["updatePreferences"]>[0]) => void;
}) {
  const hour = Math.floor(preferences.time.phaseOverride * 24) % 24;
  const minute = Math.round((preferences.time.phaseOverride * 24 - hour) * 60) % 60;
  return (
    <section className="live-room__world-settings" aria-label="World appearance">
      <header><p>Wind Garden</p><h2>World appearance</h2></header>
      <label><span>Rendering</span><select value={preferences.rendering.quality} onChange={(event) => onUpdate({ rendering: { ...preferences.rendering, quality: event.target.value as AppPreferences["rendering"]["quality"] } })}><option value="auto">Balanced</option><option value="baseline">Detailed</option><option value="remote">Remote display</option></select></label>
      <label><span>Motion</span><select value={preferences.rendering.reducedMotion} onChange={(event) => onUpdate({ rendering: { ...preferences.rendering, reducedMotion: event.target.value as AppPreferences["rendering"]["reducedMotion"] } })}><option value="system">Follow system</option><option value="enabled">Reduced</option><option value="disabled">Full</option></select></label>
      <label><span>Contrast</span><select value={preferences.rendering.increasedContrast} onChange={(event) => onUpdate({ rendering: { ...preferences.rendering, increasedContrast: event.target.value as AppPreferences["rendering"]["increasedContrast"] } })}><option value="system">Follow system</option><option value="enabled">Increased</option><option value="disabled">Standard</option></select></label>
      <label><span>Transparency</span><select value={preferences.rendering.reducedTransparency} onChange={(event) => onUpdate({ rendering: { ...preferences.rendering, reducedTransparency: event.target.value as AppPreferences["rendering"]["reducedTransparency"] } })}><option value="system">Follow system</option><option value="enabled">Reduced</option><option value="disabled">Layered</option></select></label>
      <label><span>Recent voice evidence</span><select value={preferences.voiceRolloutFollowerEnabled ? "enabled" : "disabled"} onChange={(event) => onUpdate({ voiceRolloutFollowerEnabled: event.target.value === "enabled" })}><option value="enabled">Follow recent rollout</option><option value="disabled">Do not follow</option></select></label>
      <label><span>World time</span><select value={preferences.time.mode} onChange={(event) => onUpdate({ time: { ...preferences.time, mode: event.target.value as "automatic" | "static" } })}><option value="automatic">Automatic</option><option value="static">Held</option></select></label>
      <label><span>Time zone</span><select value={preferences.time.timezone} onChange={(event) => onUpdate({ time: { ...preferences.time, timezone: event.target.value } })}>{TIMEZONES.map((timezone) => <option value={timezone} key={timezone}>{timezone}</option>)}</select></label>
      {preferences.time.mode === "static" ? (
        <label><span>Held at</span><input aria-label="Held at" type="time" value={`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`} onChange={(event) => {
          const [nextHour, nextMinute] = event.target.value.split(":").map(Number);
          onUpdate({ time: { ...preferences.time, phaseOverride: ((nextHour * 60 + nextMinute) / 1_440) % 1 } });
        }} /></label>
      ) : null}
      <p className="live-room__world-help">Voice following reads recent local rollout evidence. It does not prove that Live Voice is active. Drag empty world space to look around. Scroll to move closer. Option Arrow nudges the view. 0 resets.</p>
    </section>
  );
}

const SPATIAL_ARRANGEMENT_MEDIA = "(min-width: 1321px) and (min-height: 701px)";

function useSpatialArrangementAvailability(): boolean {
  const [available, setAvailable] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(SPATIAL_ARRANGEMENT_MEDIA).matches);
  useEffect(() => {
    const query = window.matchMedia(SPATIAL_ARRANGEMENT_MEDIA);
    const update = () => setAvailable(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return available;
}

function panelIdForFocus(targetFocus: SpatialPanelFocus): string {
  if (targetFocus === "overview") return "overview-attention";
  if (targetFocus === "voice") return "voice-exchange";
  return "project-thread";
}

export function translatedPanelPlacement(
  start: SpatialPanelPlacement,
  authoredAnchor: WorldPanelAnchor,
  projection: WorldPanelProjection,
  screenDeltaX: number,
  screenDeltaY: number,
): SpatialPanelPlacement {
  const [topLeft, topRight, bottomRight, bottomLeft] = projection.corners;
  const physicalWidth = Math.max(0.001, authoredAnchor.size[0] * start.scale);
  const physicalHeight = Math.max(0.001, authoredAnchor.size[1] * start.scale);
  const xBasis = {
    x: ((topRight.x - topLeft.x) + (bottomRight.x - bottomLeft.x)) / (2 * physicalWidth),
    y: ((topRight.y - topLeft.y) + (bottomRight.y - bottomLeft.y)) / (2 * physicalWidth),
  };
  const yBasis = {
    x: ((topLeft.x - bottomLeft.x) + (topRight.x - bottomRight.x)) / (2 * physicalHeight),
    y: ((topLeft.y - bottomLeft.y) + (topRight.y - bottomRight.y)) / (2 * physicalHeight),
  };
  const determinant = xBasis.x * yBasis.y - yBasis.x * xBasis.y;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 0.0001) return start;
  const offsetX = (screenDeltaX * yBasis.y - yBasis.x * screenDeltaY) / determinant;
  const offsetY = (xBasis.x * screenDeltaY - screenDeltaX * xBasis.y) / determinant;
  return clampSpatialPanelPlacement({
    ...start,
    offsetX: start.offsetX + offsetX,
    offsetY: start.offsetY + offsetY,
  });
}

export function resizedPanelPlacement(
  start: SpatialPanelPlacement,
  projection: WorldPanelProjection,
  screenDeltaX: number,
  screenDeltaY: number,
): SpatialPanelPlacement {
  const center = projection.corners.reduce(
    (sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }),
    { x: 0, y: 0 },
  );
  const bottomRight = projection.corners[2];
  const outwardX = bottomRight.x - center.x;
  const outwardY = bottomRight.y - center.y;
  const radius = Math.hypot(outwardX, outwardY);
  if (!Number.isFinite(radius) || radius < 1) return start;
  const outwardDelta = (screenDeltaX * outwardX + screenDeltaY * outwardY) / radius;
  return clampSpatialPanelPlacement({
    ...start,
    scale: start.scale * (1 + outwardDelta / radius),
  });
}

function moveSession(
  sessions: readonly LiveRoomSessionView[],
  selectedId: string | null,
  delta: number,
  select: (id: string, focus: WorldFocus) => void,
  focus: WorldFocus,
) {
  if (!sessions.length) return;
  const index = Math.max(0, sessions.findIndex((session) => session.id === selectedId));
  select(sessions[(index + delta + sessions.length) % sessions.length].id, focus);
}

function moveProject(
  projects: readonly LiveRoomProjectView[],
  selectedId: string | null,
  delta: number,
  setProject: (id: string) => void,
  setSession: (id: string | null) => void,
) {
  if (!projects.length) return;
  const index = Math.max(0, projects.findIndex((project) => project.id === selectedId));
  const project = projects[(index + delta + projects.length) % projects.length];
  setProject(project.id);
  setSession(project.sessions[0]?.id ?? null);
}

function moveAttention(
  sessions: readonly LiveRoomSessionView[],
  selectedId: string | null,
  select: (id: string, focus: WorldFocus) => void,
  focus: WorldFocus,
) {
  const index = sessions.findIndex((session) => session.id === selectedId);
  select(sessions[(index + 1 + sessions.length) % sessions.length].id, focus);
}

function keyboardTargetIsTextInput(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(
    target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']"),
  );
}

function keyboardTargetIsNativeControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("button, a, [role='button']"));
}

function errorMessage(error: unknown, fallback: string): string { return error instanceof Error ? error.message : fallback; }

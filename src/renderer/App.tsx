import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Clock3,
  Command,
  ExternalLink,
  Inbox,
  MessageCircle,
  RefreshCw,
  Waves,
} from "lucide-react";

import {
  CommandPalette,
  ProjectInbox,
  ThreadPlane,
  VoicePlane,
  type CommandItem,
} from "./components";
import {
  CodexProjection,
  createSelectionState,
  keyboardIntent,
  projectThreadTranscript,
  selectionReducer,
} from "./state";
import {
  WorldCanvas,
  resolveDayCycle,
  type WorldPanelProjection,
  type WorldQualityName,
} from "./world";
import {
  DEFAULT_APP_PREFERENCES,
  type AppPreferences,
  type CodexThread,
  type ControlRoomBridge,
  type ControlRoomSnapshot,
  type ProjectView,
  type ThreadSummary,
  type VoiceEvidenceSnapshot,
} from "../shared";
import { fixtureBridge } from "./fixtures";

const POLL_INTERVAL_MS = 30_000;
const TIMEZONES = [
  "Asia/Dubai",
  "UTC",
  "Europe/Berlin",
  "America/New_York",
  "Asia/Tokyo",
] as const;

function bridgeForEnvironment(): ControlRoomBridge {
  if (import.meta.env.VITE_CONTROL_ROOM_FIXTURE === "1") return fixtureBridge;
  if (!window.controlRoom) {
    throw new Error("The secure Control Room bridge is unavailable.");
  }
  return window.controlRoom;
}

export function App() {
  const bridge = useMemo(bridgeForEnvironment, []);
  const projection = useMemo(() => new CodexProjection(), []);
  const [preferences, setPreferences] = useState<AppPreferences>(
    structuredClone(DEFAULT_APP_PREFERENCES),
  );
  const [snapshot, setSnapshot] = useState<ControlRoomSnapshot | null>(null);
  const [voice, setVoice] = useState<VoiceEvidenceSnapshot>({
    availability: "unavailable",
    reason: "Waiting for rollout evidence.",
    source: null,
    messages: [],
  });
  const [selection, dispatch] = useReducer(selectionReducer, [], (projects) =>
    createSelectionState(projects),
  );
  const [thread, setThread] = useState<CodexThread | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [activeCommandId, setActiveCommandId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [timeControlsOpen, setTimeControlsOpen] = useState(false);
  const initialPreferenceApplied = useRef(false);

  const inbox = useMemo(
    () =>
      projection.project({
        threadList: snapshot?.threadList ?? { data: [], nextCursor: null },
        adapterState: snapshot?.adapterState ?? "unavailable",
        adapterError: snapshot?.error ?? undefined,
        observedAt: snapshot?.observedAt,
      }),
    [projection, snapshot],
  );

  const refresh = useCallback(async (reorder = false) => {
    setRefreshing(true);
    try {
      if (reorder) projection.clearOrdering();
      const next = await bridge.refresh();
      setSnapshot(next);
      if (next.error) setNotice(next.error);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Codex is unavailable.");
    } finally {
      setRefreshing(false);
    }
  }, [bridge, projection]);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      bridge.getPreferences(),
      bridge.getVoiceSnapshot(),
      bridge.refresh(),
    ]).then(([nextPreferences, nextVoice, nextSnapshot]) => {
      if (!alive) return;
      setPreferences(nextPreferences);
      setVoice(nextVoice);
      setSnapshot(nextSnapshot);
    }).catch((error: unknown) => {
      if (alive) setNotice(error instanceof Error ? error.message : "Control Room could not start.");
    });

    const stopVoice = bridge.onVoiceSnapshot((nextVoice) => {
      if (alive) setVoice(nextVoice);
    });
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_INTERVAL_MS);
    return () => {
      alive = false;
      stopVoice();
      window.clearInterval(poll);
    };
  }, [bridge, refresh]);

  useEffect(() => {
    dispatch({
      type: "replace-projects",
      projects: inbox.projects,
      voiceAvailable: voice.availability === "available",
    });
  }, [inbox.projects, voice.availability]);

  useEffect(() => {
    if (initialPreferenceApplied.current || !inbox.projects.length) return;
    initialPreferenceApplied.current = true;
    const preferred = preferences.layout.selectedThreadId;
    const project = preferred
      ? inbox.projects.find((candidate) =>
          candidate.threads.some((item) => item.id === preferred),
        )
      : null;
    if (project && preferred) {
      dispatch({ type: "select-thread", projectId: project.id, threadId: preferred });
    }
  }, [inbox.projects, preferences.layout.selectedThreadId]);

  useEffect(() => {
    const threadId = selection.selectedThreadId;
    if (!threadId) {
      setThread(null);
      setThreadError(null);
      return;
    }
    let alive = true;
    setThread(null);
    setThreadError(null);
    void bridge.readThread(threadId)
      .then((result) => {
        if (!alive) return;
        if (result.ok) setThread(result.data.thread);
        else setThreadError(result.error);
      })
      .catch((error: unknown) => {
        if (alive) setThreadError(error instanceof Error ? error.message : "The transcript is unavailable.");
      });
    void bridge.updatePreferences({ selectedThreadId: threadId }).then(setPreferences);
    return () => {
      alive = false;
    };
  }, [bridge, selection.selectedThreadId]);

  const selectedProject = inbox.projects.find(
    (project) => project.id === selection.selectedProjectId,
  ) ?? null;
  const selectedSummary = selectedProject?.threads.find(
    (candidate) => candidate.id === selection.selectedThreadId,
  ) ?? null;
  const transcript = thread ? projectThreadTranscript(thread) : [];
  const dayCycle = resolveDayCycle({
    timezone: preferences.time.timezone,
    phaseOverride:
      preferences.time.mode === "static" ? preferences.time.phaseOverride : undefined,
  });
  const appearance = dayCycle.daylight > 0.58
    ? "day"
    : dayCycle.twilight > 0.2
      ? "twilight"
      : "night";
  const quality = qualityForPreference(preferences.rendering.quality);
  const reducedMotion = accessibilityOverride(preferences.rendering.reducedMotion);
  const themeVariables = useMemo(
    () => cycleTheme(dayCycle.daylight, dayCycle.twilight),
    [dayCycle.daylight, dayCycle.twilight],
  );

  const updatePanelProjections = useCallback(
    (nextProjections: readonly WorldPanelProjection[]) => {
      const projectedIds = new Set(nextProjections.map((panel) => panel.id));
      document.querySelectorAll<HTMLElement>(".spatial-panel[data-panel-id]").forEach((panel) => {
        const id = panel.dataset.panelId;
        if (id && !projectedIds.has(id)) panel.dataset.visible = "false";
      });
      for (const next of nextProjections) {
        const panel = document.querySelector<HTMLElement>(
          `.spatial-panel[data-panel-id="${CSS.escape(next.id)}"]`,
        );
        if (!panel) continue;
        panel.style.setProperty("--panel-x", `${next.x}px`);
        panel.style.setProperty("--panel-y", `${next.y}px`);
        panel.style.setProperty("--panel-width", `${next.width}px`);
        panel.style.setProperty("--panel-height", `${next.height}px`);
        panel.style.zIndex = String((next.active ? 30 : 10) + Math.round((1 - next.depth) * 4));
        panel.dataset.visible = next.visible ? "true" : "false";
      }
    },
    [],
  );

  const selectThread = useCallback((threadId: string, focus = false) => {
    const project = inbox.projects.find((candidate) =>
      candidate.threads.some((item) => item.id === threadId),
    );
    if (!project) return;
    dispatch({ type: "select-thread", projectId: project.id, threadId });
    if (focus) dispatch({ type: "set-focus", focus: "project" });
  }, [inbox.projects]);

  const openInCodex = useCallback(async (threadId = selection.selectedThreadId) => {
    if (!threadId) return;
    const result = await bridge.openThreadInCodex(threadId);
    if (!result.ok) setNotice(result.error ?? "Codex could not open this task.");
  }, [bridge, selection.selectedThreadId]);

  const updatePreferences = useCallback(async (
    patch: Parameters<ControlRoomBridge["updatePreferences"]>[0],
  ) => {
    try {
      setPreferences(await bridge.updatePreferences(patch));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The preference could not be saved.");
    }
  }, [bridge]);

  const commands = useMemo<CommandItem[]>(() => {
    const tasks: CommandItem[] = inbox.projects.flatMap((project) =>
      project.threads.map((task) => ({
        id: `task:${task.id}`,
        label: task.title,
        description: project.name,
      })),
    );
    const navigation: CommandItem[] = [
      { id: "focus:overview", label: "Open overview", shortcut: ["1"] },
      { id: "focus:project", label: "Focus selected task", shortcut: ["2"], disabled: !selectedSummary },
      { id: "focus:voice", label: "Lift voice transcript", shortcut: ["3"], disabled: voice.availability !== "available" },
      { id: "refresh", label: "Refresh and reorder Codex state", shortcut: ["R"] },
      { id: "open", label: "Open selected task in Codex", shortcut: ["O"], disabled: !selectedSummary },
    ];
    return [...navigation, ...tasks].filter((command) => {
      if (!paletteQuery.trim()) return true;
      const haystack = `${command.label} ${command.description ?? ""}`.toLowerCase();
      return haystack.includes(paletteQuery.trim().toLowerCase());
    });
  }, [inbox.projects, paletteQuery, selectedSummary, voice.availability]);

  const executeCommand = useCallback((commandId: string) => {
    if (commandId.startsWith("task:")) {
      selectThread(commandId.slice(5), true);
    } else if (commandId === "focus:overview") {
      dispatch({ type: "set-focus", focus: "overview" });
    } else if (commandId === "focus:project") {
      dispatch({ type: "set-focus", focus: "project" });
    } else if (commandId === "focus:voice") {
      dispatch({ type: "set-focus", focus: "voice" });
    } else if (commandId === "refresh") {
      void refresh(true);
    } else if (commandId === "open") {
      void openInCodex();
    }
    setPaletteOpen(false);
    setPaletteQuery("");
  }, [openInCodex, refresh, selectThread]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (paletteOpen) return;
      const target = event.target;
      const isTextInput = target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (target instanceof HTMLElement && target.closest(".cr-thread-transcript")) return;
      const intent = keyboardIntent({
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        isTextInput,
      });
      if (!intent) return;
      event.preventDefault();
      if (intent.type === "selection") dispatch(intent.action);
      if (intent.type === "open-commands") setPaletteOpen(true);
      if (intent.type === "open-selected-thread") void openInCodex();
      if (intent.type === "refresh") void refresh(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openInCodex, paletteOpen, refresh]);

  const selectedProjectOnly = selectedProject ? [selectedProject] : [];
  const latestVoiceExchange = voice.availability === "available"
    ? voiceExchange(voice.messages)
    : { user: undefined, assistant: undefined };
  const voiceSummary = voice.availability === "available"
    ? findThreadSummary(inbox.projects, voice.source.threadId)
    : null;
  const voiceProject = voiceSummary
    ? inbox.projects.find((project) => project.id === voiceSummary.projectId) ?? null
    : null;

  return (
    <main
      className="control-room"
      data-appearance={appearance}
      data-contrast={preferences.rendering.increasedContrast}
      data-transparency={preferences.rendering.reducedTransparency}
      data-motion={reducedMotion === undefined ? "system" : reducedMotion ? "reduced" : "full"}
      data-quality={quality}
      style={themeVariables}
    >
      <WorldCanvas
        focus={selection.focus}
        timezone={preferences.time.timezone}
        dayPhaseOverride={
          preferences.time.mode === "static" ? preferences.time.phaseOverride : undefined
        }
        reducedMotion={reducedMotion}
        quality={quality}
        className="control-room__world"
        onPanelProjectionChange={updatePanelProjections}
      />

      <Toolbar
        focus={selection.focus}
        canFocusProject={Boolean(selectedProject)}
        canFocusVoice={voice.availability === "available"}
        connection={snapshot?.adapterState ?? "connecting"}
        localTimeLabel={dayCycle.localTimeLabel}
        refreshing={refreshing}
        voiceLabel={voiceSummary ? "Recent voice" : "Voice"}
        onFocus={(focus) => dispatch({ type: "set-focus", focus })}
        onRefresh={() => void refresh(true)}
        onCommands={() => setPaletteOpen(true)}
        onTimeControls={() => setTimeControlsOpen((open) => !open)}
      />

      {timeControlsOpen ? (
        <TimeControls
          preferences={preferences}
          onUpdate={updatePreferences}
        />
      ) : null}

      <SpatialPanel id="overview-attention" active={selection.focus === "overview"}>
        <section className="spatial-surface overview-surface" aria-label="Smart project inbox">
          <header className="surface-heading">
            <div>
              <p className="surface-kicker">Attention, grouped by project</p>
              <h1>Codex at a glance</h1>
            </div>
            <span>
              {inbox.projects.length} projects · {snapshot?.scope.loadedThreads ?? 0} tasks
              {snapshot?.scope.truncated ? ` · limited to ${snapshot.scope.ceiling}` : ""}
            </span>
          </header>
          <div className="surface-scroll">
            <ProjectInbox
              projects={inbox.projects}
              selectedProjectId={selection.selectedProjectId}
              selectedThreadId={selection.selectedThreadId}
              voiceThreadId={voice.availability === "available" ? voice.source.threadId : null}
              onSelectProject={(projectId) => {
                const first = inbox.projects.find((project) => project.id === projectId)?.threads[0];
                if (first) selectThread(first.id);
              }}
              onSelectThread={(threadId) => selectThread(threadId)}
              onFocusThread={(threadId) => selectThread(threadId)}
              onOpenThreadInCodex={(threadId) => void openInCodex(threadId)}
            />
          </div>
          <footer className="surface-footnote">
            <span>J K tasks</span><span>H L projects</span><span>Enter focuses</span>
          </footer>
        </section>
      </SpatialPanel>

      <SpatialPanel id="project-thread" active={selection.focus === "project"}>
        <section className="project-surface">
          {selection.focus === "project" && selectedProject ? (
            <aside className="project-surface__rail" aria-label={`${selectedProject.name} tasks`}>
              <ProjectInbox
                projects={selectedProjectOnly}
                selectedProjectId={selection.selectedProjectId}
                selectedThreadId={selection.selectedThreadId}
                onSelectThread={(threadId) => selectThread(threadId)}
                onFocusThread={(threadId) => selectThread(threadId)}
              />
            </aside>
          ) : null}
          <ThreadPlane
            title={selectedSummary?.title ?? "Choose a Codex task"}
            projectName={selectedProject?.name ?? "Project focus"}
            messages={transcript}
            authority={selectedSummary?.authority ?? "persisted"}
            freshness={selectedSummary?.freshness}
            updatedAt={selectedSummary?.updatedAt}
            streaming={selectedSummary?.activity === "working"}
            emptyMessage={threadError ?? "Select a task to read its Codex transcript."}
            onOpenInCodex={selectedSummary ? () => void openInCodex() : undefined}
            footer={selectedSummary ? (
              <div className="safe-steer">
                <p>{snapshot?.capabilities.sendReason ?? "Open this task in Codex to steer it safely."}</p>
                <button type="button" onClick={() => void openInCodex()}>
                  <ExternalLink size={15} aria-hidden="true" /> Open task
                </button>
              </div>
            ) : undefined}
          />
        </section>
      </SpatialPanel>

      <SpatialPanel id="voice-exchange" active={selection.focus === "voice"}>
        <VoicePlane
          available={voice.availability === "available"}
          unavailableReason={voice.availability === "unavailable" ? voice.reason : undefined}
          projectName={voiceProject?.name ?? (voice.availability === "available" ? "Unmapped rollout" : undefined)}
          threadTitle={voiceSummary?.title ?? (voice.availability === "available" ? voice.source.sourceId : undefined)}
          latestUser={latestVoiceExchange.user ? {
            id: latestVoiceExchange.user.id,
            role: latestVoiceExchange.user.role,
            text: latestVoiceExchange.user.text,
            createdAt: latestVoiceExchange.user.timestampMs,
          } : undefined}
          latestAssistant={latestVoiceExchange.assistant ? {
            id: latestVoiceExchange.assistant.id,
            role: latestVoiceExchange.assistant.role,
            text: latestVoiceExchange.assistant.text,
            createdAt: latestVoiceExchange.assistant.timestampMs,
          } : undefined}
          freshness={voice.availability === "available" ? {
            state: Date.now() - voice.source.modifiedAtMs < 15 * 60_000 ? "persisted" : "stale",
            label: "Recent rollout transcript",
            observedAt: voice.source.modifiedAtMs,
            explanation: "Read-only transcript evidence. It does not prove that voice is active now.",
          } : undefined}
          updatedAt={voice.availability === "available" ? voice.source.modifiedAtMs : undefined}
          onOpenInCodex={voiceSummary ? () => void openInCodex(voiceSummary.id) : undefined}
        />
      </SpatialPanel>

      <SpatialPanel id="voice-source" active={false}>
        <section className="voice-source-card">
          <span>Recent voice source</span>
          <strong>{voiceSummary?.title ?? "Source task unavailable"}</strong>
          <small>{voiceProject?.name ?? "Codex rollout evidence"}</small>
        </section>
      </SpatialPanel>

      {notice ? (
        <button className="control-room__notice" type="button" onClick={() => setNotice(null)}>
          {notice}
        </button>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        query={paletteQuery}
        commands={commands}
        activeCommandId={activeCommandId}
        onQueryChange={(query) => {
          setPaletteQuery(query);
          setActiveCommandId(null);
        }}
        onActiveCommandChange={setActiveCommandId}
        onExecute={executeCommand}
        onClose={() => setPaletteOpen(false)}
      />
    </main>
  );
}

interface SpatialPanelProps {
  id: string;
  active: boolean;
  children: ReactNode;
}

function SpatialPanel({ id, active, children }: SpatialPanelProps) {
  return (
    <div
      className={`spatial-panel ${active ? "spatial-panel--active" : "spatial-panel--ambient"}`}
      aria-hidden={!active}
      inert={!active}
      data-active={active ? "true" : "false"}
      data-visible="false"
      data-panel-id={id}
    >
      {children}
    </div>
  );
}

interface ToolbarProps {
  focus: "overview" | "project" | "voice";
  canFocusProject: boolean;
  canFocusVoice: boolean;
  connection: "connected" | "error" | "connecting";
  localTimeLabel: string;
  refreshing: boolean;
  voiceLabel: string;
  onFocus: (focus: "overview" | "project" | "voice") => void;
  onRefresh: () => void;
  onCommands: () => void;
  onTimeControls: () => void;
}

function Toolbar(props: ToolbarProps) {
  return (
    <header className="control-room__toolbar">
      <div className="control-room__identity">
        <span className="control-room__mark"><Waves size={17} aria-hidden="true" /></span>
        <div><strong>Control Room</strong><span>Codex companion</span></div>
      </div>
      <nav className="focus-switcher" aria-label="Spatial focus">
        <FocusButton active={props.focus === "overview"} label="Overview" shortcut="1" onClick={() => props.onFocus("overview")}><Inbox size={16} /></FocusButton>
        <FocusButton active={props.focus === "project"} label="Task" shortcut="2" disabled={!props.canFocusProject} onClick={() => props.onFocus("project")}><MessageCircle size={16} /></FocusButton>
        <FocusButton active={props.focus === "voice"} label={props.voiceLabel} shortcut="3" disabled={!props.canFocusVoice} onClick={() => props.onFocus("voice")}><Waves size={16} /></FocusButton>
      </nav>
      <div className="toolbar-actions">
        <span className={`connection-pill connection-pill--${props.connection}`}>
          <span />{props.connection === "connected" ? "Codex read-only" : props.connection}
        </span>
        <button className="time-readout" type="button" aria-label={`World time ${props.localTimeLabel}. Open time settings`} onClick={props.onTimeControls}><Clock3 size={14} />{props.localTimeLabel}</button>
        <button type="button" aria-label="Refresh Codex state" onClick={props.onRefresh}><RefreshCw size={16} className={props.refreshing ? "is-spinning" : ""} /></button>
        <button type="button" aria-label="Open command palette" onClick={props.onCommands}><Command size={16} /><kbd>⌘K</kbd></button>
      </div>
    </header>
  );
}

function FocusButton({ active, label, shortcut, children, ...buttonProps }: {
  active: boolean;
  label: string;
  shortcut: string;
  children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={active ? "is-active" : ""} type="button" aria-pressed={active} {...buttonProps}>
      {children}<span>{label}</span><kbd>{shortcut}</kbd>
    </button>
  );
}

function TimeControls({ preferences, onUpdate }: {
  preferences: AppPreferences;
  onUpdate: (patch: Parameters<ControlRoomBridge["updatePreferences"]>[0]) => void;
}) {
  const hour = Math.floor(preferences.time.phaseOverride * 24) % 24;
  const minute = Math.round((preferences.time.phaseOverride * 24 - hour) * 60) % 60;
  const timeValue = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return (
    <aside className="time-controls" aria-label="Environment settings">
      <label>
        <span>Rendering</span>
        <select
          value={preferences.rendering.quality}
          onChange={(event) => onUpdate({ rendering: {
            ...preferences.rendering,
            quality: event.target.value as AppPreferences["rendering"]["quality"],
          } })}
        >
          <option value="auto">Balanced</option>
          <option value="baseline">Detailed</option>
          <option value="remote">Remote display</option>
        </select>
      </label>
      <label>
        <span>Motion</span>
        <select
          value={preferences.rendering.reducedMotion}
          onChange={(event) => onUpdate({ rendering: {
            ...preferences.rendering,
            reducedMotion: event.target.value as AppPreferences["rendering"]["reducedMotion"],
          } })}
        >
          <option value="system">Follow system</option>
          <option value="enabled">Reduced</option>
          <option value="disabled">Full</option>
        </select>
      </label>
      <label>
        <span>Contrast</span>
        <select
          value={preferences.rendering.increasedContrast}
          onChange={(event) => onUpdate({ rendering: {
            ...preferences.rendering,
            increasedContrast: event.target.value as AppPreferences["rendering"]["increasedContrast"],
          } })}
        >
          <option value="system">Follow system</option>
          <option value="enabled">Increased</option>
          <option value="disabled">Standard</option>
        </select>
      </label>
      <label>
        <span>Transparency</span>
        <select
          value={preferences.rendering.reducedTransparency}
          onChange={(event) => onUpdate({ rendering: {
            ...preferences.rendering,
            reducedTransparency: event.target.value as AppPreferences["rendering"]["reducedTransparency"],
          } })}
        >
          <option value="system">Follow system</option>
          <option value="enabled">Reduced</option>
          <option value="disabled">Layered</option>
        </select>
      </label>
      <label>
        <span>World time</span>
        <select
          value={preferences.time.mode}
          onChange={(event) => onUpdate({ time: { ...preferences.time, mode: event.target.value as "automatic" | "static" } })}
        >
          <option value="automatic">Automatic</option>
          <option value="static">Held</option>
        </select>
      </label>
      <label>
        <span>Time zone</span>
        <select
          value={preferences.time.timezone}
          onChange={(event) => onUpdate({ time: { ...preferences.time, timezone: event.target.value } })}
        >
          {TIMEZONES.map((timezone) => <option key={timezone} value={timezone}>{timezone}</option>)}
        </select>
      </label>
      {preferences.time.mode === "static" ? (
        <label>
          <span>Held at</span>
          <input
            type="time"
            value={timeValue}
            onChange={(event) => {
              const [nextHour, nextMinute] = event.target.value.split(":").map(Number);
              onUpdate({ time: {
                ...preferences.time,
                phaseOverride: ((nextHour * 60 + nextMinute) / 1_440) % 1,
              } });
            }}
          />
        </label>
      ) : null}
    </aside>
  );
}

function findThreadSummary(
  projects: readonly ProjectView[],
  threadId: string | null,
): ThreadSummary | null {
  if (!threadId) return null;
  for (const project of projects) {
    const thread = project.threads.find((candidate) => candidate.id === threadId);
    if (thread) return thread;
  }
  return null;
}

function qualityForPreference(
  preference: AppPreferences["rendering"]["quality"],
): WorldQualityName {
  if (preference === "remote") return "remote";
  if (preference === "baseline") return "high";
  return "balanced";
}

function accessibilityOverride(
  preference: AppPreferences["rendering"]["reducedMotion"],
): boolean | undefined {
  return preference === "system" ? undefined : preference === "enabled";
}

type ThemeProperties = CSSProperties & Record<`--${string}`, string>;

function cycleTheme(daylight: number, twilight: number): ThemeProperties {
  const warmBlend = Math.min(0.22, twilight * 0.22);
  const color = (night: string, day: string, dusk: string) =>
    mixHex(mixHex(night, day, daylight), dusk, warmBlend);
  const alpha = (night: number, day: number) => night + (day - night) * daylight;
  return {
    "--ink": color("#e9f0eb", "#20302a", "#f2eee3"),
    "--muted": color("#a8b6ad", "#4c6258", "#c2b7a8"),
    "--faint": color("#84948a", "#435d51", "#a89b8c"),
    "--accent": color("#a7cfa4", "#286849", "#bdd79f"),
    "--warm": color("#d9aa68", "#8a5427", "#e7aa6a"),
    "--danger": color("#e99282", "#8d352f", "#e58e7d"),
    "--focus-ring": color("#d4e9ba", "#205b44", "#ead4a7"),
    "--panel": rgba(color("#0e1918", "#f4f6eb", "#1a1e1b"), alpha(0.9, 0.93)),
    "--panel-deep": rgba(color("#0a1312", "#eff2e8", "#141716"), alpha(0.96, 0.98)),
    "--panel-raised": rgba(color("#1e2d29", "#fffef7", "#31322a"), alpha(0.86, 0.91)),
    "--panel-soft": rgba(color("#e2ebe2", "#1d4334", "#f6ecd7"), alpha(0.075, 0.06)),
    "--line": rgba(color("#e2ece3", "#1d3e31", "#f6ecd7"), alpha(0.13, 0.15)),
    "--line-strong": rgba(color("#e2ece3", "#1d3e31", "#f6ecd7"), alpha(0.24, 0.28)),
    "--shadow": rgba(color("#010707", "#223228", "#080a0a"), alpha(0.56, 0.27)),
  };
}

function mixHex(from: string, to: string, amount: number): string {
  const left = parseHex(from);
  const right = parseHex(to);
  const mixed = left.map((value, index) =>
    Math.round(value + ((right[index] ?? value) - value) * Math.min(1, Math.max(0, amount))),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function parseHex(value: string): [number, number, number] {
  return [
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
  ];
}

function rgba(hex: string, alpha: number): string {
  const [red, green, blue] = parseHex(hex);
  return `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
}

function voiceExchange(messages: readonly {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestampMs: number;
}[]) {
  let userIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      userIndex = index;
      break;
    }
  }
  if (userIndex < 0) {
    return {
      user: undefined,
      assistant: [...messages].reverse().find((message) => message.role === "assistant"),
    };
  }
  return {
    user: messages[userIndex],
    assistant: messages.slice(userIndex + 1).reverse().find((message) => message.role === "assistant"),
  };
}

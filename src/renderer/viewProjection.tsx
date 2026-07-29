import { useState, type CSSProperties, type ReactNode } from "react";

import type {
  ActivityTimelineItem,
  ProjectBayGroup,
  SessionAction,
  SessionTranscriptEntry,
  SettingsDoctorCheck,
  SteeringComposerProps,
} from "./components";
import { formatRelativeTime } from "./components/format";
import {
  selectSessionTranscript,
  selectSubagents,
  type CodexHookSessionSnapshot,
  type LiveRoomProjectView,
  type LiveRoomSessionView,
  type LiveRoomState,
  type SessionEvent,
} from "./state";
import type {
  WorldModel,
  WorldProjectSite,
  WorldQualityName,
  WorldSessionInstrument,
} from "./world";
import type {
  AppPreferences,
  CodexDoctorReport,
  CodexThread,
  ControlRoomSnapshot,
  HookRelaySnapshot,
  HookSessionView,
  OwnedPendingRequestView,
  OwnedRequestAllowedDecision,
  SessionCapabilityMatrix,
  ThreadStatusKind,
  VoiceEvidenceMessage,
  VoiceEvidenceSnapshot,
} from "../shared";

const MAX_PROJECT_BAYS = 10;
const MAX_SESSIONS_PER_BAY = 8;
const MAX_SUBAGENTS_PER_SESSION = 6;
const SUPPORTED_HOOK_EVENT_COUNT = 11;

export function mapHookSessions(
  hooks: readonly HookSessionView[],
  threads: readonly CodexThread[],
  capabilities: Readonly<Record<string, SessionCapabilityMatrix>>,
): CodexHookSessionSnapshot[] {
  return hooks.map((hook) => {
    const thread = threads.find((candidate) =>
      candidate.id === hook.sessionId && (candidate.sessionId ?? candidate.id) === hook.sessionId,
    );
    const providerSessionId = thread?.id ?? hook.sessionId;
    const capability = thread ? capabilities[thread.id] : undefined;
    return {
      providerSessionId,
      title: thread?.name ?? thread?.preview ?? `Codex session ${shortId(hook.sessionId)}`,
      cwd: thread?.cwd ?? null,
      gitOrigin: thread?.gitInfo?.originUrl ?? null,
      lifecycle: hookLifecycle(hook),
      resumableProviderId: capability?.followUpHere.enabled ? providerSessionId : null,
      events: hook.recentEvents.map((event) => event.toolName ? {
        id: event.id,
        kind: "tool" as const,
        turnId: event.turnId,
        occurredAt: event.observedAt,
        toolKind: event.toolName,
        label: event.late ? `${event.label} · late evidence` : event.label,
        status: event.eventName === "PreToolUse" ? "started" as const : event.eventName === "PostToolUse" ? "completed" as const : "unknown" as const,
      } : {
        id: event.id,
        kind: "status" as const,
        turnId: event.turnId,
        occurredAt: event.observedAt,
        status: event.eventName,
        label: event.late ? `${event.label} · late evidence` : event.label,
      }),
      pendingActions: livePendingActions(hook, hook.sessionId).map((action) => ({
        id: action.id,
        kind: "approval" as const,
        turnId: action.turnId,
        title: `${action.toolName} permission`,
        detail: action.inputSummary,
        responseHandle: action.allowEligible && hook.provenance.controlEligible ? action.id : null,
      })),
      subagents: hook.subagents.map((subagent) => ({
        providerSessionId: subagent.agentId,
        title: subagent.agentType ? `${subagent.agentType} agent` : `Agent ${shortId(subagent.agentId)}`,
        lifecycle: subagent.lifecycle === "working"
          ? { kind: "working" as const, activity: "other" as const, label: "Subagent working", turnId: subagent.turnId }
          : { kind: "completed" as const, turnId: subagent.turnId },
      })),
    };
  });
}

function hookLifecycle(hook: HookSessionView): CodexHookSessionSnapshot["lifecycle"] {
  if (!hook.provenance.fresh) return { kind: "unknown", reason: "Hook evidence is stale." };
  const pendingActions = livePendingActions(hook, hook.sessionId);
  if (pendingActions.length) {
    return { kind: "waiting", reason: `${pendingActions[0].toolName} needs an explicit decision.`, turnId: hook.activeTurnId };
  }
  if (hook.lifecycle === "working") {
    const latest = hook.recentEvents.at(-1);
    return {
      kind: "working",
      activity: activityFromTool(latest?.toolName),
      label: latest?.label ?? hook.lastEvent,
      turnId: hook.activeTurnId,
    };
  }
  if (hook.lifecycle === "ended") return { kind: "completed", turnId: hook.lastStoppedTurnId };
  return { kind: "idle", turnId: hook.lastStoppedTurnId };
}

function activityFromTool(toolName: string | null | undefined): "thinking" | "reading" | "editing" | "running" | "searching" | "other" {
  const value = toolName?.toLowerCase() ?? "";
  if (value.includes("read") || value.includes("view")) return "reading";
  if (value.includes("write") || value.includes("edit") || value.includes("patch")) return "editing";
  if (value.includes("search") || value.includes("find")) return "searching";
  if (value.includes("exec") || value.includes("shell") || value.includes("command")) return "running";
  return "other";
}

export function boundProjectBays(
  projects: readonly LiveRoomProjectView[],
  selectedProjectId: string | null,
  selectedSessionId: string | null,
): LiveRoomProjectView[] {
  const ranked = [...projects].sort((left, right) => {
    const leftSelected = left.id === selectedProjectId ? 1 : 0;
    const rightSelected = right.id === selectedProjectId ? 1 : 0;
    const leftPriority = projectPriority(left);
    const rightPriority = projectPriority(right);
    return rightSelected - leftSelected ||
      rightPriority.stateRank - leftPriority.stateRank ||
      rightPriority.relevantUpdatedAt - leftPriority.relevantUpdatedAt ||
      left.name.localeCompare(right.name);
  }).slice(0, MAX_PROJECT_BAYS);
  return ranked.map((project) => {
    const sessions = [...project.sessions].sort((left, right) => {
      const leftSelected = left.id === selectedSessionId ? 1 : 0;
      const rightSelected = right.id === selectedSessionId ? 1 : 0;
      return rightSelected - leftSelected ||
        sessionStateRank(right) - sessionStateRank(left) ||
        right.updatedAt - left.updatedAt ||
        left.id.localeCompare(right.id);
    }).slice(0, MAX_SESSIONS_PER_BAY);
    return { ...project, sessions };
  });
}

function projectPriority(project: LiveRoomProjectView): { stateRank: number; relevantUpdatedAt: number } {
  const stateRank = Math.max(0, ...project.sessions.map(sessionStateRank));
  return {
    stateRank,
    relevantUpdatedAt: Math.max(0, ...project.sessions
      .filter((session) => sessionStateRank(session) === stateRank)
      .map((session) => session.updatedAt)),
  };
}

export function sessionStateRank(session: LiveRoomSessionView): number {
  const status = sessionStatus(session);
  if (status === "needs-you") return 4;
  if (status === "failed") return 3;
  if (status === "working") return 2;
  if (status === "quiet") return 1;
  return 0;
}

export function projectToBay(
  project: LiveRoomProjectView,
  hooksByProviderId: ReadonlyMap<string, HookSessionView>,
): ProjectBayGroup {
  const attention = project.sessions.filter((session) => session.attention.kind !== "none").length;
  const working = project.sessions.filter((session) => session.lifecycle.kind === "working").length;
  return {
    id: project.id,
    name: project.name,
    path: project.path ?? undefined,
    summary: [attention ? `${attention} need you` : null, working ? `${working} working` : null].filter(Boolean).join(" · ") || "Quiet",
    sessions: project.sessions.map((session) => ({
      id: session.id,
      title: session.title,
      state: sessionStatus(session),
      stateLabel: sessionStateLabel(session),
      reason: sessionReason(session, hooksByProviderId.get(session.providerSessionId)),
      updatedLabel: formatRelativeTime(session.updatedAt),
      sourceLabel: freshnessLabel(session),
      partial: session.freshness.kind === "stale" || session.freshness.kind === "error",
    })),
  };
}

export function buildWorldModel(
  room: LiveRoomState,
  projects: readonly LiveRoomProjectView[],
  selectedProjectId: string | null,
  selectedSessionId: string | null,
  snapshot: ControlRoomSnapshot | null,
  voice: VoiceEvidenceSnapshot,
  hooksByProviderId: ReadonlyMap<string, HookSessionView>,
): WorldModel {
  const ownedThreadId = snapshot?.ownedTurn?.state === "active" ? snapshot.ownedTurn.threadId : null;
  const sites: WorldProjectSite[] = projects.map((project) => {
    const rootSessions = project.sessions.slice(0, MAX_SESSIONS_PER_BAY);
    const instruments = rootSessions.flatMap((session) => [
      sessionToWorld(session, selectedSessionId, ownedThreadId, hooksByProviderId.get(session.providerSessionId)),
      ...selectSubagents(room, session.id).slice(0, MAX_SUBAGENTS_PER_SESSION)
        .map((child) => sessionToWorld(child, selectedSessionId, ownedThreadId, hooksByProviderId.get(child.providerSessionId))),
    ]);
    const statuses = rootSessions.map(sessionStatus);
    return {
      projectId: project.id,
      status: worstStatus(statuses),
      needsYouCount: statuses.filter((status) => status === "needs-you").length,
      workingCount: statuses.filter((status) => status === "working").length,
      failedCount: statuses.filter((status) => status === "failed").length,
      unavailableCount: statuses.filter((status) => status === "unavailable").length,
      sessions: instruments,
    };
  });
  const voiceProjectId = voice.availability === "available"
    ? projects.find((project) => project.sessions.some((session) => session.providerSessionId === voice.source.threadId))?.id ?? null
    : null;
  return {
    revision: `${snapshot?.observedAt ?? 0}:${room.now}:${selectedSessionId ?? "none"}`,
    selectedProjectId,
    voiceProjectId,
    sites,
  };
}

function sessionToWorld(
  session: LiveRoomSessionView,
  selectedSessionId: string | null,
  ownedThreadId: string | null,
  hook?: HookSessionView,
): WorldSessionInstrument {
  const pendingHookAction = hook ? livePendingActions(hook, session.providerSessionId)[0] : undefined;
  return {
    sessionId: session.id,
    projectId: session.projectId,
    parentSessionId: session.parentSessionId,
    title: session.title,
    shortLabel: shortId(session.providerSessionId),
    lifecycle: session.lifecycle.kind,
    lifecycleLabel: sessionStateLabel(session),
    lifecycleReason: sessionReason(session, hook),
    status: sessionStatus(session),
    attentionKind: pendingHookAction ? "pending-action" : session.attention.kind,
    attentionReason: pendingHookAction
      ? `${pendingHookAction.toolName} needs an explicit decision.`
      : session.attention.kind === "none" ? null : session.attention.reason,
    freshness: exactLiveLifecycle(session) ? "fresh" : session.lifecycle.kind === "unknown" ? "persisted" : session.freshness.kind,
    freshnessReason: session.freshness.reason,
    selected: session.id === selectedSessionId,
    owned: session.providerSessionId === ownedThreadId,
  };
}

export function transcriptToEntries(events: ReturnType<typeof selectSessionTranscript>): SessionTranscriptEntry[] {
  return events.map((event, index) => ({
    id: event.id,
    kind: "message",
    role: event.role,
    authorLabel: event.role === "user" ? "You" : event.role === "assistant" ? "Codex" : "System",
    content: <p className="live-room__message-text">{event.text}</p>,
    timestampLabel: event.occurredAt ? formatRelativeTime(event.occurredAt) : undefined,
    timestampDateTime: event.occurredAt ? new Date(event.occurredAt).toISOString() : undefined,
    streaming: event.streaming,
    scrollAnchor: index === events.length - 1,
  }));
}

export function eventsToTimeline(events: readonly SessionEvent[], working: boolean): ActivityTimelineItem[] {
  return events.slice(-24).map((event, index, list) => {
    const last = index === list.length - 1;
    const occurredAt = event.occurredAt ?? event.provenance.observedAt;
    if (event.kind === "transcript") return {
      id: event.id,
      label: event.role === "user" ? "Prompt received" : event.role === "assistant" ? "Codex response" : "System note",
      state: working && last ? "current" : "complete",
      stateLabel: event.streaming ? "Updating" : "Observed",
      summary: compactText(event.text, 84),
      timestampLabel: formatRelativeTime(occurredAt),
      timestampDateTime: new Date(occurredAt).toISOString(),
      messageId: event.id,
    };
    if (event.kind === "tool") return {
      id: event.id,
      label: event.label,
      state: event.status === "failed" ? "failed" : event.status === "started" ? "current" : event.status === "completed" ? "complete" : "unknown",
      stateLabel: event.status,
      summary: event.toolKind,
      timestampLabel: formatRelativeTime(occurredAt),
      timestampDateTime: new Date(occurredAt).toISOString(),
    };
    if (event.kind === "subagent") return {
      id: event.id,
      label: "Linked subagent",
      state: event.status === "working" ? "current" : "complete",
      stateLabel: event.status,
      summary: shortId(event.childSessionId),
      timestampLabel: formatRelativeTime(occurredAt),
      timestampDateTime: new Date(occurredAt).toISOString(),
    };
    return {
      id: event.id,
      label: event.label,
      state: event.status === "failed" ? "failed" : event.status === "waiting" ? "waiting" : working && last ? "current" : "complete",
      stateLabel: event.status,
      timestampLabel: formatRelativeTime(occurredAt),
      timestampDateTime: new Date(occurredAt).toISOString(),
    };
  });
}

export function hookPermissionActions(
  hook: HookSessionView,
  targetProviderId: string,
  decide: (id: string, decision: "allow" | "deny") => Promise<void>,
): SessionAction[] {
  return livePendingActions(hook, targetProviderId).flatMap((action) => [
    ...(action.allowEligible ? [{
      id: `${action.id}:allow`,
      label: `Allow ${action.toolName}`,
      variant: "primary" as const,
      onInvoke: () => void decide(action.id, "allow"),
    }] : []),
    {
      id: `${action.id}:deny`,
      label: "Deny",
      variant: "danger" as const,
      onInvoke: () => void decide(action.id, "deny"),
    },
  ]);
}

export function ownedRequestActions(
  requests: readonly OwnedPendingRequestView[],
  session: LiveRoomSessionView | null,
  ownedTurn: HookRelaySnapshot["ownedTurn"],
  answer: (request: OwnedPendingRequestView, decision: OwnedRequestAllowedDecision, userAnswers?: Record<string, string[]>) => Promise<void>,
): SessionAction[] {
  if (!ownedTransportObligationMatches(session, ownedTurn)) return [];
  return requests.flatMap((request) => {
    if (request.status !== "pending" || !request.answerable) return [];
    const actions: SessionAction[] = [];
    if (
      request.kind === "commandApproval" &&
      request.securityContextComplete &&
      request.allowedDecisions.includes("accept")
    ) {
      actions.push({
        id: `${request.requestId}:accept`,
        label: "Accept once",
        variant: "primary",
        onInvoke: () => void answer(request, "accept"),
      });
    }
    if (
      request.kind === "permissionsApproval" &&
      request.securityContextComplete &&
      request.allowedDecisions.includes("grantTurn")
    ) {
      actions.push({
        id: `${request.requestId}:grant-turn`,
        label: "Grant for this turn",
        variant: "primary",
        onInvoke: () => void answer(request, "grantTurn"),
      });
    }
    const negative = request.kind === "permissionsApproval" && request.allowedDecisions.includes("deny")
      ? "deny"
      : request.allowedDecisions.includes("decline")
      ? "decline"
      : request.allowedDecisions.includes("cancel") ? "cancel" : null;
    if (negative) {
      actions.push({
        id: `${request.requestId}:${negative}`,
        label: negative === "cancel" ? "Cancel request" : negative === "deny" ? "Deny permissions" : request.kind === "mcpElicitation" ? "Decline request" : "Decline",
        variant: "danger",
        onInvoke: () => void answer(request, negative),
      });
    }
    return actions;
  });
}

export function ownedRequestsForSession(
  requests: readonly OwnedPendingRequestView[],
  session: LiveRoomSessionView | null,
  ownedTurn: HookRelaySnapshot["ownedTurn"],
): OwnedPendingRequestView[] {
  if (!ownedTransportObligationMatches(session, ownedTurn)) return [];
  return requests.filter((request) => request.threadId === ownedTurn.threadId && request.turnId === ownedTurn.turnId);
}

function ownedTransportObligationMatches(
  session: LiveRoomSessionView | null,
  ownedTurn: HookRelaySnapshot["ownedTurn"],
): ownedTurn is NonNullable<HookRelaySnapshot["ownedTurn"]> {
  return Boolean(
    session &&
    ownedTurn &&
    ownedTurn.threadId === session.providerSessionId &&
    (ownedTurn.state === "active" || ownedTurn.transportActive),
  );
}

export function requestEvidence(
  hook: HookSessionView | null,
  targetProviderId: string,
  ownedRequests: readonly OwnedPendingRequestView[],
  answerOwned: (request: OwnedPendingRequestView, decision: OwnedRequestAllowedDecision, userAnswers?: Record<string, string[]>) => Promise<void>,
): ReactNode | undefined {
  const ambient = hook ? livePendingActions(hook, targetProviderId) : [];
  if (!ambient.length && !ownedRequests.length) return undefined;
  return (
    <div className="live-room__request-evidence">
      <p>Nothing is answered without your explicit action.</p>
      {ambient.map((action) => (
        <section key={action.id} data-complete={action.allowEligible ? "true" : "false"}>
          <strong>{action.toolName} permission request</strong>
          <dl>
            <div><dt>Requested input</dt><dd>{action.inputSummary}</dd></div>
            <div><dt>Working directory</dt><dd>{action.cwd ?? "Not supplied"}</dd></div>
            <div><dt>Evidence</dt><dd>{action.allowEligible ? "Exact input is complete and the current hook revision is control-eligible." : "Exact input, working directory, or trusted hook revision is incomplete. No Allow action is offered."}</dd></div>
          </dl>
        </section>
      ))}
      {ownedRequests.map((request) => (
        <section key={request.requestId}>
          <strong>{ownedRequestTitle(request.kind)}</strong>
          {ownedRequestDetails(request)}
          {request.presentation.kind === "user-input" && request.answerable && request.allowedDecisions.includes("submit") ? (
            <OwnedUserInputForm presentation={request.presentation} onSubmit={(answers) => void answerOwned(request, "submit", answers)} />
          ) : request.presentation.kind === "user-input" ? (
            <p>This owned question is unavailable here and will fail closed. No answer is sent.</p>
          ) : null}
        </section>
      ))}
    </div>
  );
}

function OwnedUserInputForm({
  presentation,
  onSubmit,
}: {
  presentation: Extract<OwnedPendingRequestView["presentation"], { kind: "user-input" }>;
  onSubmit: (answers: Record<string, string[]>) => void;
}) {
  const questions = presentation.questions;
  const [values, setValues] = useState<Record<string, string>>({});
  const [otherValues, setOtherValues] = useState<Record<string, string>>({});
  const answerFor = (question: (typeof questions)[number]) =>
    values[question.id] === "__other__" ? otherValues[question.id] ?? "" : values[question.id] ?? "";
  const complete = questions.length > 0 && questions.every((question) => answerFor(question).trim().length > 0);
  return (
    <form className="live-room__request-questions" onSubmit={(event) => {
      event.preventDefault();
      if (!complete) return;
      onSubmit(Object.fromEntries(questions.map((question) => [question.id, [answerFor(question).trim()]])));
    }}>
      {questions.map((question) => (
        <label key={question.id}>
          <span>{question.header || question.question}</span>
          <small>{question.question}</small>
          {question.options?.length ? (
            <select required value={values[question.id] ?? ""} onChange={(event) => setValues((current) => ({ ...current, [question.id]: event.target.value }))}>
              <option value="">Choose one</option>
              {question.options.map((option) => <option key={option.label} value={option.label}>{option.label} · {option.description}</option>)}
              {question.isOther ? <option value="__other__">Other</option> : null}
            </select>
          ) : (
            <input
              required
              type={question.isSecret ? "password" : "text"}
              maxLength={4_000}
              value={values[question.id] ?? ""}
              onChange={(event) => setValues((current) => ({ ...current, [question.id]: event.target.value }))}
            />
          )}
          {question.options?.length && question.isOther && values[question.id] === "__other__" ? (
            <input
              required
              aria-label={`${question.header || question.question} other answer`}
              type={question.isSecret ? "password" : "text"}
              maxLength={4_000}
              value={otherValues[question.id] ?? ""}
              onChange={(event) => setOtherValues((current) => ({ ...current, [question.id]: event.target.value }))}
            />
          ) : null}
        </label>
      ))}
      <button type="submit" disabled={!complete}>Submit exact answers</button>
    </form>
  );
}

function ownedRequestTitle(kind: OwnedPendingRequestView["kind"]): string {
  if (kind === "commandApproval") return "Command approval request";
  if (kind === "fileChangeApproval") return "File change approval request";
  if (kind === "permissionsApproval") return "Permission scope request";
  if (kind === "userInput") return "Codex question";
  return "MCP elicitation request";
}

function ownedRequestDetails(request: OwnedPendingRequestView): ReactNode {
  const presentation = request.presentation;
  const fields: Array<[label: string, value: unknown]> = presentation.kind === "command"
    ? [
        ["Command", presentation.command],
        ["Working directory", presentation.cwd],
        ["Reason", presentation.reason],
        ["Environment", presentation.environmentId],
        ["Approval ID", presentation.approvalId],
        ["Network context", presentation.networkApprovalContext],
        ["Command actions", presentation.commandActions],
        ["Additional permissions", presentation.additionalPermissions],
        ["Exec policy amendment", presentation.proposedExecpolicyAmendment],
        ["Network policy amendments", presentation.proposedNetworkPolicyAmendments],
      ]
    : presentation.kind === "file-change"
      ? [["Reason", presentation.reason], ["Grant root", presentation.grantRoot]]
      : presentation.kind === "permissions"
        ? [["Working directory", presentation.cwd], ["Reason", presentation.reason], ["Environment", presentation.environmentId], ["Requested permissions", presentation.permissions]]
        : presentation.kind === "user-input"
          ? [["Questions", presentation.questions], ["Auto-resolution window", presentation.autoResolutionMs]]
          : presentation.kind === "mcp-elicitation"
            ? [["Server", presentation.serverName], ["Mode", presentation.mode], ["Message", presentation.message], ["URL", presentation.url]]
            : [["Details", presentation.reason]];
  const visibleFields = fields.filter(([, value]) => value !== undefined && value !== null);
  visibleFields.push(["Control", request.answerabilityReason]);
  return (
    <dl>
      {visibleFields.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{formatRequestValue(value)}</dd></div>
      ))}
    </dl>
  );
}

function formatRequestValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try { return JSON.stringify(value); } catch { return "Details unavailable"; }
}

export function steeringForSession(input: {
  session: LiveRoomSessionView;
  capability: SessionCapabilityMatrix | null;
  ownedTurn: HookRelaySnapshot["ownedTurn"];
  value: string;
  sending: boolean;
  error: string | null;
  takeoverConfirmed: boolean;
  onValueChange: (value: string) => void;
  onTakeoverConfirmed: (value: boolean) => void;
  onOwned: (value: string) => void;
  onTakeover: (value: string) => void;
}): SteeringComposerProps {
  const common = { targetLabel: input.session.title };
  if (input.capability?.steerOwnedTurn.enabled && input.ownedTurn?.state === "active" && input.ownedTurn.threadId === input.session.providerSessionId) {
    return { ...common, capability: "owned", value: input.value, sending: input.sending, error: input.error, onValueChange: input.onValueChange, onSubmit: input.onOwned };
  }
  if (input.capability?.followUpHere.enabled) {
    return {
      ...common,
      capability: "takeover",
      value: input.value,
      sending: input.sending,
      error: input.error,
      desktopClosedAndTaskStopped: input.takeoverConfirmed,
      onDesktopClosedAndTaskStoppedChange: input.onTakeoverConfirmed,
      onValueChange: input.onValueChange,
      onTakeoverAndContinue: input.onTakeover,
      takeoverReason: input.capability.followUpHere.reason,
    };
  }
  return {
    ...common,
    capability: "view-only",
    reason: input.capability?.steerOwnedTurn.reason ?? "Ambient Codex Desktop tasks remain view-only. A resumable ID is not a writer lease.",
  };
}

export function doctorChecks(doctor: CodexDoctorReport | null): SettingsDoctorCheck[] {
  if (!doctor) return [];
  const repairableHooks = doctor.localConfig.state === "not-installed" ||
    Boolean(doctor.localConfig.missingEvents.length || doctor.localConfig.modifiedEvents.length || doctor.localConfig.duplicateEvents.length);
  const hooksReady = doctor.localConfig.state === "installed" &&
    !doctor.localConfig.error &&
    !doctor.localConfig.missingEvents.length &&
    !doctor.localConfig.modifiedEvents.length &&
    !doctor.localConfig.duplicateEvents.length;
  const trustedCoverage = new Set(doctor.runtime.trustedEvents).size >= SUPPORTED_HOOK_EVENT_COUNT;
  const trustReady = doctor.runtime.state === "available" &&
    doctor.runtime.allScopesTrusted &&
    trustedCoverage &&
    !doctor.runtime.untrustedEvents.length &&
    !doctor.runtime.errors.length;
  return [
    {
      id: "hooks",
      label: "Codex hooks",
      state: hooksReady ? "ready" : doctor.localConfig.state === "invalid" ? "failed" : "attention",
      stateLabel: hooksReady ? "Installed" : doctor.localConfig.error ? "Incompatible" : doctor.localConfig.state,
      summary: hooksReady
        ? "All supported Control Room events are present."
        : doctor.localConfig.error
          ? "Codex rejected preserved configuration outside Control Room's tagged entries. Review it manually."
          : "Install or repair only the tagged Control Room entries.",
      detail: doctor.localConfig.error ?? ([...doctor.localConfig.missingEvents, ...doctor.localConfig.modifiedEvents].join(", ") || undefined),
      actionLabel: hooksReady || !repairableHooks ? undefined : doctor.localConfig.state === "not-installed" ? "Install hooks" : "Repair hooks",
    },
    {
      id: "trust",
      label: "Codex trust",
      state: trustReady ? "ready" : doctor.runtime.state === "error" || doctor.runtime.errors.length ? "failed" : "attention",
      stateLabel: trustReady ? "Reviewed" : "Needs review",
      summary: trustReady ? "Codex reports the installed hooks as trusted for sampled projects." : "Review the hook hashes in Codex. Control Room does not trust them for you.",
      detail: doctor.runtime.untrustedEvents.length
        ? `${doctor.runtime.untrustedEvents.length} events are untrusted.`
        : doctor.runtime.errors[0] ?? (!trustedCoverage ? `${new Set(doctor.runtime.trustedEvents).size} of ${SUPPORTED_HOOK_EVENT_COUNT} supported events were verified.` : doctor.runtime.warnings[0]),
      actionLabel: trustReady ? undefined : "Show guidance",
    },
    {
      id: "relay",
      label: "Local hook relay",
      state: doctor.relay.state === "listening" ? "ready" : "failed",
      stateLabel: doctor.relay.state,
      summary: doctor.relay.state === "listening" ? "The in-app, user-only relay is listening." : "Hook events cannot currently reach this running app.",
      detail: doctor.relay.error ?? undefined,
      actionLabel: doctor.relay.state === "listening" ? undefined : "Restart guidance",
    },
    {
      id: "discovery",
      label: "Task discovery",
      state: doctor.discovery.truncated ? "attention" : doctor.discovery.observedAt ? "ready" : "unknown",
      stateLabel: doctor.discovery.truncated ? "Partial" : `${doctor.discovery.loadedThreads} loaded`,
      summary: doctor.discovery.truncated ? `Discovery reached its ${doctor.discovery.ceiling} task ceiling.` : "Codex task identity and transcript remain authoritative.",
      detail: doctor.discovery.sourceKinds.join(", "),
    },
  ];
}

export function doctorStatement(doctor: CodexDoctorReport | null): string {
  if (!doctor) return "Checking the local Codex integration.";
  if (doctor.overall === "ready") return "Monitoring is ready for newly observed Codex sessions.";
  if (doctor.overall === "unavailable") return "The Codex integration is unavailable.";
  return "Monitoring needs one or more explicit setup actions.";
}

export function newestHookSessions(
  refreshed: readonly HookSessionView[],
  refreshedObservedAt: number,
  pushed: readonly HookSessionView[],
  pushedObservedAt: number,
): HookSessionView[] {
  return [...(pushedObservedAt >= refreshedObservedAt ? pushed : refreshed)];
}

export function newestOwnedRequestList(
  refreshed: readonly OwnedPendingRequestView[],
  refreshedObservedAt: number,
  pushed: readonly OwnedPendingRequestView[],
  pushedObservedAt: number,
): OwnedPendingRequestView[] {
  return [...(pushedObservedAt >= refreshedObservedAt ? pushed : refreshed)];
}

export function newestOwnedTurn(
  refreshed: HookRelaySnapshot["ownedTurn"],
  refreshedObservedAt: number,
  pushed: HookRelaySnapshot["ownedTurn"],
  pushedObservedAt: number,
): HookRelaySnapshot["ownedTurn"] {
  return pushedObservedAt > refreshedObservedAt ? pushed : refreshed;
}

function livePendingActions(hook: HookSessionView, targetProviderId: string, now = Date.now()) {
  if (!hook.provenance.fresh || hook.provenance.freshUntil <= now) return [];
  return hook.pendingActions.filter((action) =>
    action.expiresAt > now && (action.agentId ?? action.sessionId) === targetProviderId,
  );
}

export function findHookForSession(session: LiveRoomSessionView, threads: readonly CodexThread[], hooks: readonly HookSessionView[]): HookSessionView | null {
  if (session.parentSessionId) {
    return hooks.find((hook) =>
      hook.subagents.some((subagent) => subagent.agentId === session.providerSessionId) ||
      hook.pendingActions.some((action) => action.agentId === session.providerSessionId),
    ) ?? null;
  }
  const thread = threads.find((candidate) => candidate.id === session.providerSessionId);
  if (thread && (thread.sessionId ?? thread.id) !== thread.id) return null;
  return hooks.find((hook) => hook.sessionId === session.providerSessionId) ?? null;
}

export function findThreadAndProject(projects: readonly LiveRoomProjectView[], providerId: string | null): { project: LiveRoomProjectView; session: LiveRoomSessionView } | null {
  if (!providerId) return null;
  for (const project of projects) {
    const session = project.sessions.find((candidate) => candidate.providerSessionId === providerId);
    if (session) return { project, session };
  }
  return null;
}

export function sourceIndicator(session: LiveRoomSessionView) {
  const authority = exactLiveLifecycle(session) ? "live" as const
    : session.freshness.kind === "persisted" ? "persisted" as const
      : session.freshness.kind === "stale" ? "stale" as const
        : session.freshness.kind === "fresh" ? "persisted" as const : "unavailable" as const;
  return { authority, label: freshnessLabel(session), detail: session.freshness.reason, observedLabel: session.freshness.observedAt ? formatRelativeTime(session.freshness.observedAt) : undefined };
}

function sessionStatus(session: LiveRoomSessionView): ThreadStatusKind {
  if (session.attention.kind !== "none") return "needs-you";
  if (session.lifecycle.kind === "unknown") return "unavailable";
  if (session.lifecycle.kind === "failed") return "failed";
  if (session.lifecycle.kind === "working" || session.lifecycle.kind === "waiting") return "working";
  if (session.freshness.kind === "unavailable" || session.freshness.kind === "error") return "unavailable";
  return "quiet";
}

function worstStatus(statuses: readonly ThreadStatusKind[]): ThreadStatusKind {
  for (const status of ["needs-you", "failed", "working", "unavailable", "quiet"] as const) {
    if (statuses.includes(status)) return status;
  }
  return "quiet";
}

export function sessionStateLabel(session: LiveRoomSessionView): string {
  if (session.attention.kind !== "none") return "Needs you";
  const labels: Record<LiveRoomSessionView["lifecycle"]["kind"], string> = {
    unknown: "Persisted · lifecycle unknown",
    working: "Working",
    waiting: "Waiting",
    idle: "Idle",
    completed: "Complete",
    interrupted: "Interrupted",
    failed: "Failed",
  };
  return labels[session.lifecycle.kind];
}

export function sessionReason(session: LiveRoomSessionView, hook?: HookSessionView | null): string {
  const pendingAction = hook ? livePendingActions(hook, session.providerSessionId)[0] : undefined;
  if (pendingAction) return `${pendingAction.toolName} needs an explicit decision.`;
  if (hook?.lifecycle === "working" && hook.recentEvents.at(-1)) return hook.recentEvents.at(-1)?.label ?? "Working";
  if (session.attention.kind !== "none") return session.attention.reason;
  if (session.lifecycle.kind === "working") return session.lifecycle.label ?? session.lifecycle.activity;
  if ("reason" in session.lifecycle) return session.lifecycle.reason;
  return session.freshness.reason;
}

export function lifecycleDetail(session: LiveRoomSessionView, hook?: HookSessionView | null): string {
  return `${sessionStateLabel(session)}. ${sessionReason(session, hook)}`;
}

export function hookSessionsByProvider(
  threads: readonly CodexThread[],
  hooks: readonly HookSessionView[],
): ReadonlyMap<string, HookSessionView> {
  const result = new Map<string, HookSessionView>();
  for (const hook of hooks) {
    const exactRoot = threads.find((thread) =>
      thread.id === hook.sessionId && (thread.sessionId ?? thread.id) === hook.sessionId,
    );
    result.set(exactRoot?.id ?? hook.sessionId, hook);
    for (const subagent of hook.subagents) result.set(subagent.agentId, hook);
    for (const action of hook.pendingActions) {
      if (action.agentId) result.set(action.agentId, hook);
    }
  }
  return result;
}

function freshnessLabel(session: LiveRoomSessionView): string {
  if (exactLiveLifecycle(session)) return "Live local evidence";
  if (session.lifecycle.kind === "unknown") return "Persisted identity · lifecycle unknown";
  if (session.freshness.kind === "fresh") return "Current persisted evidence";
  if (session.freshness.kind === "persisted") return "Persisted Codex state";
  if (session.freshness.kind === "stale") return "Stale local evidence";
  return "Source unavailable";
}

function exactLiveLifecycle(session: LiveRoomSessionView): boolean {
  return session.freshness.kind === "fresh" &&
    session.lifecycle.kind !== "unknown" &&
    (session.lifecycle.provenance.kind === "codex-hook" || session.lifecycle.provenance.kind === "owned-app-server");
}

export function latestVoiceExchange(messages: readonly VoiceEvidenceMessage[]) {
  const latestAssistantIndex = messages.findLastIndex((message) => message.role === "assistant");
  const assistant = latestAssistantIndex >= 0 ? messages[latestAssistantIndex] : undefined;
  const user = messages.slice(0, latestAssistantIndex >= 0 ? latestAssistantIndex : undefined)
    .findLast((message) => message.role === "user") ?? messages.findLast((message) => message.role === "user");
  return { user, assistant };
}

export function voiceMessage(message: VoiceEvidenceMessage, label: string) {
  return {
    id: message.id,
    speaker: message.role,
    speakerLabel: label,
    text: message.text,
    timestampLabel: formatRelativeTime(message.timestampMs),
    timestampDateTime: new Date(message.timestampMs).toISOString(),
  };
}

export function qualityForPreference(preference: AppPreferences["rendering"]["quality"]): WorldQualityName {
  if (preference === "remote") return "remote";
  if (preference === "baseline") return "high";
  return "balanced";
}

export function accessibilityOverride(preference: AppPreferences["rendering"]["reducedMotion"]): boolean | undefined {
  return preference === "system" ? undefined : preference === "enabled";
}

type ThemeProperties = CSSProperties & Record<`--${string}`, string>;

export function cycleTheme(daylight: number, twilight: number): ThemeProperties {
  const warmBlend = Math.min(0.22, twilight * 0.22);
  const color = (night: string, day: string, dusk: string) => mixHex(mixHex(night, day, daylight), dusk, warmBlend);
  const alpha = (night: number, day: number) => night + (day - night) * daylight;
  return {
    "--ink": color("#e8eee8", "#203129", "#f0ebdf"),
    "--muted": color("#a5b2a8", "#50665b", "#bfb3a4"),
    "--faint": color("#77867c", "#718077", "#91867b"),
    "--accent": color("#a4cba2", "#276b4a", "#b7d098"),
    "--warm": color("#d1a165", "#8f5929", "#dfa264"),
    "--danger": color("#e08a7d", "#913b34", "#dc8879"),
    "--focus-ring": color("#d0e5b5", "#205f45", "#e5cea0"),
    "--panel": rgba(color("#101a19", "#f1f4e9", "#1d211e"), alpha(0.95, 0.96)),
    "--panel-deep": rgba(color("#0b1413", "#e9eee3", "#171a18"), alpha(0.98, 0.99)),
    "--panel-raised": rgba(color("#1b2926", "#fbfcf4", "#2d2e28"), alpha(0.96, 0.98)),
    "--panel-soft": rgba(color("#dce7de", "#244836", "#eee3ce"), alpha(0.075, 0.055)),
    "--panel-opaque": color("#0b1413", "#e9eee3", "#171a18"),
    "--panel-raised-opaque": color("#1b2926", "#fbfcf4", "#2d2e28"),
    "--panel-soft-opaque": color("#1a2824", "#e0e8dc", "#302e28"),
    "--line": rgba(color("#dce7de", "#244536", "#eee3ce"), alpha(0.15, 0.14)),
    "--line-strong": rgba(color("#dce7de", "#244536", "#eee3ce"), alpha(0.27, 0.23)),
  };
}

function rgba(hex: string, alpha: number): string {
  const normalized = hex.replace("#", "");
  const value = Number.parseInt(normalized, 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha.toFixed(3)})`;
}

function mixHex(left: string, right: string, amount: number): string {
  const a = Number.parseInt(left.slice(1), 16);
  const b = Number.parseInt(right.slice(1), 16);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * amount);
  return `#${[channel(16), channel(8), channel(0)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function shortId(value: string): string { return value.slice(0, 8); }
function compactText(value: string, length: number): string { return value.length > length ? `${value.slice(0, length - 1)}…` : value; }

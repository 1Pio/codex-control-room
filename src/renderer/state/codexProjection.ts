import type {
  FreshnessTruth,
  ProjectView,
  SmartInboxView,
  ThreadActivity,
  ThreadAttention,
  ThreadAuthority,
  ThreadSummary,
  TranscriptMessage,
  UnixMilliseconds,
} from "../../shared/domain";
import { FRESHNESS_LABELS, threadStatusKind } from "../../shared/domain";
import type {
  CodexAgentMessageItem,
  CodexPendingUserRequest,
  CodexThread,
  CodexThreadItem,
  CodexThreadListResponse,
  CodexThreadReadResponse,
  CodexTurn,
  CodexUserMessageItem,
} from "../../shared/protocol";

const UNGROUPED_PROJECT_ID = "project:ungrouped";
const DEFAULT_STALE_AFTER_MS = 30_000;

export type AdapterSnapshotState =
  | "connected"
  | "stale"
  | "unavailable"
  | "error";

export type ProjectionOrderPolicy = "preserve" | "refresh";

export interface CodexProjectionSnapshot {
  threadList: CodexThreadListResponse;
  threadReads?: Readonly<Record<string, CodexThreadReadResponse>>;
  pendingRequests?: readonly CodexPendingUserRequest[];
  /** Connection-level adapter failure. No credential or transcript detail. */
  adapterError?: string;
  adapterErrorsByThreadId?: Readonly<Record<string, string>>;
  adapterState?: AdapterSnapshotState;
  /** When this adapter snapshot was observed, as JS epoch milliseconds. */
  observedAt?: UnixMilliseconds;
  /** Injected for deterministic freshness decisions. */
  now?: UnixMilliseconds;
  staleAfterMs?: number;
}

interface ProjectIdentity {
  id: string;
  name: string;
  path: string | null;
}

interface ProjectBucket {
  identity: ProjectIdentity;
  threads: ThreadSummary[];
  paths: Set<string>;
}

interface ThreadFacts {
  thread: CodexThread;
  pendingRequest: CodexPendingUserRequest | undefined;
  latestTurn: CodexTurn | undefined;
  adapterError: string | undefined;
}

/**
 * Builds the in-memory read model. The instance retains only stable ID order,
 * never Codex content, so updates do not move cards while somebody is reading.
 */
export class CodexProjection {
  private projectOrder: string[] = [];
  private threadOrderByProject = new Map<string, string[]>();

  project(
    snapshot: CodexProjectionSnapshot,
    orderPolicy: ProjectionOrderPolicy = "preserve",
  ): SmartInboxView {
    const now = snapshot.now ?? Date.now();
    const observedAt = snapshot.observedAt ?? now;
    const adapterState = resolveAdapterState(snapshot, now, observedAt);
    const reads = snapshot.threadReads ?? {};
    const pendingByThread = indexPendingRequests(snapshot.pendingRequests ?? []);
    const rawThreads = snapshot.threadList.data.map(
      (listed) => reads[listed.id]?.thread ?? listed,
    );
    const cwdOrigins = collectOriginsByCwd(rawThreads);
    const buckets = new Map<string, ProjectBucket>();

    for (const thread of rawThreads) {
      const identity = resolveProjectIdentity(thread, cwdOrigins);
      let bucket = buckets.get(identity.id);
      if (!bucket) {
        bucket = { identity, threads: [], paths: new Set() };
        buckets.set(identity.id, bucket);
      }

      const cwd = normalizeCwd(thread.cwd);
      if (cwd) bucket.paths.add(cwd);

      const facts: ThreadFacts = {
        thread,
        pendingRequest: pendingByThread.get(thread.id),
        latestTurn: latestTurn(thread.turns),
        adapterError:
          snapshot.adapterErrorsByThreadId?.[thread.id] ?? snapshot.adapterError,
      };
      bucket.threads.push(
        projectThreadSummary(facts, identity.id, adapterState, observedAt),
      );
    }

    const naturallyOrdered = [...buckets.values()]
      .map(finalizeProject)
      .sort(compareProjects);

    const shouldRefresh =
      orderPolicy === "refresh" || this.projectOrder.length === 0;
    const projects = shouldRefresh
      ? naturallyOrdered.map((project) => ({
          ...project,
          threads: [...project.threads].sort(compareThreads),
        }))
      : stableProjectOrder(
          naturallyOrdered,
          this.projectOrder,
          this.threadOrderByProject,
        );

    this.projectOrder = projects.map((project) => project.id);
    this.threadOrderByProject = new Map(
      projects.map((project) => [
        project.id,
        project.threads.map((thread) => thread.id),
      ]),
    );

    return { projects, generatedAt: now };
  }

  clearOrdering(): void {
    this.projectOrder = [];
    this.threadOrderByProject.clear();
  }
}

export function projectCodexSnapshot(
  snapshot: CodexProjectionSnapshot,
): SmartInboxView {
  return new CodexProjection().project(snapshot, "refresh");
}

export function projectThreadTranscript(
  thread: Pick<CodexThread, "turns">,
): TranscriptMessage[] {
  const messages: TranscriptMessage[] = [];

  for (const turn of thread.turns ?? []) {
    for (const item of turn.items ?? []) {
      if (isUserMessage(item)) {
        const text = item.content
          .map((content) =>
            content.type === "text" && typeof content.text === "string"
              ? content.text
              : null,
          )
          .filter((content): content is string => content !== null)
          .join("\n")
          .trim();
        if (text) {
          messages.push({
            id: item.id,
            role: "user",
            text,
            createdAt: secondsToMilliseconds(turn.startedAt),
          });
        }
      } else if (isAgentMessage(item) && item.text.trim()) {
        messages.push({
          id: item.id,
          role: "assistant",
          text: item.text,
          createdAt: secondsToMilliseconds(turn.completedAt ?? turn.startedAt),
          isStreaming: turn.status === "inProgress",
        });
      }
    }
  }

  return messages;
}

function resolveAdapterState(
  snapshot: CodexProjectionSnapshot,
  now: number,
  observedAt: number,
): AdapterSnapshotState {
  if (snapshot.adapterState && snapshot.adapterState !== "connected") {
    return snapshot.adapterState;
  }
  const staleAfterMs = snapshot.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  return now - observedAt > staleAfterMs ? "stale" : "connected";
}

function indexPendingRequests(
  requests: readonly CodexPendingUserRequest[],
): Map<string, CodexPendingUserRequest> {
  const byThread = new Map<string, CodexPendingUserRequest>();
  for (const request of requests) byThread.set(request.params.threadId, request);
  return byThread;
}

function latestTurn(turns: readonly CodexTurn[] | undefined): CodexTurn | undefined {
  if (!turns?.length) return undefined;
  return turns.reduce((latest, turn) => {
    const latestTime = latest.completedAt ?? latest.startedAt ?? 0;
    const turnTime = turn.completedAt ?? turn.startedAt ?? 0;
    return turnTime >= latestTime ? turn : latest;
  });
}

function projectThreadSummary(
  facts: ThreadFacts,
  projectId: string,
  adapterState: AdapterSnapshotState,
  observedAt: number,
): ThreadSummary {
  const { thread, pendingRequest, latestTurn, adapterError } = facts;
  const authority: ThreadAuthority =
    thread.status.type === "notLoaded" ? "persisted" : "adapter-live";
  const freshness = projectFreshness(
    thread,
    authority,
    adapterState,
    observedAt,
  );
  const activity = projectActivity(
    thread,
    latestTurn,
    adapterError,
    freshness,
  );
  const attention = projectAttention(
    thread,
    pendingRequest,
    freshness,
  );
  const summary: ThreadSummary = {
    id: thread.id,
    title: thread.name?.trim() || thread.preview?.trim() || "Untitled task",
    projectId,
    updatedAt: secondsToMilliseconds(thread.updatedAt) ?? 0,
    authority,
    activity,
    attention,
    reason: "",
    freshness,
  };
  summary.reason = reasonFor(summary, facts);
  return summary;
}

function projectFreshness(
  thread: CodexThread,
  authority: ThreadAuthority,
  adapterState: AdapterSnapshotState,
  observedAt: number,
): FreshnessTruth {
  if (thread.status.type === "notLoaded") {
    return {
      state: "unavailable",
      label: `${FRESHNESS_LABELS.persisted}; ${FRESHNESS_LABELS.unavailable.toLowerCase()}`,
      observedAt: secondsToMilliseconds(thread.updatedAt) ?? null,
      explanation:
        "This thread is persisted, but its desktop-owned live state cannot be observed.",
    };
  }
  if (adapterState === "stale") {
    return {
      state: "stale",
      label: FRESHNESS_LABELS.stale,
      observedAt,
      explanation: "The last adapter observation is older than the freshness limit.",
    };
  }
  if (adapterState === "unavailable" || adapterState === "error") {
    return {
      state: "unavailable",
      label: FRESHNESS_LABELS.unavailable,
      observedAt,
      explanation: "The adapter cannot currently establish live thread state.",
    };
  }
  return {
    state: "live",
    label: FRESHNESS_LABELS.live,
    observedAt,
    explanation:
      authority === "adapter-live"
        ? "Observed by this app-server adapter."
        : "Observed from persisted Codex state.",
  };
}

function projectActivity(
  thread: CodexThread,
  latestTurn: CodexTurn | undefined,
  adapterError: string | undefined,
  freshness: FreshnessTruth,
): ThreadActivity {
  if (thread.status.type === "notLoaded") return "unavailable";
  if (adapterError || thread.status.type === "systemError") return "failed";
  if (freshness.state === "stale" || freshness.state === "unavailable") {
    return "unavailable";
  }
  if (thread.status.type === "active") {
    const waiting = thread.status.activeFlags.some(
      (flag) => flag === "waitingOnApproval" || flag === "waitingOnUserInput",
    );
    return waiting ? "quiet" : "working";
  }
  if (latestTurn?.status === "failed") return "failed";
  return "quiet";
}

function projectAttention(
  thread: CodexThread,
  pendingRequest: CodexPendingUserRequest | undefined,
  freshness: FreshnessTruth,
): ThreadAttention {
  if (
    freshness.state === "live" &&
    (pendingRequest ||
      (thread.status.type === "active" &&
        thread.status.activeFlags.some(
          (flag) =>
            flag === "waitingOnApproval" || flag === "waitingOnUserInput",
        )))
  ) {
    return "needs-you";
  }

  return "none";
}

function reasonFor(summary: ThreadSummary, facts: ThreadFacts): string {
  if (summary.attention === "needs-you") {
    if (facts.pendingRequest?.method === "mcpServer/elicitation/request") {
      return facts.pendingRequest.params.message.trim() || "User input required";
    }
    if (facts.pendingRequest?.method === "item/tool/requestUserInput") {
      return (
        facts.pendingRequest.params.questions?.[0]?.question?.trim() ||
        "User input required"
      );
    }
    if (facts.pendingRequest) return facts.pendingRequest.params.reason?.trim() || "Approval required";
    if (
      facts.thread.status.type === "active" &&
      facts.thread.status.activeFlags.includes("waitingOnUserInput")
    ) {
      return "User input required";
    }
    return "Approval required";
  }
  if (summary.activity === "failed") {
    return (
      facts.adapterError?.trim() ||
      facts.latestTurn?.error?.message.trim() ||
      "The adapter or latest turn failed"
    );
  }
  if (summary.activity === "working") {
    return "An active turn is owned by this adapter";
  }
  if (summary.activity === "unavailable") {
    return summary.freshness.explanation;
  }
  return "No active work is known";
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

function resolveProjectIdentity(
  thread: CodexThread,
  cwdOrigins: ReadonlyMap<string, ReadonlySet<string>>,
): ProjectIdentity {
  const cwd = normalizeCwd(thread.cwd);
  const explicitOrigin = normalizeGitOrigin(thread.gitInfo?.originUrl);
  const knownOrigins = cwd ? cwdOrigins.get(cwd) : undefined;
  const inferredOrigin =
    !explicitOrigin && knownOrigins?.size === 1
      ? knownOrigins.values().next().value
      : undefined;
  const origin = explicitOrigin ?? inferredOrigin;

  if (origin) {
    return {
      id: `project:git:${origin}`,
      name: repositoryName(origin) ?? (cwd ? basename(cwd) : "Repository"),
      path: cwd,
    };
  }
  if (cwd && (!knownOrigins || knownOrigins.size === 0)) {
    return {
      id: `project:cwd:${cwd}`,
      name: basename(cwd),
      path: cwd,
    };
  }
  return {
    id: UNGROUPED_PROJECT_ID,
    name: "Ungrouped",
    path: null,
  };
}

export function normalizeGitOrigin(originUrl: string | null | undefined): string | null {
  const value = originUrl?.trim();
  if (!value) return null;

  const scpLike = value.match(/^(?:[^@/]+@)?([^/:]+):(.+)$/);
  if (scpLike && !value.includes("://")) {
    return normalizeRemoteParts(scpLike[1], scpLike[2]);
  }

  try {
    const url = new URL(value);
    if (url.protocol === "file:") {
      return `file:${trimGitSuffix(url.pathname)}`;
    }
    return normalizeRemoteParts(url.host, url.pathname);
  } catch {
    if (value.startsWith("/")) return `file:${trimGitSuffix(value)}`;
    return null;
  }
}

function normalizeRemoteParts(host: string, path: string): string {
  const normalizedPath = trimGitSuffix(path).replace(/^\/+/, "");
  return `${host.toLowerCase()}/${normalizedPath}`;
}

function trimGitSuffix(value: string): string {
  return value.replace(/\/+$/, "").replace(/\.git$/i, "");
}

function normalizeCwd(cwd: string | null | undefined): string | null {
  const value = cwd?.trim();
  if (!value || !value.startsWith("/")) return null;
  const normalized = value.replace(/\/{2,}/g, "/").replace(/\/$/, "");
  return normalized || "/";
}

function repositoryName(origin: string): string | null {
  const value = origin.split("/").filter(Boolean).at(-1);
  return value ? decodeURIComponentSafe(value) : null;
}

function basename(path: string): string {
  if (path === "/") return "Root";
  return decodeURIComponentSafe(path.split("/").filter(Boolean).at(-1) ?? path);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function finalizeProject(bucket: ProjectBucket): ProjectView {
  const paths = [...bucket.paths];
  return {
    ...bucket.identity,
    path: paths.length === 1 ? paths[0] : null,
    threads: bucket.threads,
  };
}

function compareThreads(a: ThreadSummary, b: ThreadSummary): number {
  return (
    threadRank(a) - threadRank(b) ||
    b.updatedAt - a.updatedAt ||
    a.id.localeCompare(b.id)
  );
}

function compareProjects(a: ProjectView, b: ProjectView): number {
  const aBest = Math.min(...a.threads.map(threadRank));
  const bBest = Math.min(...b.threads.map(threadRank));
  const aUpdated = Math.max(...a.threads.map((thread) => thread.updatedAt));
  const bUpdated = Math.max(...b.threads.map((thread) => thread.updatedAt));
  return aBest - bBest || bUpdated - aUpdated || a.name.localeCompare(b.name);
}

function threadRank(thread: ThreadSummary): number {
  switch (threadStatusKind(thread)) {
    case "needs-you":
      return 0;
    case "failed":
      return 1;
    case "working":
      return 2;
    case "quiet":
      return 3;
    case "unavailable":
      return 4;
  }
}

function stableProjectOrder(
  projects: readonly ProjectView[],
  previousProjectOrder: readonly string[],
  previousThreadOrder: ReadonlyMap<string, readonly string[]>,
): ProjectView[] {
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const orderedIds = preserveIds(
    previousProjectOrder,
    projects.map((project) => project.id),
  );
  return orderedIds.map((projectId) => {
    const project = projectById.get(projectId)!;
    const previousThreads = previousThreadOrder.get(projectId) ?? [];
    const naturalThreads = [...project.threads].sort(compareThreads);
    const threadById = new Map(naturalThreads.map((thread) => [thread.id, thread]));
    const threadIds = preserveIds(
      previousThreads,
      naturalThreads.map((thread) => thread.id),
    );
    return {
      ...project,
      threads: threadIds.map((threadId) => threadById.get(threadId)!),
    };
  });
}

function preserveIds(
  previous: readonly string[],
  current: readonly string[],
): string[] {
  const currentSet = new Set(current);
  const previousSet = new Set(previous);
  return [
    ...previous.filter((id) => currentSet.has(id)),
    ...current.filter((id) => !previousSet.has(id)),
  ];
}

function secondsToMilliseconds(
  value: number | null | undefined,
): number | undefined {
  return value == null ? undefined : value * 1_000;
}

function isUserMessage(item: CodexThreadItem): item is CodexUserMessageItem {
  return (
    item.type === "userMessage" &&
    typeof item.id === "string" &&
    Array.isArray(item.content)
  );
}

function isAgentMessage(item: CodexThreadItem): item is CodexAgentMessageItem {
  return (
    item.type === "agentMessage" &&
    typeof item.id === "string" &&
    typeof item.text === "string"
  );
}

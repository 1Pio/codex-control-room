/**
 * The small portion of the Codex app-server wire schema used by Control Room.
 * Unknown fields remain owned by app-server and are deliberately not mirrored.
 */

export type CodexThreadActiveFlag =
  | "waitingOnApproval"
  | "waitingOnUserInput";

export type CodexThreadStatus =
  | { type: "notLoaded" }
  | { type: "idle" }
  | { type: "systemError" }
  | { type: "active"; activeFlags: readonly CodexThreadActiveFlag[] };

export interface CodexGitInfo {
  sha: string | null;
  branch: string | null;
  originUrl: string | null;
}

export type CodexTurnStatus =
  | "completed"
  | "interrupted"
  | "failed"
  | "inProgress";

export interface CodexTurnError {
  message: string;
  additionalDetails?: string | null;
}

export type CodexUserInput =
  | { type: "text"; text: string }
  | { type: "image"; url: string }
  | { type: "localImage"; path: string }
  | { type: string; [key: string]: unknown };

export interface CodexUserMessageItem {
  type: "userMessage";
  id: string;
  content: readonly CodexUserInput[];
}

export interface CodexAgentMessageItem {
  type: "agentMessage";
  id: string;
  text: string;
}

export type CodexThreadItem =
  | CodexUserMessageItem
  | CodexAgentMessageItem
  | {
      type: string;
      id?: string;
      [key: string]: unknown;
    };

export interface CodexTurn {
  id: string;
  status: CodexTurnStatus;
  items?: readonly CodexThreadItem[];
  error?: CodexTurnError | null;
  startedAt?: number | null;
  completedAt?: number | null;
}

export interface CodexThread {
  id: string;
  sessionId?: string;
  forkedFromId?: string | null;
  parentThreadId?: string | null;
  /** Unix seconds on the app-server wire. */
  createdAt: number;
  /** Unix seconds on the app-server wire. */
  updatedAt: number;
  cwd: string;
  status: CodexThreadStatus;
  name?: string | null;
  preview?: string;
  gitInfo?: CodexGitInfo | null;
  turns?: readonly CodexTurn[];
}

export interface CodexThreadListResponse {
  data: readonly CodexThread[];
  nextCursor: string | null;
  backwardsCursor?: string | null;
}

export interface CodexThreadReadResponse {
  thread: CodexThread;
}

export interface CodexThreadStatusChangedNotification {
  threadId: string;
  status: CodexThreadStatus;
}

interface PendingItemRequestBase {
  id: string | number;
  params: {
    threadId: string;
    turnId: string;
    itemId: string;
  };
}

export type CodexPendingUserRequest =
  | (PendingItemRequestBase & {
      method:
        | "item/commandExecution/requestApproval"
        | "item/fileChange/requestApproval"
        | "item/permissions/requestApproval";
      params: PendingItemRequestBase["params"] & { reason?: string | null };
    })
  | (PendingItemRequestBase & {
      method: "item/tool/requestUserInput";
      params: PendingItemRequestBase["params"] & {
        questions?: readonly { question?: string }[];
      };
    })
  | {
      method: "mcpServer/elicitation/request";
      id: string | number;
      params: {
        threadId: string;
        turnId: string | null;
        message: string;
        mode: "form" | "openai/form" | "url";
      };
    };

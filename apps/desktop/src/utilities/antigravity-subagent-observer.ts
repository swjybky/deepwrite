import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentUsage } from "@deepwrite/contracts";
import type {
  AntigravitySubagentBindMeta,
  AntigravitySubagentCompletion
} from "./antigravity-events";
import {
  DW_MCP_TOOL_PREFIX,
  deepwriteMcpCall,
  record
} from "./antigravity-permission";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const DEFAULT_APP_DATA_DIR = "antigravity-acp";
const DEFAULT_POLL_INTERVAL_MS = 250;
/** Antigravity 1.6 reports a finished child itself, ahead of its last reply. */
const IDLE_NOTICE =
  /^Subagent \S+ has gone idle\.(?:[^\n]*?most recent response:)?\s*/u;
const TIMESTAMP_HEADER = /^(?:(?:Created|Completed) At: [^\r\n]+\r?\n)+/u;

export interface AntigravitySubagentObserverSink {
  bindSubagentConversation(
    parentToolCallId: string,
    conversationId: string,
    meta?: AntigravitySubagentBindMeta
  ): void;
  rememberSubagentConversation(
    conversationId: string,
    meta?: Pick<AntigravitySubagentBindMeta, "typeName" | "role">
  ): void;
  subagentModelObserved?(conversationId: string, model: string): void;
  subagentThinking(conversationId: string, delta: string): void;
  subagentMessage(conversationId: string, delta: string): void;
  consumeWireSubagentTool(
    conversationId: string,
    rawToolName: string,
    args: unknown
  ): boolean;
  subagentToolStarted(
    conversationId: string,
    toolCallId: string,
    rawToolName: string,
    args: unknown
  ): boolean;
  subagentToolCompleted(
    conversationId: string,
    toolCallId: string,
    resultSummary: string,
    isError: boolean
  ): void;
  subagentUsage(conversationId: string, delta: Partial<AgentUsage>): void;
  subagentCompleted(
    conversationId: string,
    outcome: AntigravitySubagentCompletion
  ): void;
}

export interface AntigravitySubagentObserverOptions {
  home: string;
  parentSessionId: string;
  sink: AntigravitySubagentObserverSink;
  appDataDir?: string;
  pollIntervalMs?: number;
}

type PendingGenericStep =
  | { kind: "emitted_tool"; toolCallId: string }
  | {
      kind: "deferred_wire_tool";
      toolCallId: string;
      rawToolName: string;
      args: unknown;
    }
  | { kind: "skipped_wire_tool" }
  | { kind: "send_message_to_parent" };

/** Tools that require ACP permission in default mode are emitted on wire first. */
function isWirePermissionGatedTool(
  rawToolName: string,
  args: Record<string, unknown>
): boolean {
  if (rawToolName === "edit_file" || rawToolName === "write_file") return true;
  if (rawToolName.startsWith(DW_MCP_TOOL_PREFIX)) return true;
  if (rawToolName === "call_mcp_tool") {
    return Boolean(
      deepwriteMcpCall({ name: rawToolName, kind: "other", args })
    );
  }
  return false;
}

interface ChildObserverState {
  conversationId: string;
  typeName?: string;
  role?: string;
  active: boolean;
  deliveredMessage: boolean;
  sentMessageToParent: boolean;
  processedLines: number;
  seenIncomingMessages: Set<string>;
  pendingGenericSteps: PendingGenericStep[];
  lastPlannerContent: string;
}

interface ParsedMessageFile {
  fileName: string;
  timestamp: string;
  sender: string;
  recipient: string;
  content: string;
  sourceToolId?: string;
  sourceToolName?: string;
}

async function readJsonFile(
  path: string
): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await readFile(path, "utf8");
    return record(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

async function listJsonFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(".json") &&
          entry.name !== "read.json"
      )
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function parseTranscriptArgs(raw: unknown): Record<string, unknown> {
  const input = record(raw);
  const parsed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") {
      try {
        parsed[key] = JSON.parse(value) as unknown;
        continue;
      } catch {
        // Keep raw string when the transcript value is not JSON-encoded.
      }
    }
    parsed[key] = value;
  }
  return parsed;
}

function cleanGenericToolOutput(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(TIMESTAMP_HEADER, "").trim();
}

function safeInt(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

function stringArg(
  args: Record<string, unknown>,
  names: readonly string[]
): string | undefined {
  for (const name of names) {
    const value = args[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

async function readUnseenMessages(
  dir: string,
  seen: Set<string>
): Promise<ParsedMessageFile[]> {
  const files = await listJsonFiles(dir);
  const loaded: ParsedMessageFile[] = [];
  for (const fileName of files) {
    if (seen.has(fileName)) continue;
    const json = await readJsonFile(join(dir, fileName));
    if (!json) continue;
    seen.add(fileName);
    const sourceTool = record(
      record(record(json.sourceMetadata).tool).toolCall
    );
    const sourceToolId =
      typeof sourceTool.id === "string" && sourceTool.id
        ? sourceTool.id
        : undefined;
    const sourceToolName =
      typeof sourceTool.name === "string" && sourceTool.name
        ? sourceTool.name
        : undefined;
    const content = typeof json.content === "string" ? json.content : "";
    const child = record(json.sourceMetadata).conversationId;
    const idle = json.sender === "system" && IDLE_NOTICE.test(content);
    const sender = idle ? child : json.sender;
    loaded.push({
      fileName,
      timestamp: typeof json.timestamp === "string" ? json.timestamp : "",
      sender: typeof sender === "string" ? sender : "",
      recipient: typeof json.recipient === "string" ? json.recipient : "",
      content: idle ? content.replace(IDLE_NOTICE, "") : content,
      ...(sourceToolId ? { sourceToolId } : {}),
      ...(sourceToolName ? { sourceToolName } : {})
    });
  }
  return loaded.sort(
    (left, right) =>
      left.timestamp.localeCompare(right.timestamp) ||
      left.fileName.localeCompare(right.fileName)
  );
}

/**
 * Watches Antigravity's on-disk brain directory for subagent spawn metadata,
 * transcripts, and parent/child messages because `agy acp` omits child
 * conversation updates from `session/update`.
 */
export function createAntigravitySubagentObserver(
  options: AntigravitySubagentObserverOptions
) {
  const {
    home,
    parentSessionId,
    sink,
    appDataDir = DEFAULT_APP_DATA_DIR,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS
  } = options;
  const validParent = SAFE_ID.test(parentSessionId);
  const brainDir = join(home, appDataDir, "brain");
  const parentDir = validParent ? join(brainDir, parentSessionId) : "";
  const parentSubagentsDir = validParent
    ? join(parentDir, ".system_generated", "subagents")
    : "";
  const parentMessagesDir = validParent
    ? join(parentDir, ".system_generated", "messages")
    : "";

  const seenParentMessages = new Set<string>();
  const children = new Map<string, ChildObserverState>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let inFlight: Promise<void> | undefined;
  let pollAgain = false;

  const childTranscriptPath = (conversationId: string) =>
    join(
      brainDir,
      conversationId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );

  const childMessagesDir = (conversationId: string) =>
    join(brainDir, conversationId, ".system_generated", "messages");

  const readCompleteLines = async (
    path: string,
    includeIncompleteTail: boolean
  ): Promise<string[]> => {
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      return [];
    }
    if (!raw) return [];
    const endsWithNewline = raw.endsWith("\n");
    const parts = raw.split(/\r?\n/u);
    if (endsWithNewline) {
      parts.pop();
    } else if (!includeIncompleteTail) {
      parts.pop();
    }
    return parts.filter((line) => line.length > 0);
  };

  const ensureChildState = (
    conversationId: string,
    descriptor: { typeName?: string; role?: string }
  ): ChildObserverState => {
    let state = children.get(conversationId);
    if (!state) {
      state = {
        conversationId,
        ...(descriptor.typeName ? { typeName: descriptor.typeName } : {}),
        ...(descriptor.role ? { role: descriptor.role } : {}),
        active: false,
        deliveredMessage: false,
        sentMessageToParent: false,
        processedLines: 0,
        seenIncomingMessages: new Set(),
        pendingGenericSteps: [],
        lastPlannerContent: ""
      };
      children.set(conversationId, state);
    } else {
      if (descriptor.typeName && !state.typeName) {
        state.typeName = descriptor.typeName;
      }
      if (descriptor.role && !state.role) {
        state.role = descriptor.role;
      }
    }
    sink.rememberSubagentConversation(conversationId, {
      ...(state.typeName ? { typeName: state.typeName } : {}),
      ...(state.role ? { role: state.role } : {})
    });
    return state;
  };

  const pollChildTranscript = async (
    state: ChildObserverState,
    flushing: boolean
  ): Promise<void> => {
    if (!state.active) return;
    const lines = await readCompleteLines(
      childTranscriptPath(state.conversationId),
      flushing
    );
    while (state.processedLines < lines.length) {
      const lineIndex = state.processedLines;
      let entry: Record<string, unknown>;
      try {
        entry = record(JSON.parse(lines[lineIndex]!));
      } catch {
        if (!flushing && lineIndex === lines.length - 1) return;
        state.processedLines += 1;
        continue;
      }
      state.processedLines += 1;
      const stepType = typeof entry.type === "string" ? entry.type : "";
      const stepIndex =
        typeof entry.step_index === "number" ? entry.step_index : lineIndex;

      if (stepType === "PLANNER_RESPONSE") {
        if (typeof entry.model === "string" && entry.model.trim()) {
          sink.subagentModelObserved?.(
            state.conversationId,
            entry.model.trim()
          );
        }
        const inputTokens = safeInt(entry.input_tokens);
        const outputTokens = safeInt(entry.output_tokens);
        const cacheReadTokens = safeInt(entry.cache_read_tokens);
        const cacheWriteTokens = safeInt(entry.cache_write_tokens);
        if (
          inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens >
          0
        ) {
          sink.subagentUsage(state.conversationId, {
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens
          });
        }
        if (typeof entry.thinking === "string" && entry.thinking.trim()) {
          sink.subagentThinking(state.conversationId, entry.thinking);
        }
        const toolCalls = Array.isArray(entry.tool_calls)
          ? entry.tool_calls
          : [];
        for (const [toolIdx, rawCall] of toolCalls.entries()) {
          const call = record(rawCall);
          const rawToolName =
            typeof call.name === "string" && call.name.trim()
              ? call.name.trim()
              : "";
          if (!rawToolName) continue;
          const args = parseTranscriptArgs(call.args);
          if (rawToolName === "send_message") {
            const recipient = stringArg(args, ["Recipient", "recipient"]);
            if (!recipient || recipient === parentSessionId) {
              state.sentMessageToParent = true;
              state.pendingGenericSteps.push({
                kind: "send_message_to_parent"
              });
              continue;
            }
          }
          const toolCallId = `${state.conversationId}:step_${stepIndex}_${toolIdx}`;
          if (isWirePermissionGatedTool(rawToolName, args)) {
            state.pendingGenericSteps.push({
              kind: "deferred_wire_tool",
              toolCallId,
              rawToolName,
              args
            });
            continue;
          }
          const emitted = sink.subagentToolStarted(
            state.conversationId,
            toolCallId,
            rawToolName,
            args
          );
          state.pendingGenericSteps.push(
            emitted
              ? { kind: "emitted_tool", toolCallId }
              : { kind: "skipped_wire_tool" }
          );
        }
        if (typeof entry.content === "string" && entry.content.trim()) {
          const text = entry.content.trim();
          state.lastPlannerContent = text;
          if (!state.deliveredMessage && !state.sentMessageToParent) {
            sink.subagentMessage(state.conversationId, text);
          }
        }
        continue;
      }

      if (stepType === "GENERIC") {
        const pending = state.pendingGenericSteps.shift();
        if (pending?.kind === "deferred_wire_tool") {
          if (
            sink.consumeWireSubagentTool(
              state.conversationId,
              pending.rawToolName,
              pending.args
            )
          ) {
            continue;
          }
          if (
            sink.subagentToolStarted(
              state.conversationId,
              pending.toolCallId,
              pending.rawToolName,
              pending.args
            )
          ) {
            const cleaned = cleanGenericToolOutput(entry.content);
            const isError =
              entry.status === "ERROR" || /^error[:\s]/iu.test(cleaned);
            sink.subagentToolCompleted(
              state.conversationId,
              pending.toolCallId,
              cleaned || (isError ? "Tool failed." : "Tool completed."),
              isError
            );
          }
          continue;
        }
        if (pending?.kind === "emitted_tool") {
          const cleaned = cleanGenericToolOutput(entry.content);
          const isError =
            entry.status === "ERROR" || /^error[:\s]/iu.test(cleaned);
          sink.subagentToolCompleted(
            state.conversationId,
            pending.toolCallId,
            cleaned || (isError ? "Tool failed." : "Tool completed."),
            isError
          );
        }
        continue;
      }

      if (stepType === "ERROR" || entry.status === "ERROR") {
        const cleaned = cleanGenericToolOutput(entry.content);
        state.active = false;
        sink.subagentCompleted(state.conversationId, {
          status: "error",
          summary: "",
          errorMessage: cleaned || "Subagent execution failed."
        });
      }
    }
  };

  const discoverSubagents = async (): Promise<void> => {
    const files = await listJsonFiles(parentSubagentsDir);
    for (const fileName of files) {
      const json = await readJsonFile(join(parentSubagentsDir, fileName));
      if (!json) continue;
      const conversationId =
        typeof json.conversationId === "string" ? json.conversationId : "";
      if (!SAFE_ID.test(conversationId)) continue;
      const descriptor = record(json.subagentDescriptor);
      const typeName =
        typeof descriptor.typeName === "string" && descriptor.typeName.trim()
          ? descriptor.typeName.trim()
          : undefined;
      const role =
        typeof descriptor.role === "string" && descriptor.role.trim()
          ? descriptor.role.trim()
          : undefined;
      const child = ensureChildState(conversationId, {
        ...(typeName ? { typeName } : {}),
        ...(role ? { role } : {})
      });
      const incoming = await readUnseenMessages(
        childMessagesDir(conversationId),
        child.seenIncomingMessages
      );
      for (const message of incoming) {
        if (message.sender !== parentSessionId) continue;
        const parentToolCallId =
          message.sourceToolId ?? `${conversationId}:${message.fileName}`;
        child.active = true;
        child.deliveredMessage = false;
        child.sentMessageToParent = false;
        child.pendingGenericSteps = [];
        child.lastPlannerContent = "";
        sink.bindSubagentConversation(parentToolCallId, conversationId, {
          ...(child.typeName ? { typeName: child.typeName } : {}),
          ...(child.role ? { role: child.role } : {}),
          ...(message.content ? { prompt: message.content } : {})
        });
      }
    }
  };

  const pollParentMessages = async (flushing: boolean): Promise<void> => {
    const incoming = await readUnseenMessages(
      parentMessagesDir,
      seenParentMessages
    );
    for (const message of incoming) {
      const child = children.get(message.sender);
      if (!child || !child.active) continue;
      await pollChildTranscript(child, flushing);
      if (!child.active) continue;
      const summary = message.content.trim() || child.lastPlannerContent;
      child.deliveredMessage = true;
      child.active = false;
      sink.subagentCompleted(child.conversationId, {
        status: "completed",
        summary
      });
    }
  };

  const pollOnce = async (flushing: boolean): Promise<void> => {
    if (!validParent) return;
    await discoverSubagents();
    for (const child of children.values()) {
      await pollChildTranscript(child, flushing);
    }
    await pollParentMessages(flushing);
  };

  const triggerPoll = (flushing = false): Promise<void> => {
    if (!validParent) return Promise.resolve();
    if (inFlight) {
      pollAgain = true;
      return inFlight;
    }
    const run = (async () => {
      try {
        await pollOnce(flushing);
        while (pollAgain && !stopped) {
          pollAgain = false;
          await pollOnce(false);
        }
      } catch {
        // Brain observation is best-effort and must never fail an active ACP turn.
      } finally {
        inFlight = undefined;
      }
    })();
    inFlight = run;
    return run;
  };

  return {
    async captureBaseline(): Promise<void> {
      if (!validParent) return;
      for (const fileName of await listJsonFiles(parentMessagesDir)) {
        seenParentMessages.add(fileName);
      }
      for (const fileName of await listJsonFiles(parentSubagentsDir)) {
        const json = await readJsonFile(join(parentSubagentsDir, fileName));
        if (!json) continue;
        const conversationId =
          typeof json.conversationId === "string" ? json.conversationId : "";
        if (!SAFE_ID.test(conversationId)) continue;
        const descriptor = record(json.subagentDescriptor);
        const typeName =
          typeof descriptor.typeName === "string" && descriptor.typeName.trim()
            ? descriptor.typeName.trim()
            : undefined;
        const role =
          typeof descriptor.role === "string" && descriptor.role.trim()
            ? descriptor.role.trim()
            : undefined;
        const child = ensureChildState(conversationId, {
          ...(typeName ? { typeName } : {}),
          ...(role ? { role } : {})
        });
        for (const msgFile of await listJsonFiles(
          childMessagesDir(conversationId)
        )) {
          child.seenIncomingMessages.add(msgFile);
        }
        child.processedLines = (
          await readCompleteLines(childTranscriptPath(conversationId), true)
        ).length;
      }
    },
    start(): void {
      if (!validParent || timer || stopped) return;
      timer = setInterval(() => {
        void triggerPoll(false);
      }, pollIntervalMs);
      timer.unref?.();
    },
    hasActiveSubagents(): boolean {
      return [...children.values()].some(({ active }) => active);
    },
    pollNow(): Promise<void> {
      if (stopped) return Promise.resolve();
      return triggerPoll(false);
    },
    async stopAndFlush(): Promise<void> {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
      if (inFlight) {
        await inFlight;
      }
      pollAgain = false;
      try {
        await pollOnce(true);
      } catch {
        // Best-effort final flush before settling the ACP turn.
      }
    }
  };
}

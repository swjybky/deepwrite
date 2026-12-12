import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
  AssistantMessage,
  JsonObject,
  JsonValue,
  TextContent,
  ToolCall,
  ToolResultMessage,
  UserMessage
} from "@earendil-works/pi-ai";
import {
  AUTO_APPROVE_PROPOSAL_SUBMITTED,
  PROPOSAL_SETTLEMENTS_HEADING,
  WRITE_APPROVAL_RESULTS_HEADING
} from "../../write-approval";
import { SNAPSHOT_STUB, textOf, toolCallsById } from "./prune";
import type { ConversationContextState } from "./state";

/**
 * Single-line rollback switch for Stage 0 event-driven folding.
 * Defaults to enabled; can be flipped to false without schema/data rollback.
 */
export const ENABLE_EVENT_DRIVEN_FOLDING = true;

export const FOLDED_SNAPSHOT_STUB = "[已折叠历史工作区快照：见最新轮次快照]";

export type ProposalTerminalStatus =
  "rejected" | "conflict" | "superseded" | "saved" | "failed" | "reverted";

export type ProposalFoldStatus =
  ProposalTerminalStatus | "pending" | "interrupted";

export interface FoldContextOptions {
  enabled?: boolean;
  state?: ConversationContextState;
  /**
   * Explicit proposal lifecycle statuses keyed by toolCallId.
   * `"pending"` and `"interrupted"` are strictly protected from folding.
   */
  proposalStatuses?: Readonly<Record<string, ProposalFoldStatus>>;
  /** Fold `saved` proposals only after at least this many later user turns. */
  savedMinTurns?: number;
  /** Minimum character length for write prose arguments to be folded. */
  maxProseChars?: number;
  /** Minimum character length for duplicate full read results to be folded. */
  minReadChars?: number;
  /** Messages at or after this index are kept verbatim (still count as newer). */
  protectFrom?: number;
}

export interface FoldContextResult {
  messages: AgentMessage[];
  changed: boolean;
  foldedSnapshots: number;
  foldedProposals: number;
  foldedReads: number;
  foldedReadToolCallIds: string[];
}

const DEFAULT_SAVED_MIN_TURNS = 2;
const DEFAULT_MAX_PROSE_CHARS = 800;
const DEFAULT_MIN_READ_CHARS = 800;

const USER_MESSAGE_MARKERS = [
  "【用户消息与上传附件】",
  "[User message and attachments]"
] as const;

const SETTLEMENT_MARKERS = [
  PROPOSAL_SETTLEMENTS_HEADING,
  "[Outcomes of earlier changes]"
] as const;

const APPROVAL_MARKERS = [
  WRITE_APPROVAL_RESULTS_HEADING,
  "[Review results]"
] as const;

const SNAPSHOT_MARKERS = [
  "【本次智能体会话固定上下文】",
  "【本轮长篇工作区上下文】",
  "【长篇结构导航（",
  "【世界观条目列表（发送时快照）】",
  "【世界观分类入口（本轮发送时快照）】",
  "【人物设计列表（发送时快照）】",
  "【人物类型入口（本轮发送时快照）】",
  "【用户当前位置】",
  "【本轮悬疑工作区上下文】",
  "【短篇工作区上下文】",
  "短篇作品: 《",
  "剧本作品: 《",
  "长篇作品: 《",
  "Work: 《",
  "Current location: "
] as const;

const WRITE_TOOL_NAMES = new Set([
  "edit",
  "create",
  "propose_continuity_commit",
  "create_skill_entry",
  "edit_skill_entry",
  "edit_skill_library_overview",
  "create_material_entry",
  "edit_material_entry",
  "edit_material_library_overview",
  "patch_manuscript_section",
  "patch_long_chapter"
]);

const READ_TOOL_NAMES = new Set([
  "read",
  "read_authoring_skill",
  "read_skill_entry",
  "read_material_entry",
  "query_linked_material_entries"
]);

const PARTIAL_READ_ARG_KEYS = [
  "range",
  "start_line",
  "end_line",
  "offset",
  "limit",
  "max_chars",
  "start_char",
  "end_char",
  "section"
] as const;

const PROSE_ARG_KEYS = [
  "content",
  "body",
  "brief",
  "state",
  "character_state",
  "document_content",
  "append"
] as const;

function stringArg(
  args: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const value = args?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function normalizedTargetKey(
  args: Record<string, unknown> | undefined
): string | undefined {
  if (!args) return undefined;
  const id =
    stringArg(args, "target_id") ??
    stringArg(args, "id") ??
    stringArg(args, "entry_id") ??
    stringArg(args, "entry_name") ??
    stringArg(args, "name");
  if (!id) return undefined;
  const kind = stringArg(args, "kind");
  const document = stringArg(args, "document");
  const chapter = stringArg(args, "chapter_id");
  return `${kind ? `${kind}:` : ""}${id}${document ? `/${document}` : ""}${
    chapter ? `@${chapter}` : ""
  }`;
}

function isWriteTool(toolName: string): boolean {
  return (
    WRITE_TOOL_NAMES.has(toolName) ||
    toolName.startsWith("propose_") ||
    toolName.startsWith("write_") ||
    toolName.startsWith("edit_") ||
    toolName.startsWith("create_")
  );
}

function isFullReadCall(
  call: ToolCall,
  result: ToolResultMessage | undefined
): string | undefined {
  if (!result || result.isError) return undefined;
  if (!READ_TOOL_NAMES.has(call.name)) return undefined;
  const args = call.arguments ?? {};
  if (call.name === "query_linked_material_entries" && args.mode !== "read") {
    return undefined;
  }
  for (const key of PARTIAL_READ_ARG_KEYS) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== "") {
      return undefined;
    }
  }
  const resultText = textOf(result.content);
  if (resultText.startsWith("片段，修改前须完整读取。")) return undefined;
  const target = normalizedTargetKey(args);
  if (!target) return undefined;
  return `${call.name}::${target}`;
}

function isAlreadyFoldedSnapshot(text: string): boolean {
  return text.includes(FOLDED_SNAPSHOT_STUB) || text.includes(SNAPSHOT_STUB);
}

function isApprovalOrSettlementOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (APPROVAL_MARKERS.some((marker) => trimmed.startsWith(marker))) {
    return true;
  }
  if (
    SETTLEMENT_MARKERS.some((marker) => trimmed.startsWith(marker)) &&
    !SNAPSHOT_MARKERS.some((marker) => trimmed.includes(marker))
  ) {
    return true;
  }
  return false;
}

function isSnapshotUserMessage(
  message: AgentMessage,
  state: ConversationContextState | undefined
): message is UserMessage {
  if (message.role !== "user") return false;
  if (state?.summaryMessage === message) return false;
  if (state?.isMidRunMessage(message)) return false;
  const text = textOf(message.content);
  if (!text || isAlreadyFoldedSnapshot(text)) return false;
  if (isApprovalOrSettlementOnlyMessage(text)) return false;
  if (state?.runtimeTurns.get(message)?.snapshot) return true;
  return SNAPSHOT_MARKERS.some((marker) => text.includes(marker));
}

function extractSettlementBlock(prefix: string): string | undefined {
  for (const marker of SETTLEMENT_MARKERS) {
    const index = prefix.indexOf(marker);
    if (index >= 0) {
      return prefix.slice(index).trim();
    }
  }
  return undefined;
}

function foldSnapshotUserMessage(
  message: UserMessage,
  state: ConversationContextState | undefined
): UserMessage | undefined {
  const fullText = textOf(message.content);
  const turn = state?.runtimeTurns.get(message);
  if (turn?.snapshot) {
    const userMarkerIndex = USER_MESSAGE_MARKERS.map((marker) =>
      fullText.indexOf(marker)
    ).find((idx) => idx >= 0);
    const prefix =
      userMarkerIndex !== undefined && userMarkerIndex >= 0
        ? fullText.slice(0, userMarkerIndex)
        : fullText;
    const settlements = extractSettlementBlock(prefix);
    const rawBlocks =
      typeof turn.rawContent === "string"
        ? [{ type: "text" as const, text: turn.rawContent }]
        : turn.rawContent.map((block) => ({ ...block }));
    const headerBlocks: TextContent[] = [
      { type: "text", text: FOLDED_SNAPSHOT_STUB },
      ...(settlements ? [{ type: "text" as const, text: settlements }] : [])
    ];
    return {
      ...message,
      content: [...headerBlocks, ...rawBlocks]
    };
  }

  for (const marker of USER_MESSAGE_MARKERS) {
    const markerIndex = fullText.indexOf(marker);
    if (markerIndex >= 0) {
      const prefix = fullText.slice(0, markerIndex);
      const tail = fullText.slice(markerIndex);
      const settlements = extractSettlementBlock(prefix);
      const replacedText = [FOLDED_SNAPSHOT_STUB, settlements, tail]
        .filter(Boolean)
        .join("\n\n");
      if (typeof message.content === "string") {
        return { ...message, content: replacedText };
      }
      const nonTextBlocks = message.content
        .filter((block) => block.type !== "text")
        .map((block) => ({ ...block }));
      return {
        ...message,
        content: [{ type: "text", text: replacedText }, ...nonTextBlocks]
      };
    }
  }

  // Fallback for snapshot-only text blocks (e.g. external navigation blocks)
  if (typeof message.content === "string") {
    return { ...message, content: FOLDED_SNAPSHOT_STUB };
  }
  const nonTextBlocks = message.content
    .filter((block) => block.type !== "text")
    .map((block) => ({ ...block }));
  return {
    ...message,
    content: [{ type: "text", text: FOLDED_SNAPSHOT_STUB }, ...nonTextBlocks]
  };
}

function parseStatusFromOutcomeLine(
  line: string
): ProposalTerminalStatus | undefined {
  if (/用户已拒绝|rejected/i.test(line)) return "rejected";
  if (/版本冲突|conflict/i.test(line)) return "conflict";
  if (/保存失败|failed/i.test(line)) return "failed";
  if (/已被用户撤销|reverted/i.test(line)) return "reverted";
  if (/已保存|用户修改后保存|:\s*saved\b/i.test(line)) return "saved";
  return undefined;
}

function isProtectedNonTerminalStatus(
  status: ProposalFoldStatus | undefined
): boolean {
  return status === "pending" || status === "interrupted";
}

function isTerminalStatus(
  status: ProposalFoldStatus | undefined
): status is ProposalTerminalStatus {
  return (
    status === "rejected" ||
    status === "conflict" ||
    status === "superseded" ||
    status === "saved" ||
    status === "failed" ||
    status === "reverted"
  );
}

interface WriteCallRecord {
  call: ToolCall;
  assistantIndex: number;
  targetKey: string | undefined;
  titleHint: string | undefined;
  summaryHint: string | undefined;
}

function resolveProposalStatuses(
  messages: readonly AgentMessage[],
  explicitStatuses: Readonly<Record<string, ProposalFoldStatus>> | undefined
): Map<string, ProposalFoldStatus> {
  const statuses = new Map<string, ProposalFoldStatus>();
  if (explicitStatuses) {
    for (const [id, status] of Object.entries(explicitStatuses)) {
      statuses.set(id, status);
    }
  }

  const resultsById = new Map<string, ToolResultMessage>();
  for (const message of messages) {
    if (message.role === "toolResult") {
      resultsById.set(message.toolCallId, message);
    }
  }

  const writeRecords: WriteCallRecord[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role !== "assistant") continue;
    for (const block of message.content) {
      if (block.type !== "toolCall" || !isWriteTool(block.name)) continue;
      const args = block.arguments ?? {};
      const record: WriteCallRecord = {
        call: block,
        assistantIndex: index,
        targetKey: normalizedTargetKey(args),
        titleHint: stringArg(args, "title") ?? stringArg(args, "name"),
        summaryHint: stringArg(args, "summary")
      };
      writeRecords.push(record);

      if (statuses.has(block.id)) continue;
      const result = resultsById.get(block.id);
      if (!result) {
        // Unanswered tool call is still pending/in-flight.
        statuses.set(block.id, "pending");
        continue;
      }
      const resultText = textOf(result.content);
      if (
        /interrupted|中断待恢复|待恢复审阅|awaiting review|等待用户审批/i.test(
          resultText
        )
      ) {
        statuses.set(block.id, "pending");
      } else if (
        !result.isError &&
        (resultText.includes(AUTO_APPROVE_PROPOSAL_SUBMITTED) ||
          /submitted.*auto-save|已提交自动保存/i.test(resultText))
      ) {
        statuses.set(block.id, "saved");
      }
    }
  }

  // Parse approval/settlement user messages to update statuses of earlier write calls.
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role !== "user") continue;
    const text = textOf(message.content);
    const hasApproval = APPROVAL_MARKERS.some((marker) =>
      text.includes(marker)
    );
    const hasSettlement = SETTLEMENT_MARKERS.some((marker) =>
      text.includes(marker)
    );
    if (!hasApproval && !hasSettlement) continue;

    const outcomeLines = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("- "));
    if (!outcomeLines.length) continue;

    // Candidate writes immediately preceding this feedback message
    const priorWrites = writeRecords.filter(
      (record) => record.assistantIndex < index
    );
    if (!priorWrites.length) continue;

    // Try matching each outcome line to a write record (preferring most recent)
    for (const line of outcomeLines) {
      const parsedStatus = parseStatusFromOutcomeLine(line);
      if (!parsedStatus) continue;
      const matched = [...priorWrites].reverse().find((record) => {
        if (explicitStatuses?.[record.call.id] !== undefined) return false;
        if (
          record.summaryHint &&
          line.includes(record.summaryHint.slice(0, 24))
        ) {
          return true;
        }
        if (record.titleHint && line.includes(record.titleHint)) {
          return true;
        }
        if (record.targetKey && line.includes(record.targetKey)) {
          return true;
        }
        return false;
      });
      if (matched) {
        statuses.set(matched.call.id, parsedStatus);
      } else if (outcomeLines.length === 1) {
        // Single outcome line for the most recent preceding assistant turn's single write
        const lastAssistantIdx = priorWrites.at(-1)!.assistantIndex;
        const turnWrites = priorWrites.filter(
          (record) => record.assistantIndex === lastAssistantIdx
        );
        if (
          turnWrites.length === 1 &&
          explicitStatuses?.[turnWrites[0]!.call.id] === undefined
        ) {
          statuses.set(turnWrites[0]!.call.id, parsedStatus);
        }
      }
    }
  }

  // Mark earlier writes superseded by a later write to the same target,
  // unless explicitly protected as pending/interrupted.
  const latestByTarget = new Map<string, WriteCallRecord>();
  for (const record of writeRecords) {
    if (!record.targetKey) continue;
    const previous = latestByTarget.get(record.targetKey);
    if (previous) {
      const explicitPrev = explicitStatuses?.[previous.call.id];
      const currentPrevStatus = statuses.get(previous.call.id);
      if (
        !isProtectedNonTerminalStatus(explicitPrev) &&
        !isProtectedNonTerminalStatus(currentPrevStatus)
      ) {
        statuses.set(previous.call.id, "superseded");
      }
    }
    latestByTarget.set(record.targetKey, record);
  }

  return statuses;
}

function proseFoldPlaceholder(
  targetLabel: string,
  originalLength: number,
  status: ProposalTerminalStatus
): string {
  return `[已折叠正文内容：目标=${targetLabel}，原长度=${originalLength}字，最终状态=${status}，如需修改请重新读取当前版本]`;
}

function foldWriteProseValue(
  value: JsonValue | undefined,
  targetLabel: string,
  status: ProposalTerminalStatus,
  maxProseChars: number
): JsonValue | undefined {
  if (typeof value !== "string" || value.length <= maxProseChars) {
    return value;
  }
  if (value.startsWith("[已折叠正文内容：")) return value;
  return proseFoldPlaceholder(targetLabel, value.length, status);
}

function foldWriteCallArguments(
  args: JsonObject,
  targetLabel: string,
  status: ProposalTerminalStatus,
  maxProseChars: number
): JsonObject | undefined {
  let changed = false;
  const next: JsonObject = { ...args };

  for (const key of PROSE_ARG_KEYS) {
    const folded = foldWriteProseValue(
      args[key],
      targetLabel,
      status,
      maxProseChars
    );
    if (folded !== undefined && folded !== args[key]) {
      next[key] = folded;
      changed = true;
    }
  }

  if (Array.isArray(args.items)) {
    let itemsChanged = false;
    const nextItems = args.items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return item;
      }
      let itemChanged = false;
      const nextItem: JsonObject = { ...(item as JsonObject) };
      for (const key of ["content", "body", "brief", "state"] as const) {
        const folded = foldWriteProseValue(
          nextItem[key],
          targetLabel,
          status,
          maxProseChars
        );
        if (folded !== undefined && folded !== nextItem[key]) {
          nextItem[key] = folded;
          itemChanged = true;
        }
      }
      if (itemChanged) itemsChanged = true;
      return itemChanged ? nextItem : item;
    });
    if (itemsChanged) {
      next.items = nextItems;
      changed = true;
    }
  }

  if (
    args.documents &&
    typeof args.documents === "object" &&
    !Array.isArray(args.documents)
  ) {
    const documents: JsonObject = { ...(args.documents as JsonObject) };
    let docsChanged = false;
    for (const key of ["chapter_end_state", "handoff", "world_reveals"]) {
      const folded = foldWriteProseValue(
        documents[key],
        targetLabel,
        status,
        maxProseChars
      );
      if (folded !== undefined && folded !== documents[key]) {
        documents[key] = folded;
        docsChanged = true;
      }
    }
    if (Array.isArray(documents.characters)) {
      let charsChanged = false;
      const nextChars = documents.characters.map((character) => {
        if (
          !character ||
          typeof character !== "object" ||
          Array.isArray(character)
        ) {
          return character;
        }
        let charChanged = false;
        const nextChar: JsonObject = { ...(character as JsonObject) };
        for (const key of ["current_state", "history"]) {
          const folded = foldWriteProseValue(
            nextChar[key],
            targetLabel,
            status,
            maxProseChars
          );
          if (folded !== undefined && folded !== nextChar[key]) {
            nextChar[key] = folded;
            charChanged = true;
          }
        }
        if (charChanged) charsChanged = true;
        return charChanged ? nextChar : character;
      });
      if (charsChanged) {
        documents.characters = nextChars;
        docsChanged = true;
      }
    }
    if (docsChanged) {
      next.documents = documents;
      changed = true;
    }
  }

  return changed ? next : undefined;
}

function countUserTurnsAfter(
  messages: readonly AgentMessage[],
  fromIndex: number,
  state: ConversationContextState | undefined
): number {
  let turns = 0;
  for (let index = fromIndex + 1; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role !== "user") continue;
    if (state?.isMidRunMessage(message)) continue;
    const text = textOf(message.content);
    if (APPROVAL_MARKERS.some((marker) => text.trim().startsWith(marker))) {
      continue;
    }
    turns += 1;
  }
  return turns;
}

/**
 * Stage 0 deterministic event-driven context folding.
 *
 * Pure and immutable: never mutates the input messages array or any nested
 * message objects. Operates only on the model projection stream before
 * token budgeting and provider dispatch.
 */
export function foldSupersededContext(
  messages: readonly AgentMessage[],
  options: FoldContextOptions = {}
): FoldContextResult {
  const enabled = options.enabled ?? ENABLE_EVENT_DRIVEN_FOLDING;
  if (!enabled || messages.length === 0) {
    return {
      messages: messages.slice(),
      changed: false,
      foldedSnapshots: 0,
      foldedProposals: 0,
      foldedReads: 0,
      foldedReadToolCallIds: []
    };
  }

  const state = options.state;
  const savedMinTurns = options.savedMinTurns ?? DEFAULT_SAVED_MIN_TURNS;
  const maxProseChars = options.maxProseChars ?? DEFAULT_MAX_PROSE_CHARS;
  const minReadChars = options.minReadChars ?? DEFAULT_MIN_READ_CHARS;
  const protectFrom = options.protectFrom ?? messages.length;

  // Rule A: locate all snapshot-bearing user messages; keep only the latest one.
  const snapshotIndices: number[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    if (isSnapshotUserMessage(messages[index]!, state)) {
      snapshotIndices.push(index);
    }
  }
  const latestSnapshotIndex =
    snapshotIndices.length >= 2 ? snapshotIndices.at(-1)! : -1;
  const foldableSnapshotIndices = new Set(
    latestSnapshotIndex >= 0
      ? snapshotIndices.slice(0, -1).filter((idx) => idx < protectFrom)
      : []
  );

  // Rule B: resolve proposal terminal statuses.
  const proposalStatuses = resolveProposalStatuses(
    messages,
    options.proposalStatuses
  );

  // Rule C: locate duplicate full reads; keep the latest full read per target.
  const calls = toolCallsById(messages);
  const fullReadsByKey = new Map<string, number[]>();
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role !== "toolResult") continue;
    const call = calls.get(message.toolCallId);
    if (!call) continue;
    const key = isFullReadCall(call, message);
    if (!key) continue;
    const list = fullReadsByKey.get(key) ?? [];
    list.push(index);
    fullReadsByKey.set(key, list);
  }
  const foldableReadIndices = new Map<number, string>();
  for (const [key, indices] of fullReadsByKey) {
    if (indices.length < 2) continue;
    const targetLabel = key.split("::")[1] ?? key;
    for (const idx of indices.slice(0, -1)) {
      if (idx < protectFrom) {
        foldableReadIndices.set(idx, targetLabel);
      }
    }
  }

  let changed = false;
  let foldedSnapshots = 0;
  let foldedProposals = 0;
  let foldedReads = 0;
  const foldedReadToolCallIds: string[] = [];

  const next = messages.map((message, index): AgentMessage => {
    if (index >= protectFrom) return message;
    if (message === state?.summaryMessage) return message;

    // Rule A: fold superseded workspace/navigation snapshot.
    if (message.role === "user" && foldableSnapshotIndices.has(index)) {
      const replacement = foldSnapshotUserMessage(message, state);
      if (replacement) {
        changed = true;
        foldedSnapshots += 1;
        return replacement;
      }
      return message;
    }

    // Rule B: fold terminal write proposal prose arguments.
    if (message.role === "assistant") {
      // Respect provider signatures binding thought/call payloads.
      if (
        message.content.some(
          (block) =>
            (block.type === "toolCall" && block.thoughtSignature) ||
            (block.type === "thinking" && block.thinkingSignature)
        )
      ) {
        return message;
      }
      let assistantChanged = false;
      const nextContent: AssistantMessage["content"] = message.content.map(
        (block) => {
          if (block.type !== "toolCall" || !isWriteTool(block.name)) {
            return block;
          }
          const status = proposalStatuses.get(block.id);
          if (!isTerminalStatus(status)) return block;
          if (status === "saved") {
            const turnsAfter = countUserTurnsAfter(messages, index, state);
            if (turnsAfter < savedMinTurns) return block;
          }
          const args = block.arguments ?? {};
          const targetLabel =
            stringArg(args, "title") ?? normalizedTargetKey(args) ?? block.name;
          const foldedArgs = foldWriteCallArguments(
            args,
            targetLabel,
            status,
            maxProseChars
          );
          if (!foldedArgs) return block;
          assistantChanged = true;
          foldedProposals += 1;
          return { ...block, arguments: foldedArgs };
        }
      );
      if (!assistantChanged) return message;
      changed = true;
      const updated: AssistantMessage = { ...message, content: nextContent };
      delete updated.responseId;
      return updated;
    }

    // Rule C: fold earlier duplicate full read results.
    if (message.role === "toolResult" && foldableReadIndices.has(index)) {
      const text = textOf(message.content);
      if (
        text.length <= minReadChars ||
        text.startsWith("[已折叠历史全文读取：")
      ) {
        return message;
      }
      const targetLabel = foldableReadIndices.get(index)!;
      changed = true;
      foldedReads += 1;
      foldedReadToolCallIds.push(message.toolCallId);
      return {
        ...message,
        content: [
          {
            type: "text",
            text: `[已折叠历史全文读取：目标=${targetLabel}，原长度=${text.length}字，见后续更新版本读取结果]`
          }
        ]
      };
    }

    return message;
  });

  return {
    messages: next,
    changed,
    foldedSnapshots,
    foldedProposals,
    foldedReads,
    foldedReadToolCallIds
  };
}

import type {
  AgentRuntimeRef,
  AgentUsage,
  AntigravityMappedSubagent,
  AntigravitySubagentModelTier
} from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";

type ToolCompletedDetails = Extract<
  AgentRuntimeEvent,
  { type: "agent.tool_completed" }
>["payload"]["details"];
import { nowIso } from "@deepwrite/shared";
import {
  DW_MCP_TOOL_PREFIX,
  deepwriteMcpCall,
  record
} from "./antigravity-permission";

const MAX_TOOL_TEXT = 4_000;
const MAX_SUBAGENT_ID = 120;
const MAX_SUBAGENT_NAME = 80;
const MAX_SUBAGENT_TASK = 20_000;
const MAX_SUBAGENT_SUMMARY = 20_000;
const MAX_SUBAGENT_ERROR = 4_000;
const NORMAL_STOP_REASONS = [
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "stop"
];

export interface AntigravityEventsOptions {
  subagents?: readonly AntigravityMappedSubagent[];
}

export interface AntigravitySubagentCompletion {
  status: "completed" | "error" | "aborted";
  summary?: string;
  errorMessage?: string;
}

export interface AntigravitySubagentBindMeta {
  typeName?: string;
  role?: string;
  prompt?: string;
  requestedModel?: string;
}

interface SubagentIdentity {
  subagentId: string;
  name: string;
  nativeName?: string;
  modelTier?: AntigravitySubagentModelTier;
}

interface TrackedSubagent extends SubagentIdentity {
  parentToolCallId: string;
  subagentRunId: string;
  task: string;
  runtime: AgentRuntimeRef;
  conversationId?: string;
  status: "running" | "completed" | "error" | "aborted";
  activeTools: Map<string, string>;
  completedTools: Set<string>;
  toolResults: Map<string, string>;
  wireToolsPendingTranscriptMatch: string[];
  usage: AgentUsage;
  hasUsage: boolean;
  lastResponseText: string;
  emittedMessageDelta: boolean;
}

function safeTokenCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

/** ACP `usage_update` reports the live context window as `used` / `size`. */
function contextFrom(
  value: Record<string, unknown>
): { usedTokens: number; contextWindow: number } | undefined {
  const { used, size } = value;
  if (
    typeof used !== "number" ||
    typeof size !== "number" ||
    !Number.isSafeInteger(used) ||
    !Number.isSafeInteger(size) ||
    used < 0 ||
    size <= 0
  )
    return undefined;
  return { usedTokens: used, contextWindow: size };
}

function usageFrom(value: unknown): AgentUsage | undefined {
  const usage = record(value);
  if (
    typeof usage.inputTokens !== "number" &&
    typeof usage.outputTokens !== "number"
  )
    return undefined;
  const inputTokens = safeTokenCount(usage.inputTokens);
  const outputTokens = safeTokenCount(usage.outputTokens);
  const cacheReadTokens = safeTokenCount(
    usage.cachedReadTokens ?? usage.cacheReadTokens
  );
  const cacheWriteTokens = safeTokenCount(
    usage.cachedWriteTokens ?? usage.cacheWriteTokens
  );
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens:
      safeTokenCount(usage.totalTokens) ||
      inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  };
}

function clampNonEmpty(
  value: string | undefined,
  maxLength: number,
  fallback: string
): string {
  const trimmed = value?.trim() ?? "";
  return (trimmed || fallback).slice(0, maxLength);
}

function stringField(
  source: Record<string, unknown>,
  names: readonly string[]
): string | undefined {
  for (const name of names) {
    const value = source[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const normalized = new Set(
    names.map((name) => name.toLowerCase().replace(/_/gu, ""))
  );
  for (const [key, value] of Object.entries(source)) {
    if (
      normalized.has(key.toLowerCase().replace(/_/gu, "")) &&
      typeof value === "string" &&
      value.trim()
    ) {
      return value.trim();
    }
  }
  return undefined;
}

function extractToolSummary(update: Record<string, unknown>): string {
  const blocks = Array.isArray(update.content) ? update.content : [];
  return blocks
    .map((value) => {
      const item = record(value);
      const block = record(item.content);
      return typeof block.text === "string" ? block.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

function splitChildToolCallId(toolCallId: string): string | undefined {
  const separator = toolCallId.indexOf(":");
  if (separator <= 0 || separator === toolCallId.length - 1) return undefined;
  return toolCallId.slice(0, separator);
}

function unwrapToolDisplay(tool: Record<string, unknown>): {
  toolName: string;
  args: unknown;
} {
  const rawName =
    typeof tool.name === "string"
      ? tool.name
      : typeof tool.title === "string"
        ? tool.title
        : "Antigravity";
  const call = deepwriteMcpCall(tool);
  const toolName =
    call?.name ||
    rawName.replace(new RegExp(`^${DW_MCP_TOOL_PREFIX}`, "u"), "") ||
    "Antigravity";
  return {
    toolName,
    args: call ? call.args : (tool.rawInput ?? tool.args ?? {})
  };
}

/**
 * Parses the Antigravity `AGENTS.md` subagent roster section produced by
 * `buildWorkMappingSources`, used as a lightweight lookup for display names
 * when only mapping sources are available (such as cloud Official Agent runs).
 */
export function parseAntigravitySubagentRoster(
  agentsMd: string
): AntigravityMappedSubagent[] {
  const marker = "Available subagents";
  const start = agentsMd.indexOf(marker);
  if (start < 0) return [];
  const lines = agentsMd.slice(start).split(/\r?\n/u).slice(1);
  const members: AntigravityMappedSubagent[] = [];
  for (const line of lines) {
    const match = /^- ("(?:[^"\\]|\\.)*"):\s*([a-z0-9][a-z0-9-]*)\s*$/u.exec(
      line.trim()
    );
    if (!match) {
      if (members.length > 0 && line.trim() !== "") break;
      continue;
    }
    try {
      const parsedName = JSON.parse(match[1]!) as unknown;
      const nativeName = match[2]!;
      if (typeof parsedName === "string" && parsedName.trim()) {
        members.push({
          id: nativeName.slice(0, MAX_SUBAGENT_ID),
          name: parsedName.trim().slice(0, MAX_SUBAGENT_NAME),
          nativeName: nativeName.slice(0, MAX_SUBAGENT_ID)
        });
      }
    } catch {
      continue;
    }
  }
  return members;
}

export function createAntigravityEvents(
  ids: { runId: string; sessionId: string },
  runtime: AgentRuntimeRef,
  emit: (event: AgentRuntimeEvent) => void,
  options: AntigravityEventsOptions = {}
) {
  const messageId = `${ids.runId}_assistant`;
  const turnId = `${ids.runId}:antigravity`;
  const activeTools = new Map<string, string>();
  const completedTools = new Set<string>();
  const toolResults = new Map<string, string>();
  // Structured results (graph proposals) that drive chat cards.
  const toolDetails = new Map<string, NonNullable<ToolCompletedDetails>>();
  const subagentCatalogByNativeName = new Map<
    string,
    AntigravityMappedSubagent
  >();
  const subagentCatalogByName = new Map<string, AntigravityMappedSubagent>();
  for (const member of options.subagents ?? []) {
    subagentCatalogByNativeName.set(member.nativeName, member);
    subagentCatalogByNativeName.set(member.nativeName.toLowerCase(), member);
    subagentCatalogByName.set(member.name, member);
  }
  const allSubagents: TrackedSubagent[] = [];
  const subagentsByParentToolCall = new Map<string, TrackedSubagent>();
  const activeSubagentByConversation = new Map<string, TrackedSubagent>();
  const knownIdentityByConversation = new Map<string, SubagentIdentity>();
  let content = "";
  let thinking = "";
  let usage: AgentUsage | undefined;
  let context: { usedTokens: number; contextWindow: number } | undefined;
  let hadToolCall = false;

  const resolveIdentity = (
    typeName?: string,
    role?: string,
    conversationId?: string
  ): SubagentIdentity => {
    const trimmedType = typeName?.trim();
    const trimmedRole = role?.trim();
    const catalogHit =
      (trimmedType
        ? (subagentCatalogByNativeName.get(trimmedType) ??
          subagentCatalogByNativeName.get(trimmedType.toLowerCase()))
        : undefined) ??
      (trimmedRole ? subagentCatalogByName.get(trimmedRole) : undefined);
    if (catalogHit) {
      return {
        subagentId: clampNonEmpty(catalogHit.id, MAX_SUBAGENT_ID, "subagent"),
        name: clampNonEmpty(catalogHit.name, MAX_SUBAGENT_NAME, "Subagent"),
        nativeName: catalogHit.nativeName,
        ...(catalogHit.modelTier ? { modelTier: catalogHit.modelTier } : {})
      };
    }
    const known = conversationId
      ? knownIdentityByConversation.get(conversationId)
      : undefined;
    if (known) return known;
    return {
      subagentId: clampNonEmpty(
        trimmedType || trimmedRole,
        MAX_SUBAGENT_ID,
        "subagent"
      ),
      name: clampNonEmpty(
        trimmedRole || trimmedType,
        MAX_SUBAGENT_NAME,
        "Subagent"
      ),
      ...(trimmedType ? { nativeName: trimmedType } : {})
    };
  };

  const subagentBase = (tracked: TrackedSubagent) => ({
    parentToolCallId: tracked.parentToolCallId,
    subagentRunId: tracked.subagentRunId,
    subagentId: tracked.subagentId,
    name: tracked.name,
    runtime: { ...tracked.runtime }
  });

  const initialSubagentRuntime = (
    identity: SubagentIdentity,
    explicitModelArg?: string
  ): AgentRuntimeRef => {
    const normalizedArg = explicitModelArg?.trim();
    const requestedModel =
      normalizedArg && normalizedArg !== "inherit"
        ? normalizedArg.slice(0, 200)
        : (identity.modelTier ?? runtime.model);
    return {
      provider: runtime.provider,
      model: requestedModel,
      mode: runtime.mode,
      ...(runtime.configId ? { configId: runtime.configId } : {}),
      requestedModel
    };
  };

  const startTrackedSubagent = (params: {
    parentToolCallId: string;
    typeName?: string;
    role?: string;
    prompt?: string;
    requestedModel?: string;
    conversationId?: string;
  }): TrackedSubagent => {
    const existing = subagentsByParentToolCall.get(params.parentToolCallId);
    if (existing) {
      if (params.conversationId && !existing.conversationId) {
        existing.conversationId = params.conversationId;
        activeSubagentByConversation.set(params.conversationId, existing);
        knownIdentityByConversation.set(params.conversationId, {
          subagentId: existing.subagentId,
          name: existing.name,
          ...(existing.nativeName ? { nativeName: existing.nativeName } : {}),
          ...(existing.modelTier ? { modelTier: existing.modelTier } : {})
        });
      }
      return existing;
    }
    const identity = resolveIdentity(
      params.typeName,
      params.role,
      params.conversationId
    );
    const task = clampNonEmpty(
      params.prompt || params.role || identity.name,
      MAX_SUBAGENT_TASK,
      identity.name
    );
    const tracked: TrackedSubagent = {
      parentToolCallId: params.parentToolCallId,
      subagentRunId: `ag_sub:${params.parentToolCallId}`,
      subagentId: identity.subagentId,
      name: identity.name,
      ...(identity.nativeName ? { nativeName: identity.nativeName } : {}),
      ...(identity.modelTier ? { modelTier: identity.modelTier } : {}),
      task,
      runtime: initialSubagentRuntime(identity, params.requestedModel),
      ...(params.conversationId
        ? { conversationId: params.conversationId }
        : {}),
      status: "running",
      activeTools: new Map(),
      completedTools: new Set(),
      toolResults: new Map(),
      wireToolsPendingTranscriptMatch: [],
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0
      },
      hasUsage: false,
      lastResponseText: "",
      emittedMessageDelta: false
    };
    allSubagents.push(tracked);
    subagentsByParentToolCall.set(tracked.parentToolCallId, tracked);
    if (tracked.conversationId) {
      activeSubagentByConversation.set(tracked.conversationId, tracked);
      knownIdentityByConversation.set(tracked.conversationId, {
        subagentId: tracked.subagentId,
        name: tracked.name,
        ...(tracked.nativeName ? { nativeName: tracked.nativeName } : {})
      });
    }
    emit({
      type: "subagent.started",
      ...ids,
      payload: {
        ...subagentBase(tracked),
        task: tracked.task
      }
    });
    return tracked;
  };

  const finishTrackedSubagent = (
    tracked: TrackedSubagent,
    outcome: AntigravitySubagentCompletion
  ) => {
    if (tracked.status !== "running") return;
    const summaryText = (outcome.summary ?? tracked.lastResponseText).trim();
    if (
      outcome.status === "completed" &&
      summaryText &&
      !tracked.emittedMessageDelta
    ) {
      tracked.emittedMessageDelta = true;
      tracked.lastResponseText = summaryText;
      emit({
        type: "subagent.activity",
        ...ids,
        payload: {
          ...subagentBase(tracked),
          activity: {
            type: "message_delta",
            delta: summaryText
          }
        }
      });
    }
    tracked.status = outcome.status;
    tracked.activeTools.clear();
    tracked.toolResults.clear();
    const errorMessage = outcome.errorMessage
      ?.trim()
      .slice(0, MAX_SUBAGENT_ERROR);
    emit({
      type: "subagent.completed",
      ...ids,
      payload: {
        ...subagentBase(tracked),
        status: outcome.status,
        summary: summaryText.slice(0, MAX_SUBAGENT_SUMMARY),
        ...(errorMessage ? { errorMessage } : {}),
        ...(tracked.hasUsage ? { usage: { ...tracked.usage } } : {})
      }
    });
  };

  const resolveSubagentForWireTool = (
    toolCallId: string
  ): TrackedSubagent | undefined => {
    const childConversationId = splitChildToolCallId(toolCallId);
    if (!childConversationId) return undefined;
    const bound = activeSubagentByConversation.get(childConversationId);
    if (bound) return bound;
    const unbound = allSubagents.filter(
      (candidate) => candidate.status === "running" && !candidate.conversationId
    );
    if (unbound.length === 1) {
      const only = unbound[0]!;
      only.conversationId = childConversationId;
      activeSubagentByConversation.set(childConversationId, only);
      knownIdentityByConversation.set(childConversationId, {
        subagentId: only.subagentId,
        name: only.name,
        ...(only.nativeName ? { nativeName: only.nativeName } : {})
      });
      return only;
    }
    return undefined;
  };

  const subagentWireToolStarted = (
    tracked: TrackedSubagent,
    tool: Record<string, unknown>
  ) => {
    if (
      typeof tool.toolCallId !== "string" ||
      !tool.toolCallId ||
      tracked.activeTools.has(tool.toolCallId) ||
      tracked.completedTools.has(tool.toolCallId)
    )
      return;
    const { toolName, args } = unwrapToolDisplay(tool);
    tracked.activeTools.set(tool.toolCallId, toolName);
    tracked.wireToolsPendingTranscriptMatch.push(toolName);
    hadToolCall = true;
    emit({
      type: "subagent.activity",
      ...ids,
      payload: {
        ...subagentBase(tracked),
        activity: {
          type: "tool_requested",
          toolCallId: tool.toolCallId,
          toolName,
          args
        }
      }
    });
  };

  const subagentWireToolCompleted = (
    tracked: TrackedSubagent,
    toolCallId: string,
    resultSummary: string,
    isError: boolean
  ) => {
    const toolName = tracked.activeTools.get(toolCallId);
    if (!toolName) return;
    tracked.activeTools.delete(toolCallId);
    tracked.completedTools.add(toolCallId);
    tracked.toolResults.delete(toolCallId);
    emit({
      type: "subagent.activity",
      ...ids,
      payload: {
        ...subagentBase(tracked),
        activity: {
          type: "tool_completed",
          toolCallId,
          toolName,
          resultSummary: resultSummary.slice(0, MAX_TOOL_TEXT),
          isError
        }
      }
    });
  };

  const toolStarted = (tool: Record<string, unknown>) => {
    if (
      typeof tool.toolCallId !== "string" ||
      !tool.toolCallId ||
      activeTools.has(tool.toolCallId) ||
      completedTools.has(tool.toolCallId)
    )
      return;
    const { toolName, args } = unwrapToolDisplay(tool);
    activeTools.set(tool.toolCallId, toolName);
    hadToolCall = true;
    emit({
      type: "agent.tool_requested",
      ...ids,
      payload: {
        toolCallId: tool.toolCallId,
        toolName,
        args,
        runtime
      }
    });
  };

  const toolCompleted = (
    toolCallId: string,
    resultSummary: string,
    isError: boolean
  ) => {
    const toolName = activeTools.get(toolCallId);
    if (!toolName) return;
    activeTools.delete(toolCallId);
    completedTools.add(toolCallId);
    toolResults.delete(toolCallId);
    const details = isError ? undefined : toolDetails.get(toolCallId);
    toolDetails.delete(toolCallId);
    emit({
      type: "agent.tool_completed",
      ...ids,
      payload: {
        toolCallId,
        toolName,
        ...(details ? { details } : {}),
        resultSummary: resultSummary.slice(0, MAX_TOOL_TEXT),
        isError,
        runtime
      }
    });
  };

  const handleDelegationToolUpdate = (
    update: Record<string, unknown>
  ): boolean => {
    const toolCallId =
      typeof update.toolCallId === "string" ? update.toolCallId : "";
    if (!toolCallId) return false;
    const rawName = typeof update.name === "string" ? update.name : "";
    const args = record(update.rawInput ?? update.args);
    const isInvoke = rawName === "invoke_subagent";
    const recipient =
      rawName === "send_message"
        ? stringField(args, ["Recipient", "recipient"])
        : undefined;
    const isFollowUpMessage =
      Boolean(recipient) &&
      (knownIdentityByConversation.has(recipient!) ||
        activeSubagentByConversation.has(recipient!));
    if (!isInvoke && !isFollowUpMessage) return false;

    const alreadyStarted = subagentsByParentToolCall.has(toolCallId);
    toolStarted(update);
    const typeName = isInvoke
      ? stringField(args, ["TypeName", "typeName", "type_name"])
      : undefined;
    const role = isInvoke ? stringField(args, ["Role", "role"]) : undefined;
    const requestedModel = isInvoke
      ? stringField(args, ["Model", "model"])
      : undefined;
    const prompt = isInvoke
      ? stringField(args, ["Prompt", "prompt"])
      : stringField(args, ["Message", "message"]);
    const tracked = alreadyStarted
      ? subagentsByParentToolCall.get(toolCallId)!
      : isInvoke
        ? startTrackedSubagent({
            parentToolCallId: toolCallId,
            ...(typeName ? { typeName } : {}),
            ...(role ? { role } : {}),
            ...(prompt ? { prompt } : {}),
            ...(requestedModel ? { requestedModel } : {})
          })
        : startTrackedSubagent({
            parentToolCallId: toolCallId,
            conversationId: recipient!,
            ...(prompt ? { prompt } : {})
          });

    if (update.status === "completed" || update.status === "failed") {
      const summary = extractToolSummary(update);
      const isError = update.status === "failed";
      toolCompleted(
        toolCallId,
        summary ||
          toolResults.get(toolCallId) ||
          (isError ? "Subagent failed to start." : "Subagent started."),
        isError
      );
      if (isError) {
        finishTrackedSubagent(tracked, {
          status: "error",
          summary: "",
          errorMessage: summary || "Subagent failed to start."
        });
      }
    }
    return true;
  };

  const settleRunningSubagents = (
    status: "completed" | "error" | "aborted",
    errorMessage?: string
  ) => {
    for (const tracked of allSubagents) {
      if (tracked.status !== "running") continue;
      finishTrackedSubagent(tracked, {
        status,
        summary: status === "completed" ? tracked.lastResponseText : "",
        ...(errorMessage ? { errorMessage } : {})
      });
    }
  };

  return {
    start() {
      emit({
        type: "agent.turn_started",
        ...ids,
        payload: { messageId, turnId, attempt: 1, maxAttempts: 1, runtime }
      });
    },
    update(raw: unknown) {
      const update = record(raw);
      if (
        update.sessionUpdate === "agent_message_chunk" ||
        update.sessionUpdate === "agent_thought_chunk"
      ) {
        const block = record(update.content);
        if (
          block.type !== "text" ||
          typeof block.text !== "string" ||
          !block.text
        )
          return;
        if (update.sessionUpdate === "agent_message_chunk")
          content += block.text;
        else thinking += block.text;
        emit({
          type:
            update.sessionUpdate === "agent_message_chunk"
              ? "agent.delta"
              : "agent.thinking_delta",
          ...ids,
          payload: { messageId, delta: block.text, runtime }
        });
      } else if (
        update.sessionUpdate === "tool_call" ||
        update.sessionUpdate === "tool_call_update"
      ) {
        if (handleDelegationToolUpdate(update)) return;
        const child =
          typeof update.toolCallId === "string"
            ? resolveSubagentForWireTool(update.toolCallId)
            : undefined;
        if (child) {
          subagentWireToolStarted(child, update);
          if (
            (update.status === "completed" || update.status === "failed") &&
            typeof update.toolCallId === "string"
          ) {
            const summary = extractToolSummary(update);
            subagentWireToolCompleted(
              child,
              update.toolCallId,
              summary ||
                child.toolResults.get(update.toolCallId) ||
                (update.status === "failed"
                  ? "Tool failed."
                  : "Tool completed."),
              update.status === "failed"
            );
          }
          return;
        }
        toolStarted(update);
        if (
          (update.status === "completed" || update.status === "failed") &&
          typeof update.toolCallId === "string"
        ) {
          const summary = extractToolSummary(update);
          toolCompleted(
            update.toolCallId,
            summary ||
              toolResults.get(update.toolCallId) ||
              (update.status === "failed" ? "Tool failed." : "Tool completed."),
            update.status === "failed"
          );
        }
      } else if (update.sessionUpdate === "usage_update") {
        usage = usageFrom(update.usage ?? update) ?? usage;
        context = contextFrom(update) ?? context;
      }
    },
    /** Native ACP completions omit DeepWrite MCP results, so keep ours. */
    toolResult(
      toolCallId: string,
      summary: string,
      details?: ToolCompletedDetails
    ) {
      if (activeTools.has(toolCallId)) {
        toolResults.set(toolCallId, summary);
        if (details) toolDetails.set(toolCallId, details);
        // The review card is built from this completion, while the SDK call
        // stays open until the review ends. Publish it before the approval
        // request; the later native completion is dropped by toolCallId.
        if (details?.kind === "work-graph-patch-proposal")
          toolCompleted(toolCallId, summary, false);
        return;
      }
      for (const tracked of allSubagents) {
        if (tracked.activeTools.has(toolCallId)) {
          tracked.toolResults.set(toolCallId, summary);
          return;
        }
      }
    },
    denied(tool: Record<string, unknown>, reason: string, english: boolean) {
      const summary = `${english ? "Denied" : "已拒绝"}: ${reason}`;
      const child =
        typeof tool.toolCallId === "string"
          ? resolveSubagentForWireTool(tool.toolCallId)
          : undefined;
      if (child && typeof tool.toolCallId === "string") {
        subagentWireToolStarted(child, tool);
        subagentWireToolCompleted(child, tool.toolCallId, summary, true);
        return;
      }
      toolStarted(tool);
      if (typeof tool.toolCallId === "string")
        toolCompleted(tool.toolCallId, summary, true);
    },
    bindSubagentConversation(
      parentToolCallId: string,
      conversationId: string,
      meta: AntigravitySubagentBindMeta = {}
    ) {
      if (!parentToolCallId || !conversationId) return;
      const existingByParent = subagentsByParentToolCall.get(parentToolCallId);
      if (existingByParent) {
        existingByParent.conversationId = conversationId;
        activeSubagentByConversation.set(conversationId, existingByParent);
        knownIdentityByConversation.set(conversationId, {
          subagentId: existingByParent.subagentId,
          name: existingByParent.name,
          ...(existingByParent.nativeName
            ? { nativeName: existingByParent.nativeName }
            : {})
        });
        return;
      }
      startTrackedSubagent({
        parentToolCallId,
        conversationId,
        ...(meta.typeName ? { typeName: meta.typeName } : {}),
        ...(meta.role ? { role: meta.role } : {}),
        ...(meta.prompt ? { prompt: meta.prompt } : {}),
        ...(meta.requestedModel ? { requestedModel: meta.requestedModel } : {})
      });
    },
    subagentModelObserved(conversationId: string, model: string) {
      const tracked = activeSubagentByConversation.get(conversationId);
      const observedModel = model.trim().slice(0, 200);
      if (!tracked || tracked.status !== "running" || !observedModel) return;
      tracked.runtime = {
        ...tracked.runtime,
        model: observedModel,
        observedModel
      };
    },
    rememberSubagentConversation(
      conversationId: string,
      meta: Pick<AntigravitySubagentBindMeta, "typeName" | "role"> = {}
    ) {
      if (!conversationId || knownIdentityByConversation.has(conversationId))
        return;
      knownIdentityByConversation.set(
        conversationId,
        resolveIdentity(meta.typeName, meta.role)
      );
    },
    subagentThinking(conversationId: string, delta: string) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running" || !delta) return;
      emit({
        type: "subagent.activity",
        ...ids,
        payload: {
          ...subagentBase(tracked),
          activity: {
            type: "thinking_delta",
            delta
          }
        }
      });
    },
    subagentMessage(conversationId: string, delta: string) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running" || !delta) return;
      tracked.lastResponseText = tracked.lastResponseText
        ? `${tracked.lastResponseText}\n\n${delta}`
        : delta;
      tracked.emittedMessageDelta = true;
      emit({
        type: "subagent.activity",
        ...ids,
        payload: {
          ...subagentBase(tracked),
          activity: {
            type: "message_delta",
            delta
          }
        }
      });
    },
    subagentTaskUpdated(
      conversationId: string,
      task: string,
      meta?: Pick<AntigravitySubagentBindMeta, "typeName" | "role">
    ) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running") return;
      const previousName = tracked.name;
      let identityChanged = false;
      if (meta?.typeName || meta?.role) {
        const nextIdentity = resolveIdentity(meta.typeName, meta.role);
        if (
          nextIdentity.subagentId !== tracked.subagentId ||
          nextIdentity.name !== tracked.name ||
          nextIdentity.nativeName !== tracked.nativeName
        ) {
          tracked.subagentId = nextIdentity.subagentId;
          tracked.name = nextIdentity.name;
          if (nextIdentity.nativeName)
            tracked.nativeName = nextIdentity.nativeName;
          else delete tracked.nativeName;
          if (nextIdentity.modelTier)
            tracked.modelTier = nextIdentity.modelTier;
          else delete tracked.modelTier;
          knownIdentityByConversation.set(conversationId, nextIdentity);
          identityChanged = true;
        }
      }
      const nextTask = task.trim().slice(0, MAX_SUBAGENT_TASK);
      const taskChanged = Boolean(nextTask) && nextTask !== tracked.task;
      if (!taskChanged && !identityChanged) return;
      if (taskChanged) {
        tracked.task = nextTask;
      } else if (identityChanged && tracked.task === previousName) {
        tracked.task = tracked.name;
      }
      emit({
        type: "subagent.started",
        ...ids,
        payload: {
          ...subagentBase(tracked),
          task: tracked.task
        }
      });
    },
    consumeWireSubagentTool(
      conversationId: string,
      rawToolName: string,
      rawArgs: unknown
    ): boolean {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running") return false;
      const { toolName } = unwrapToolDisplay({
        name: rawToolName,
        kind: "other",
        args: rawArgs
      });
      const wireIndex =
        tracked.wireToolsPendingTranscriptMatch.indexOf(toolName);
      if (wireIndex < 0) return false;
      tracked.wireToolsPendingTranscriptMatch.splice(wireIndex, 1);
      return true;
    },
    subagentToolStarted(
      conversationId: string,
      toolCallId: string,
      rawToolName: string,
      rawArgs: unknown
    ): boolean {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (
        !tracked ||
        tracked.status !== "running" ||
        !toolCallId ||
        tracked.activeTools.has(toolCallId) ||
        tracked.completedTools.has(toolCallId)
      )
        return false;
      const { toolName, args } = unwrapToolDisplay({
        name: rawToolName,
        kind: "other",
        args: rawArgs
      });
      const wireIndex =
        tracked.wireToolsPendingTranscriptMatch.indexOf(toolName);
      if (wireIndex >= 0) {
        tracked.wireToolsPendingTranscriptMatch.splice(wireIndex, 1);
        return false;
      }
      tracked.activeTools.set(toolCallId, toolName);
      hadToolCall = true;
      emit({
        type: "subagent.activity",
        ...ids,
        payload: {
          ...subagentBase(tracked),
          activity: {
            type: "tool_requested",
            toolCallId,
            toolName,
            args
          }
        }
      });
      return true;
    },
    subagentToolCompleted(
      conversationId: string,
      toolCallId: string,
      resultSummary: string,
      isError: boolean
    ) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running") return;
      subagentWireToolCompleted(tracked, toolCallId, resultSummary, isError);
    },
    subagentUsage(conversationId: string, delta: Partial<AgentUsage>) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked || tracked.status !== "running") return;
      const inputTokens = safeTokenCount(delta.inputTokens);
      const outputTokens = safeTokenCount(delta.outputTokens);
      const cacheReadTokens = safeTokenCount(delta.cacheReadTokens);
      const cacheWriteTokens = safeTokenCount(delta.cacheWriteTokens);
      const added =
        inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
      if (added <= 0) return;
      tracked.usage.inputTokens += inputTokens;
      tracked.usage.outputTokens += outputTokens;
      tracked.usage.cacheReadTokens += cacheReadTokens;
      tracked.usage.cacheWriteTokens += cacheWriteTokens;
      tracked.usage.totalTokens =
        tracked.usage.inputTokens +
        tracked.usage.outputTokens +
        tracked.usage.cacheReadTokens +
        tracked.usage.cacheWriteTokens;
      tracked.hasUsage = true;
    },
    subagentCompleted(
      conversationId: string,
      outcome: AntigravitySubagentCompletion
    ) {
      const tracked = activeSubagentByConversation.get(conversationId);
      if (!tracked) return;
      finishTrackedSubagent(tracked, outcome);
    },
    notice(text: string) {
      thinking += `${text}\n`;
      emit({
        type: "agent.thinking_delta",
        ...ids,
        payload: { messageId, delta: `${text}\n`, runtime }
      });
    },
    finish(result: Record<string, unknown>) {
      const stopReason =
        typeof result.stopReason === "string" ? result.stopReason : "unknown";
      usage = usageFrom(result.usage) ?? usage;
      if (stopReason === "cancelled") {
        settleRunningSubagents("aborted");
      } else if (NORMAL_STOP_REASONS.includes(stopReason)) {
        settleRunningSubagents("completed");
      } else {
        settleRunningSubagents(
          "error",
          "Antigravity could not finish the turn."
        );
      }
      if (usage)
        emit({
          type: "agent.usage_observed",
          ...ids,
          payload: {
            observationId: turnId,
            observedAt: nowIso(),
            messageId,
            turnId,
            attempt: 1,
            status:
              stopReason === "cancelled"
                ? "aborted"
                : NORMAL_STOP_REASONS.includes(stopReason)
                  ? "completed"
                  : "error",
            hadToolCall,
            usage,
            ...(context ? { context } : {}),
            runtime
          }
        });
      const costUsdMicros =
        typeof result.costUsdMicros === "number" &&
        Number.isSafeInteger(result.costUsdMicros) &&
        result.costUsdMicros >= 0
          ? result.costUsdMicros
          : undefined;
      if (stopReason === "cancelled") {
        emit({
          type: "agent.error",
          ...ids,
          payload: {
            code: "pi_agent.aborted",
            message: "智能体运行已中止。",
            runtime
          }
        });
      } else if (NORMAL_STOP_REASONS.includes(stopReason)) {
        emit({
          type: "agent.completed",
          ...ids,
          payload: {
            messageId,
            content,
            ...(thinking ? { thinking } : {}),
            stopReason,
            ...(usage ? { usage } : {}),
            ...(costUsdMicros !== undefined ? { costUsdMicros } : {}),
            runtime
          }
        });
      } else {
        emit({
          type: "agent.error",
          ...ids,
          payload: {
            code: "antigravity.prompt_stopped",
            message: "Antigravity could not finish the turn.",
            runtime
          }
        });
      }
    },
    failed(message: string, code: string, details?: Record<string, unknown>) {
      settleRunningSubagents("error", message);
      emit({
        type: "agent.error",
        ...ids,
        payload: {
          code,
          message,
          ...(details ? { details } : {}),
          runtime
        }
      });
    }
  };
}

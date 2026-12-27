import {
  canonicalWritingToolName,
  OfficialAgentDirtyFileSchema,
  type AgentPromptCommandPayload,
  type AgentRuntimeRef,
  type AgentUserInputSource,
  type ExternalAgentRuntime,
  type OfficialAgentDirtyFile
} from "@deepwrite/contracts";
import {
  AsyncEventQueue,
  createExternalAgentWritingTools,
  renderExternalLongWorkspaceContext,
  renderProposalSettlements,
  type AgentRunInput,
  type AgentRuntimeEvent,
  type AgentUserInputRequester,
  type PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import {
  createAntigravityEvents,
  parseAntigravitySubagentRoster
} from "./antigravity-events";
import { mcpText } from "./antigravity-mcp";
import { record } from "./antigravity-permission";
import { syncWorkToGateway } from "./official-agent-sync";
import {
  OFFICIAL_AGENT_PROTOCOL_VERSION,
  OfficialAgentAuthError,
  OfficialAgentProtocolError,
  getOfficialAgentClient,
  type OfficialAgentRunFrame,
  type OfficialAgentTokenRefresher,
  positiveInt
} from "./official-agent-ws";

type Runtime = Extract<ExternalAgentRuntime, { provider: "official-agent" }>;
type Broker = Pick<PiAgentRuntimeAdapter, "waitForUserInput">;
type RunStopOutcome =
  | { result: Record<string, unknown> }
  | { message: string; code: string; details?: Record<string, unknown> };

const APPROVAL_WINDOW = 150_000;
const APPROVAL_CANCEL_GRACE_MS = 2_000;

function normalizedArguments(raw: unknown): Record<string, unknown> {
  const args = { ...record(raw) };
  delete args.toolSummary;
  return args;
}

function mapGatewayUsage(raw: unknown): Record<string, unknown> | undefined {
  const usage = record(raw);
  if (
    typeof usage.inputTokens !== "number" &&
    typeof usage.outputTokens !== "number"
  ) {
    return undefined;
  }
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cachedReadTokens: usage.cachedReadTokens ?? usage.cacheReadTokens ?? 0,
    cachedWriteTokens: usage.cachedWriteTokens ?? usage.cacheWriteTokens ?? 0,
    ...(typeof usage.totalTokens === "number"
      ? { totalTokens: usage.totalTokens }
      : {})
  };
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
    ? value
    : undefined;
}

export function mapGatewayError(
  rawCode: string,
  rawMessage: string,
  english: boolean,
  details?: Record<string, unknown>
): { code: string; message: string; details?: Record<string, unknown> } {
  const code = rawCode.startsWith("official_agent.")
    ? rawCode
    : `official_agent.${rawCode || "run_failed"}`;
  const withDetails = (message: string) => ({
    code,
    message,
    ...(details && Object.keys(details).length > 0 ? { details } : {})
  });
  switch (rawCode) {
    case "token_expired":
      return withDetails(
        english
          ? rawMessage ||
              "Session ticket expired. Please retry to renew authentication."
          : rawMessage || "云端节点会话票据已过期，请重试以自动续签。"
      );
    case "insufficient_balance":
      return withDetails(
        english
          ? rawMessage ||
              "Insufficient Official Agent USD balance. Transfer quota in Official Site → Agent."
          : rawMessage ||
              "官方智能体美元余额不足，请前往「官方小站 → 智能体」从模型余额转入额度。"
      );
    case "wallet_frozen":
      return withDetails(
        english
          ? rawMessage ||
              "Your Official Agent wallet is frozen or the API key is disabled."
          : rawMessage || "智能体钱包已冻结或当前官方小站密钥已被停用。"
      );
    case "model_unpriced":
      return withDetails(
        english
          ? rawMessage ||
              "The selected model does not have official USD pricing configured."
          : rawMessage || "所选模型暂未配置官方美元定价，请改选其他模型。"
      );
    case "queue_full":
      return withDetails(
        english
          ? rawMessage ||
              "The node queue is currently full. Please try again shortly or switch to another node."
          : rawMessage || "当前节点排队人数已满，请稍后重试或切换其他空闲节点。"
      );
    case "queue_timeout":
      return withDetails(
        english
          ? rawMessage ||
              "Queue wait timed out. Please retry or switch to another node."
          : rawMessage || "排队等待超时，已自动退出队列，请重试或切换其他节点。"
      );
    case "project_limit_exceeded": {
      const currentCount = details?.currentCount;
      const maxProjects = details?.maxProjectsPerUser;
      const limitSuffix =
        typeof currentCount === "number" && typeof maxProjects === "number"
          ? ` (${currentCount}/${maxProjects})`
          : "";
      return withDetails(
        english
          ? rawMessage ||
              `Cloud project limit reached on this node${limitSuffix}. Clean up old cloud project caches or switch nodes in Official Site → Agent.`
          : rawMessage ||
              `当前节点云端项目数已达上限${limitSuffix}，请在「官方小站 → 智能体」清理旧项目缓存或切换其他节点。`
      );
    }
    case "host_maintenance":
      return withDetails(
        english
          ? rawMessage ||
              "This node is currently under maintenance. Please switch to another node."
          : rawMessage ||
              "当前节点正在维护中，请前往「官方小站 → 智能体」切换其他节点。"
      );
    case "billing_unavailable":
      return withDetails(
        english
          ? rawMessage ||
              "Billing authorization is temporarily unavailable. Please try again shortly."
          : rawMessage || "计费授权服务暂时不可用，请稍后重试。"
      );
    case "quota_exceeded":
      return withDetails(
        english
          ? rawMessage ||
              "Official Agent quota has been exceeded. Check your balance in Official Site → Agent."
          : rawMessage ||
              "官方智能体额度已用尽，请前往「官方小站 → 智能体」检查余额。"
      );
    case "concurrency_limit":
      return withDetails(
        english
          ? rawMessage ||
              "Concurrent Official Agent session limit reached. Wait for another session to finish."
          : rawMessage ||
              "已达单用户并发或排队任务上限，请等待其他会话结束后重试。"
      );
    case "no_healthy_account":
      return withDetails(
        english
          ? "No healthy cloud Official Agent node is currently available. Please try again shortly."
          : "当前没有可用的云端官方智能体节点，请稍后重试。"
      );
    case "failover_exhausted":
      return withDetails(
        english
          ? "All cloud Official Agent accounts are unavailable or rate-limited. Please try again later."
          : "所有云端账号均不可用或触发限流，请稍后再试。"
      );
    case "auth_failed":
    case "auth_error":
    case "invalid_token":
    case "host_mismatch":
      return withDetails(
        english
          ? rawMessage ||
              "Official Agent authentication failed. Check your Official Site API key."
          : rawMessage || "官方智能体鉴权失败，请检查官方小站密钥或刷新节点。"
      );
    case "run_not_found":
      return withDetails(
        english
          ? "Cloud session buffer expired while reconnecting. Please retry."
          : "断线重连后云端会话缓冲已过期，请重试。"
      );
    case "cancel_pending":
      return withDetails(
        english
          ? "A previous cloud run for this work has not confirmed cancellation. Wait for it to stop before starting another cloud run."
          : "此作品之前的云端运行尚未确认取消。请等待其停止后再启动新的云端运行。"
      );
    default:
      return withDetails(
        english
          ? rawMessage || "Official Agent could not complete the turn."
          : rawMessage || "官方智能体未能完成本轮对话。"
      );
  }
}

async function executeOfficialAgent(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  emit: (event: AgentRuntimeEvent) => void,
  onDirtyFiles?: (dirtyFiles: OfficialAgentDirtyFile[]) => void,
  refreshToken?: OfficialAgentTokenRefresher,
  resolveProxy?: (wsUrl: string) => Promise<string[]>
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const agentsMd = launch.sources.find(
    (source) => source.path === "AGENTS.md"
  )?.content;
  const subagents = launch.subagents?.length
    ? launch.subagents
    : agentsMd
      ? parseAntigravitySubagentRoster(agentsMd)
      : [];
  const events = createAntigravityEvents(
    ids,
    runtime,
    emit,
    subagents.length > 0 ? { subagents } : undefined
  );
  let turnStarted = false;
  const ensureTurnStarted = () => {
    if (turnStarted) return;
    turnStarted = true;
    events.start();
  };
  const handleSubagentFrame = (payload: Record<string, unknown>) => {
    const kind = typeof payload.kind === "string" ? payload.kind : "";
    const conversationId =
      typeof payload.conversationId === "string" ? payload.conversationId : "";
    if (!kind || !conversationId) return;
    const typeName =
      typeof payload.typeName === "string" && payload.typeName
        ? payload.typeName
        : undefined;
    const role =
      typeof payload.role === "string" && payload.role
        ? payload.role
        : undefined;
    const prompt =
      typeof payload.prompt === "string" && payload.prompt
        ? payload.prompt
        : undefined;
    switch (kind) {
      case "bind_conversation": {
        const parentToolCallId =
          typeof payload.parentToolCallId === "string"
            ? payload.parentToolCallId
            : "";
        if (!parentToolCallId) return;
        events.bindSubagentConversation(parentToolCallId, conversationId, {
          ...(typeName ? { typeName } : {}),
          ...(role ? { role } : {}),
          ...(prompt ? { prompt } : {})
        });
        return;
      }
      case "remember_conversation":
        events.rememberSubagentConversation(conversationId, {
          ...(typeName ? { typeName } : {}),
          ...(role ? { role } : {})
        });
        return;
      case "thinking":
        if (typeof payload.delta === "string" && payload.delta) {
          events.subagentThinking(conversationId, payload.delta);
        }
        return;
      case "message":
        if (typeof payload.delta === "string" && payload.delta) {
          events.subagentMessage(conversationId, payload.delta);
        }
        return;
      case "tool_started":
        if (
          typeof payload.toolCallId === "string" &&
          payload.toolCallId &&
          typeof payload.rawToolName === "string" &&
          payload.rawToolName
        ) {
          events.subagentToolStarted(
            conversationId,
            payload.toolCallId,
            payload.rawToolName,
            payload.args
          );
        }
        return;
      case "tool_completed":
        if (typeof payload.toolCallId === "string" && payload.toolCallId) {
          events.subagentToolCompleted(
            conversationId,
            payload.toolCallId,
            typeof payload.resultSummary === "string"
              ? payload.resultSummary
              : "",
            payload.isError === true
          );
        }
        return;
      case "deferred_tool_completed": {
        if (
          typeof payload.toolCallId !== "string" ||
          !payload.toolCallId ||
          typeof payload.rawToolName !== "string" ||
          !payload.rawToolName
        ) {
          return;
        }
        if (
          events.consumeWireSubagentTool(
            conversationId,
            payload.rawToolName,
            payload.args
          )
        ) {
          return;
        }
        if (
          events.subagentToolStarted(
            conversationId,
            payload.toolCallId,
            payload.rawToolName,
            payload.args
          )
        ) {
          events.subagentToolCompleted(
            conversationId,
            payload.toolCallId,
            typeof payload.resultSummary === "string"
              ? payload.resultSummary
              : "",
            payload.isError === true
          );
        }
        return;
      }
      case "usage": {
        const usageDelta = record(payload.usage);
        events.subagentUsage(conversationId, {
          inputTokens: nonNegativeInt(usageDelta.inputTokens) ?? 0,
          outputTokens: nonNegativeInt(usageDelta.outputTokens) ?? 0,
          cacheReadTokens: nonNegativeInt(usageDelta.cacheReadTokens) ?? 0,
          cacheWriteTokens: nonNegativeInt(usageDelta.cacheWriteTokens) ?? 0
        });
        return;
      }
      case "completed": {
        const status =
          payload.status === "error" || payload.status === "aborted"
            ? payload.status
            : "completed";
        const summary =
          typeof payload.summary === "string" ? payload.summary : undefined;
        const errorMessage =
          typeof payload.errorMessage === "string"
            ? payload.errorMessage
            : undefined;
        events.subagentCompleted(conversationId, {
          status,
          ...(summary !== undefined ? { summary } : {}),
          ...(errorMessage !== undefined ? { errorMessage } : {})
        });
        return;
      }
      default:
        return;
    }
  };
  const english = input.promptLocale === "en-US";
  const lifecycle = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([input.signal, lifecycle.signal])
    : lifecycle.signal;
  const abortResult = () =>
    mcpText(english ? "Run cancelled." : "已取消本轮运行。", true);

  let approvals = 0;
  let unregisterRun: (() => void) | undefined;
  let runSent = false;
  let approvalInterrupted = false;
  let waitingForWriteApproval = false;
  let cancellationUnconfirmed = false;
  let releaseReviewWait: (() => void) | undefined;
  let cancellationGrace: NodeJS.Timeout | undefined;
  let isQueued = false;
  let lastQueueMeta: {
    maxConcurrentRuns?: number;
    queueTimeoutSeconds?: number;
    queuedAt?: string;
  } = {
    ...(launch.queueTimeoutSeconds
      ? { queueTimeoutSeconds: launch.queueTimeoutSeconds }
      : {})
  };
  let stop: RunStopOutcome;

  const client = getOfficialAgentClient({
    hostId: launch.hostId,
    wsUrl: launch.wsUrl,
    token: launch.token,
    tokenExpiresAt: launch.tokenExpiresAt,
    scope: launch.scope,
    refreshToken,
    resolveProxy
  });

  const emitQueueStatus = (
    payload: Extract<
      AgentRuntimeEvent,
      { type: "agent.queue_status" }
    >["payload"]
  ) => {
    emit({
      type: "agent.queue_status",
      ...ids,
      payload: {
        hostId: launch.hostId,
        hostName: launch.hostName,
        runtime,
        ...payload
      }
    });
  };

  const cancel = () => {
    if (runSent) client.cancelRun(input.runId);
    if (!approvalInterrupted && waitingForWriteApproval) {
      approvalInterrupted = true;
      lifecycle.abort();
    }
    if (approvalInterrupted) releaseReviewWait?.();
  };
  const interruptApproval = () => {
    if (approvalInterrupted) return;
    approvalInterrupted = true;
    if (runSent) client.cancelRun(input.runId);
    lifecycle.abort();
    cancellationGrace = setTimeout(
      () => releaseReviewWait?.(),
      APPROVAL_CANCEL_GRACE_MS
    );
    if (input.signal?.aborted) releaseReviewWait?.();
  };
  input.signal?.addEventListener("abort", cancel, { once: true });

  try {
    signal.throwIfAborted();
    if (client.hasPendingCancellationForWork(launch.workId))
      throw new OfficialAgentProtocolError("", "cancel_pending");
    const requestUserInput: AgentUserInputRequester = (
      request,
      requestSignal = signal
    ) => {
      const requestId = `${input.runId}:user-input:${++approvals}`;
      const response = broker.waitForUserInput(
        { ...ids, requestId, questions: request.questions },
        requestSignal
      );
      emit({
        type: "agent.user_input_requested",
        ...ids,
        payload: { ...request, requestId, runtime }
      });
      return response;
    };

    const tools = createExternalAgentWritingTools(
      input,
      runtime,
      requestUserInput,
      (event) => {
        if (event.type === "agent.tool_completed") {
          events.toolResult(
            event.payload.toolCallId,
            event.payload.resultSummary,
            event.payload.details
          );
        } else {
          emit(event);
        }
      }
    );
    const allowedToolNames = new Set(tools.tools.map(({ name }) => name));

    await client.ensureConnected();
    signal.throwIfAborted();

    await syncWorkToGateway(client, {
      workId: launch.workId,
      treeHash: launch.treeHash,
      sources: launch.sources
    });
    signal.throwIfAborted();

    const fallbackHistory = input.conversationHistory?.length
      ? input.conversationHistory
          .slice(-12)
          .map(({ role, content }) => `${role}: ${content.slice(0, 4_000)}`)
          .join("\n\n")
      : undefined;
    const settlements = renderProposalSettlements(
      input.proposalSettlements,
      input.promptLocale
    );
    const workspaceContext = renderExternalLongWorkspaceContext(
      input.workspaceContext?.longWorkspace,
      english
    );
    const prompt = [
      ...(settlements ? [{ type: "text" as const, text: settlements }] : []),
      ...(workspaceContext
        ? [{ type: "text" as const, text: workspaceContext }]
        : []),
      { type: "text" as const, text: input.prompt },
      ...(input.attachments ?? []).map((attachment) =>
        attachment.kind === "image"
          ? {
              type: "image" as const,
              data: attachment.data,
              mimeType: attachment.mediaType
            }
          : {
              type: "text" as const,
              text: `${attachment.name}\n${attachment.content}`
            }
      )
    ];

    const startPayload: Record<string, unknown> = {
      workId: launch.workId,
      dwSessionId: input.sessionId,
      expectedTreeHash: launch.treeHash,
      model: selection.model,
      ...(selection.thoughtLevel
        ? { thoughtLevel: selection.thoughtLevel }
        : {}),
      prompt,
      ...(fallbackHistory ? { fallbackHistory } : {}),
      mcpTools: tools.tools
    };

    const seenMcpCalls = new Map<
      string,
      { status: "running" | "done"; result?: Record<string, unknown> }
    >();
    let toolQueue = Promise.resolve();
    let retriedSync = false;

    const sendMcpResult = (
      callId: string,
      payload: Record<string, unknown>
    ) => {
      client.sendFrame({
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "mcp",
        runId: input.runId,
        callId,
        op: "result",
        payload
      });
    };

    const handleMcpCall = (
      frame: Extract<OfficialAgentRunFrame, { ch: "mcp" }>
    ) => {
      const existing = seenMcpCalls.get(frame.callId);
      if (existing) {
        if (existing.status === "done" && existing.result) {
          sendMcpResult(frame.callId, existing.result);
        }
        return;
      }

      const name = canonicalWritingToolName(
        typeof frame.payload.name === "string" ? frame.payload.name : ""
      );
      const toolCallId =
        typeof frame.payload.toolCallId === "string" && frame.payload.toolCallId
          ? frame.payload.toolCallId
          : frame.callId;
      const rawArgs = frame.payload.arguments ?? {};

      if (signal.aborted) {
        const cancelled = record(abortResult());
        seenMcpCalls.set(frame.callId, { status: "done", result: cancelled });
        sendMcpResult(frame.callId, cancelled);
        return;
      }

      if (!allowedToolNames.has(name)) {
        const unknown = record(
          mcpText(
            english ? "Unknown DeepWrite tool." : "未知的 DeepWrite 工具。",
            true
          )
        );
        seenMcpCalls.set(frame.callId, { status: "done", result: unknown });
        sendMcpResult(frame.callId, unknown);
        return;
      }

      seenMcpCalls.set(frame.callId, { status: "running" });

      const deadline = AbortSignal.timeout(APPROVAL_WINDOW);
      const callSignal = AbortSignal.any([signal, deadline]);
      let awaitingApproval: AgentUserInputSource | undefined;

      const timedOut = () => {
        if (awaitingApproval === "write_approval") {
          interruptApproval();
          return mcpText(
            english
              ? "Review is still pending. This run has stopped."
              : "修改仍在等待审批，本轮已停止。",
            true
          );
        }
        return awaitingApproval === "dw_preset_change"
          ? mcpText(
              english
                ? "Preset review timed out before confirmation. No changes were saved."
                : "预设修改审阅已超时，用户尚未确认，本次修改未保存。",
              true
            )
          : mcpText(
              english
                ? "DeepWrite tool timed out."
                : "DeepWrite 工具调用超时。",
              true
            );
      };

      const execution = toolQueue.then(
        async (): Promise<Record<string, unknown>> => {
          if (signal.aborted) return record(abortResult());
          if (deadline.aborted) {
            return record(
              mcpText(
                english
                  ? "Tool timed out before execution."
                  : "DeepWrite 工具调用超时。",
                true
              )
            );
          }
          try {
            const result = await tools.execute(
              name,
              toolCallId,
              normalizedArguments(rawArgs),
              callSignal,
              (source) => {
                awaitingApproval = source ?? "write_approval";
                waitingForWriteApproval = awaitingApproval === "write_approval";
              }
            );
            return record(result);
          } catch (error) {
            if (signal.aborted) return record(abortResult());
            if (deadline.aborted) return record(timedOut());
            if (awaitingApproval === "write_approval")
              return record(timedOut());
            return record(
              mcpText(
                error instanceof Error
                  ? error.message
                  : "DeepWrite tool failed.",
                true
              )
            );
          } finally {
            if (awaitingApproval === "write_approval")
              waitingForWriteApproval = false;
          }
        }
      );

      toolQueue = execution.then(
        () => undefined,
        () => undefined
      );

      const settledResult = new Promise<Record<string, unknown>>((resolve) => {
        const onAbort = () =>
          resolve(record(signal.aborted ? abortResult() : timedOut()));
        callSignal.addEventListener("abort", onAbort, { once: true });
        void execution.then(
          (result) => {
            callSignal.removeEventListener("abort", onAbort);
            resolve(result);
          },
          (error: unknown) => {
            callSignal.removeEventListener("abort", onAbort);
            resolve(
              record(
                mcpText(
                  error instanceof Error
                    ? error.message
                    : "DeepWrite tool failed.",
                  true
                )
              )
            );
          }
        );
      });

      void settledResult.then((result) => {
        if (approvalInterrupted) return;
        seenMcpCalls.set(frame.callId, { status: "done", result });
        sendMcpResult(frame.callId, result);
      });
    };

    const sendRunStart = () => {
      const sent = client.sendFrame({
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "run",
        runId: input.runId,
        op: "start",
        payload: startPayload
      });
      if (!sent) {
        throw new Error("Official Agent WebSocket disconnected before start.");
      }
      runSent = true;
    };

    stop = await new Promise<RunStopOutcome>((resolve) => {
      let resolved = false;
      const done = (outcome: RunStopOutcome) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(cancellationGrace);
        releaseReviewWait = undefined;
        resolve(outcome);
      };
      releaseReviewWait = () => {
        if (resolved) return;
        cancellationUnconfirmed = true;
        if (client.detachCancellingRun(input.runId, launch.workId)) {
          unregisterRun = undefined;
        }
        done({ code: "official_agent.approval_unconfirmed", message: "" });
      };

      unregisterRun = client.registerRun(input.runId, (frame) => {
        if (resolved) return;
        if (approvalInterrupted && (frame.ch === "acp" || frame.ch === "mcp"))
          return;
        if (approvalInterrupted && frame.ch === "run" && frame.op === "error") {
          releaseReviewWait?.();
          return;
        }

        if (frame.ch === "acp") {
          ensureTurnStarted();
          const rpc = record(frame.rpc);
          const params = record(rpc.params);
          if (params.update !== undefined) {
            events.update(params.update);
          }
          return;
        }

        if (frame.ch === "mcp") {
          ensureTurnStarted();
          if (frame.op === "call") {
            handleMcpCall(frame);
          }
          return;
        }

        if (frame.op === "queued") {
          isQueued = true;
          const maxConcurrentRuns = positiveInt(
            frame.payload.maxConcurrentRuns
          );
          const queueTimeoutSeconds = positiveInt(
            frame.payload.queueTimeoutSeconds
          );
          const queuedAt =
            typeof frame.payload.queuedAt === "string" && frame.payload.queuedAt
              ? frame.payload.queuedAt
              : new Date().toISOString();
          lastQueueMeta = {
            ...(maxConcurrentRuns !== undefined ? { maxConcurrentRuns } : {}),
            ...(queueTimeoutSeconds !== undefined
              ? { queueTimeoutSeconds }
              : lastQueueMeta.queueTimeoutSeconds !== undefined
                ? { queueTimeoutSeconds: lastQueueMeta.queueTimeoutSeconds }
                : {}),
            queuedAt
          };
          const position = positiveInt(frame.payload.position);
          const queueLength = positiveInt(frame.payload.queueLength);
          const activeRuns = nonNegativeInt(frame.payload.activeRuns);
          const estimatedWaitSeconds = nonNegativeInt(
            frame.payload.estimatedWaitSeconds
          );
          emitQueueStatus({
            status: "queued",
            ...(position !== undefined ? { position } : {}),
            ...(queueLength !== undefined ? { queueLength } : {}),
            ...(lastQueueMeta.maxConcurrentRuns !== undefined
              ? { maxConcurrentRuns: lastQueueMeta.maxConcurrentRuns }
              : {}),
            ...(activeRuns !== undefined ? { activeRuns } : {}),
            ...(estimatedWaitSeconds !== undefined
              ? { estimatedWaitSeconds }
              : {}),
            ...(lastQueueMeta.queueTimeoutSeconds !== undefined
              ? { queueTimeoutSeconds: lastQueueMeta.queueTimeoutSeconds }
              : {}),
            queuedAt
          });
          return;
        }

        if (frame.op === "queue_updated") {
          isQueued = true;
          const position = positiveInt(frame.payload.position);
          const queueLength = positiveInt(frame.payload.queueLength);
          const activeRuns = nonNegativeInt(frame.payload.activeRuns);
          const estimatedWaitSeconds = nonNegativeInt(
            frame.payload.estimatedWaitSeconds
          );
          emitQueueStatus({
            status: "queued",
            ...(position !== undefined ? { position } : {}),
            ...(queueLength !== undefined ? { queueLength } : {}),
            ...(lastQueueMeta.maxConcurrentRuns !== undefined
              ? { maxConcurrentRuns: lastQueueMeta.maxConcurrentRuns }
              : {}),
            ...(activeRuns !== undefined ? { activeRuns } : {}),
            ...(estimatedWaitSeconds !== undefined
              ? { estimatedWaitSeconds }
              : {}),
            ...(lastQueueMeta.queueTimeoutSeconds !== undefined
              ? { queueTimeoutSeconds: lastQueueMeta.queueTimeoutSeconds }
              : {}),
            ...(lastQueueMeta.queuedAt
              ? { queuedAt: lastQueueMeta.queuedAt }
              : {})
          });
          return;
        }

        if (frame.op === "started") {
          if (isQueued) {
            isQueued = false;
            emitQueueStatus({ status: "dequeued" });
          }
          ensureTurnStarted();
          return;
        }

        if (frame.op === "subagent") {
          ensureTurnStarted();
          handleSubagentFrame(frame.payload);
          return;
        }

        if (frame.op === "cancelled") {
          const phase = frame.payload.phase === "queued" ? "queued" : "running";
          const reason =
            typeof frame.payload.reason === "string" && frame.payload.reason
              ? frame.payload.reason
              : "user_cancelled";
          const message =
            typeof frame.payload.message === "string"
              ? frame.payload.message
              : "";
          if (isQueued || phase === "queued") {
            isQueued = false;
            emitQueueStatus({
              status: "cancelled",
              reason,
              ...(message ? { message } : {})
            });
          }
          done({
            result: {
              stopReason: "cancelled",
              cancelledPhase: phase
            }
          });
          return;
        }

        if (frame.op === "notice") {
          ensureTurnStarted();
          if (frame.payload.kind === "permission_denied") {
            events.denied(
              record(frame.payload.toolCall),
              String(frame.payload.reason ?? "Tool not permitted"),
              english
            );
          } else if (
            typeof frame.payload.message === "string" &&
            frame.payload.message
          ) {
            events.notice(frame.payload.message);
          }
          return;
        }

        if (frame.op === "finished") {
          if (isQueued) {
            isQueued = false;
            emitQueueStatus({ status: "dequeued" });
          }
          const stopReason =
            typeof frame.payload.stopReason === "string"
              ? frame.payload.stopReason
              : "end_turn";
          const usage = mapGatewayUsage(frame.payload.usage);
          const costUsdMicros = nonNegativeInt(frame.payload.costUsdMicros);
          if (
            Array.isArray(frame.payload.dirtyFiles) &&
            frame.payload.dirtyFiles.length > 0
          ) {
            const parsed = OfficialAgentDirtyFileSchema.array().safeParse(
              frame.payload.dirtyFiles
            );
            if (parsed.success && parsed.data.length > 0) {
              onDirtyFiles?.(parsed.data);
            }
          }
          done({
            result: {
              stopReason,
              ...(usage ? { usage } : {}),
              ...(costUsdMicros !== undefined ? { costUsdMicros } : {})
            }
          });
          return;
        }

        if (frame.op === "error") {
          if (isQueued) {
            isQueued = false;
            emitQueueStatus({ status: "dequeued" });
          }
          const rawCode =
            typeof frame.payload.code === "string"
              ? frame.payload.code
              : "run_failed";
          const rawMessage =
            typeof frame.payload.message === "string"
              ? frame.payload.message
              : "";
          const details: Record<string, unknown> = {
            hostId: launch.hostId,
            hostName: launch.hostName
          };
          if (typeof frame.payload.currentCount === "number") {
            details.currentCount = frame.payload.currentCount;
          }
          if (typeof frame.payload.maxProjectsPerUser === "number") {
            details.maxProjectsPerUser = frame.payload.maxProjectsPerUser;
          }

          if (rawCode === "sync_required" && !retriedSync) {
            retriedSync = true;
            void syncWorkToGateway(client, {
              workId: launch.workId,
              treeHash: launch.treeHash,
              sources: launch.sources
            })
              .then(() => {
                if (resolved) return;
                if (signal.aborted) {
                  done({ result: { stopReason: "cancelled" } });
                  return;
                }
                sendRunStart();
              })
              .catch((error: unknown) => {
                if (error instanceof OfficialAgentProtocolError) {
                  done(
                    mapGatewayError(error.code, error.message, english, {
                      hostId: launch.hostId,
                      hostName: launch.hostName,
                      ...(error.details ?? {})
                    })
                  );
                  return;
                }
                done(
                  mapGatewayError(
                    "sync_failed",
                    error instanceof Error ? error.message : "",
                    english,
                    { hostId: launch.hostId, hostName: launch.hostName }
                  )
                );
              });
            return;
          }

          done(mapGatewayError(rawCode, rawMessage, english, details));
        }
      });

      try {
        sendRunStart();
      } catch (error) {
        done(
          mapGatewayError(
            "run_failed",
            error instanceof Error ? error.message : "",
            english,
            { hostId: launch.hostId, hostName: launch.hostName }
          )
        );
      }
    });
  } catch (error) {
    if (error instanceof OfficialAgentAuthError) {
      stop = mapGatewayError(error.code, error.message, english, {
        hostId: launch.hostId,
        hostName: launch.hostName
      });
    } else if (error instanceof OfficialAgentProtocolError) {
      stop = mapGatewayError(error.code, error.message, english, {
        hostId: launch.hostId,
        hostName: launch.hostName,
        ...(error.details ?? {})
      });
    } else {
      stop = mapGatewayError(
        "run_failed",
        error instanceof Error ? error.message : "",
        english,
        { hostId: launch.hostId, hostName: launch.hostName }
      );
    }
  } finally {
    input.signal?.removeEventListener("abort", cancel);
    clearTimeout(cancellationGrace);
    unregisterRun?.();
    lifecycle.abort();
  }

  if (!runSent && input.signal?.aborted) {
    events.finish({ stopReason: "cancelled" });
  } else if (approvalInterrupted && cancellationUnconfirmed) {
    events.failed(
      english
        ? "Review is still pending. DeepWrite stopped waiting locally and requested cloud cancellation, but it is not yet confirmed. Review the proposal; your decision will be included in your next message."
        : "修改仍在等待人工审批。DeepWrite 已停止本地等待并请求取消云端运行，但云端是否停止尚未确认。请处理提案，审批结果将在下一轮消息中告知智能体。",
      "official_agent.approval_unconfirmed"
    );
  } else if (approvalInterrupted && !input.signal?.aborted) {
    events.failed(
      english
        ? "Review is still pending, so this run stopped. Review the proposal; your decision will be included in your next message."
        : "修改仍在等待人工审批，本轮已停止。请处理提案，审批结果将在下一轮消息中告知智能体。",
      "official_agent.approval"
    );
  } else if ("result" in stop) {
    events.finish(stop.result);
  } else {
    events.failed(stop.message, stop.code, stop.details);
  }
}

export async function* runOfficialAgent(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  onDirtyFiles?: (dirtyFiles: OfficialAgentDirtyFile[]) => void,
  refreshToken?: OfficialAgentTokenRefresher,
  resolveProxy?: (wsUrl: string) => Promise<string[]>
): AsyncIterable<AgentRuntimeEvent> {
  const queue = new AsyncEventQueue<AgentRuntimeEvent>();
  const abandoned = new AbortController();
  const run = executeOfficialAgent(
    {
      ...input,
      signal: input.signal
        ? AbortSignal.any([input.signal, abandoned.signal])
        : abandoned.signal
    },
    selection,
    launch,
    runtime,
    broker,
    (event) => queue.push(event),
    onDirtyFiles,
    refreshToken,
    resolveProxy
  );
  void run.then(
    () => queue.close(),
    () => queue.close()
  );
  try {
    yield* queue;
  } finally {
    abandoned.abort();
  }
  await run;
}

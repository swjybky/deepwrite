import {
  OfficialAgentDirtyFileSchema,
  type AgentPromptCommandPayload,
  type AgentRuntimeRef,
  type ExternalAgentRuntime,
  type OfficialAgentDirtyFile
} from "@deepwrite/contracts";
import {
  AsyncEventQueue,
  createExternalAgentWritingTools,
  renderProposalSettlements,
  type AgentRunInput,
  type AgentRuntimeEvent,
  type AgentUserInputRequester,
  type PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import { createAntigravityEvents } from "./antigravity-events";
import { mcpText } from "./antigravity-mcp";
import { record } from "./antigravity-permission";
import { syncWorkToGateway } from "./official-agent-sync";
import {
  OFFICIAL_AGENT_PROTOCOL_VERSION,
  OfficialAgentAuthError,
  getOfficialAgentClient,
  type OfficialAgentRunFrame
} from "./official-agent-ws";

type Runtime = Extract<ExternalAgentRuntime, { provider: "official-agent" }>;
type Broker = Pick<PiAgentRuntimeAdapter, "waitForUserInput">;
type RunStopOutcome =
  { result: Record<string, unknown> } | { message: string; code: string };

const APPROVAL_WINDOW = 150_000;
const CANCEL_GRACE_MS = 10_000;

function normalizedArguments(raw: unknown): Record<string, unknown> {
  const args = { ...record(raw) };
  delete args.toolSummary;
  return args;
}

function longPromptContext(input: AgentRunInput, english: boolean): string {
  const work = input.workspaceContext?.longWorkspace;
  if (!work) return "";
  const chapter = work.navigation.chapterCards.find(
    ({ id }) => id === work.activeChapterCardId
  );
  const volume = work.navigation.volumes.find(
    ({ id }) => id === (chapter?.volumeId ?? work.plotFocus?.volumeId)
  );
  const location = [volume?.title, chapter?.title].filter(Boolean).join(" / ");
  return [
    location
      ? `${english ? "Current location: " : "当前位置："}${location}`
      : "",
    work.agentsMd?.trim()
      ? `${english ? "Work instructions" : "作品说明"} (AGENTS.md):\n${work.agentsMd.trim()}`
      : ""
  ]
    .filter(Boolean)
    .join("\n\n");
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

function mapGatewayError(
  rawCode: string,
  rawMessage: string,
  english: boolean
): { code: string; message: string } {
  const code = rawCode.startsWith("official_agent.")
    ? rawCode
    : `official_agent.${rawCode || "run_failed"}`;
  switch (rawCode) {
    case "quota_exceeded":
      return {
        code,
        message: english
          ? rawMessage ||
            "Official Agent quota has been exceeded. Check your quota or contact the administrator."
          : rawMessage || "官方智能体额度已用尽，请检查额度配置或联系管理员。"
      };
    case "concurrency_limit":
      return {
        code,
        message: english
          ? rawMessage ||
            "Concurrent Official Agent session limit reached. Wait for another session to finish."
          : rawMessage ||
            "已达官方智能体并发会话上限，请等待其他会话结束后重试。"
      };
    case "no_healthy_account":
      return {
        code,
        message: english
          ? "No healthy cloud Official Agent node is currently available. Please try again shortly."
          : "当前没有可用的云端官方智能体节点，请稍后重试。"
      };
    case "failover_exhausted":
      return {
        code,
        message: english
          ? "All cloud Official Agent accounts are unavailable or rate-limited. Please try again later."
          : "所有云端账号均不可用或触发限流，请稍后再试。"
      };
    case "auth_failed":
    case "auth_error":
      return {
        code,
        message: english
          ? rawMessage ||
            "Official Agent API key is invalid, disabled, or expired."
          : rawMessage || "官方智能体密钥无效、已禁用或已过期。"
      };
    case "run_not_found":
      return {
        code,
        message: english
          ? "Cloud session buffer expired while reconnecting. Please retry."
          : "断线重连后云端会话缓冲已过期，请重试。"
      };
    default:
      return {
        code,
        message: english
          ? rawMessage || "Official Agent could not complete the turn."
          : rawMessage || "官方智能体未能完成本轮对话。"
      };
  }
}

async function executeOfficialAgent(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  emit: (event: AgentRuntimeEvent) => void,
  onDirtyFiles?: (dirtyFiles: OfficialAgentDirtyFile[]) => void
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const events = createAntigravityEvents(ids, runtime, emit);
  const english = input.promptLocale === "en-US";
  const lifecycle = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([input.signal, lifecycle.signal])
    : lifecycle.signal;
  const abortResult = () =>
    mcpText(english ? "Run cancelled." : "已取消本轮运行。", true);

  let approvals = 0;
  let cancelTimer: NodeJS.Timeout | undefined;
  let unregisterRun: (() => void) | undefined;
  let settleRun: ((outcome: RunStopOutcome) => void) | undefined;
  let runStarted = false;
  let stop: RunStopOutcome;

  const client = getOfficialAgentClient(launch.wsUrl, launch.apiKey);

  const cancel = () => {
    if (runStarted) {
      client.sendFrame({
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "run",
        runId: input.runId,
        op: "cancel",
        payload: {}
      });
    }
    if (!cancelTimer) {
      cancelTimer = setTimeout(() => {
        settleRun?.({ result: { stopReason: "cancelled" } });
      }, CANCEL_GRACE_MS);
    }
  };
  input.signal?.addEventListener("abort", cancel, { once: true });

  events.start();
  try {
    signal.throwIfAborted();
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
            event.payload.resultSummary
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
    const workspaceContext = longPromptContext(input, english);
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

      const name =
        typeof frame.payload.name === "string" ? frame.payload.name : "";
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
      let awaitingApproval = false;

      const timedOut = () =>
        awaitingApproval
          ? mcpText(
              english
                ? "Still waiting for approval. The outcome will be reported in a later turn."
                : "仍在等待用户审批，结果将在后续轮次告知。"
            )
          : mcpText(
              english
                ? "DeepWrite tool timed out."
                : "DeepWrite 工具调用超时。",
              true
            );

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
              () => {
                awaitingApproval = true;
              }
            );
            return record(result);
          } catch (error) {
            if (signal.aborted) return record(abortResult());
            if (deadline.aborted) return record(timedOut());
            return record(
              mcpText(
                error instanceof Error
                  ? error.message
                  : "DeepWrite tool failed.",
                true
              )
            );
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
      runStarted = true;
    };

    stop = await new Promise<RunStopOutcome>((resolve) => {
      let resolved = false;
      const done = (outcome: RunStopOutcome) => {
        if (resolved) return;
        resolved = true;
        resolve(outcome);
      };
      settleRun = done;

      unregisterRun = client.registerRun(input.runId, (frame) => {
        if (resolved) return;

        if (frame.ch === "acp") {
          const rpc = record(frame.rpc);
          const params = record(rpc.params);
          if (!signal.aborted && params.update !== undefined) {
            events.update(params.update);
          }
          return;
        }

        if (frame.ch === "mcp") {
          if (frame.op === "call") {
            handleMcpCall(frame);
          }
          return;
        }

        if (frame.op === "notice") {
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
          const stopReason =
            typeof frame.payload.stopReason === "string"
              ? frame.payload.stopReason
              : "end_turn";
          const usage = mapGatewayUsage(frame.payload.usage);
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
              ...(usage ? { usage } : {})
            }
          });
          return;
        }

        if (frame.op === "error") {
          const rawCode =
            typeof frame.payload.code === "string"
              ? frame.payload.code
              : "run_failed";
          const rawMessage =
            typeof frame.payload.message === "string"
              ? frame.payload.message
              : "";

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
                done(
                  mapGatewayError(
                    "sync_failed",
                    error instanceof Error ? error.message : "",
                    english
                  )
                );
              });
            return;
          }

          done(mapGatewayError(rawCode, rawMessage, english));
        }
      });

      try {
        sendRunStart();
      } catch (error) {
        done(
          mapGatewayError(
            "run_failed",
            error instanceof Error ? error.message : "",
            english
          )
        );
      }
    });
  } catch (error) {
    if (error instanceof OfficialAgentAuthError) {
      stop = mapGatewayError("auth_failed", error.message, english);
    } else {
      stop = mapGatewayError(
        "run_failed",
        error instanceof Error ? error.message : "",
        english
      );
    }
  } finally {
    input.signal?.removeEventListener("abort", cancel);
    clearTimeout(cancelTimer);
    unregisterRun?.();
    lifecycle.abort();
  }

  if (input.signal?.aborted) {
    events.finish({
      ...("result" in stop ? stop.result : {}),
      stopReason: "cancelled"
    });
  } else if ("result" in stop) {
    events.finish(stop.result);
  } else {
    events.failed(stop.message, stop.code);
  }
}

export async function* runOfficialAgent(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  onDirtyFiles?: (dirtyFiles: OfficialAgentDirtyFile[]) => void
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
    onDirtyFiles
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

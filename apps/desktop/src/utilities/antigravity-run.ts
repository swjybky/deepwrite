import { lstat, readFile } from "node:fs/promises";
import {
  type AgentPromptCommandPayload,
  type AgentRuntimeRef,
  type AgentUserInputSource,
  type ExternalAgentRuntime
} from "@deepwrite/contracts";
import {
  AsyncEventQueue,
  createExternalAgentWritingTools,
  renderExternalAcademicWorkspaceContext,
  renderExternalLongWorkspaceContext,
  renderExternalMysteryWorkspaceContext,
  renderProposalSettlements,
  type AgentRunInput,
  type AgentRuntimeEvent,
  type AgentUserInputRequester,
  type PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import { nowIso } from "@deepwrite/shared";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import {
  AcpRequestError,
  AcpTimeoutError,
  ACP_SESSION_TIMEOUT,
  antigravityConfigOptions
} from "./antigravity-acp";
import { createAntigravityEvents } from "./antigravity-events";
import {
  acquireAntigravityHost,
  releaseAntigravityHost,
  type AntigravityHost,
  type AntigravityTurn
} from "./antigravity-host";
import { createAntigravitySubagentObserver } from "./antigravity-subagent-observer";
import { mcpText } from "./antigravity-mcp";
import {
  normalizedArguments,
  permitKey,
  antigravityPermissionReason,
  DW_MCP_TOOL_PREFIX,
  deepwriteMcpCall,
  permissionOutcome,
  record
} from "./antigravity-permission";

type Runtime = Extract<ExternalAgentRuntime, { provider: "antigravity" }>;
type Session = { workId: string; acpSessionId: string; updatedAt: string };
type Broker = Pick<PiAgentRuntimeAdapter, "waitForUserInput">;
type AntigravityRunStage =
  | "prepare"
  | "initialize"
  | "session_resume"
  | "session_new"
  | "session_configure"
  | "session_prompt";
const CONNECT_STAGES = new Set<AntigravityRunStage>([
  "prepare",
  "initialize",
  "session_resume",
  "session_new"
]);
const APPROVAL_WINDOW = 150_000;
class AntigravityModelMissingError extends Error {}

let sessionWrite = Promise.resolve();
async function readSessions(path: string): Promise<Record<string, unknown>> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1)
      throw new Error("Invalid Antigravity session store.");
    return record(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

function saveSession(path: string, id: string, entry: Session) {
  const write = sessionWrite.then(async () => {
    await writeJsonAtomic(path, { ...(await readSessions(path)), [id]: entry });
  });
  sessionWrite = write.catch(() => undefined);
  return write;
}

async function executeAntigravity(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  emit: (event: AgentRuntimeEvent) => void
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const events = createAntigravityEvents(
    ids,
    runtime,
    emit,
    launch.subagents ? { subagents: launch.subagents } : undefined
  );
  const english = input.promptLocale === "en-US";
  const lifecycle = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([input.signal, lifecycle.signal])
    : lifecycle.signal;
  const abortResult = () =>
    mcpText(english ? "Run cancelled." : "已取消本轮运行。", true);
  let host: AntigravityHost | undefined;
  let subagentObserver:
    ReturnType<typeof createAntigravitySubagentObserver> | undefined;
  let sessionId: string | undefined;
  let cancelTimer: NodeJS.Timeout | undefined;
  let prompting = false;
  let approvalInterrupted = false;
  let approvals = 0;
  let stage: AntigravityRunStage = "prepare";
  let resumeFallbackNotice: string | undefined;
  let stop:
    { result: Record<string, unknown> } | { message: string; code: string };
  const cancel = () => {
    if (!sessionId || !prompting) {
      void host?.close();
      return;
    }
    host?.acp.notify("session/cancel", { sessionId });
    cancelTimer = setTimeout(() => void host?.close(), 10_000);
  };
  const interruptApproval = () => {
    if (approvalInterrupted) return;
    approvalInterrupted = true;
    cancel();
    lifecycle.abort();
    void host?.close();
  };
  input.signal?.addEventListener("abort", cancel, { once: true });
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
        if (event.type === "agent.tool_completed")
          events.toolResult(
            event.payload.toolCallId,
            event.payload.resultSummary,
            event.payload.details
          );
        else emit(event);
      }
    );
    const activeTools = new Set(
      tools.tools.map(({ name }) => `${DW_MCP_TOOL_PREFIX}${name}`)
    );
    const permissionIds = new Set<string>();
    const permits = new Map<
      string,
      { toolCallId: string; consumed: boolean }
    >();
    let toolQueue = Promise.resolve();
    const turn: AntigravityTurn = {
      call: (name, rawArgs) => {
        if (signal.aborted) return Promise.resolve(abortResult());
        const key = permitKey(name, rawArgs);
        const authorized = permits.get(key);
        if (!authorized || authorized.consumed)
          return Promise.resolve(
            mcpText("This call has no active Antigravity permission.", true)
          );
        const { toolCallId } = authorized;
        authorized.consumed = true;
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
        const run = toolQueue.then(async () => {
          if (signal.aborted) return abortResult();
          if (deadline.aborted)
            return mcpText("Tool timed out before execution.", true);
          try {
            return await tools.execute(
              name,
              toolCallId,
              normalizedArguments(rawArgs),
              callSignal,
              (source) => {
                awaitingApproval = source ?? "write_approval";
              }
            );
          } catch (error) {
            if (signal.aborted) return abortResult();
            if (deadline.aborted) return timedOut();
            if (awaitingApproval === "write_approval") return timedOut();
            return mcpText(
              error instanceof Error ? error.message : "DeepWrite tool failed.",
              true
            );
          }
        });
        toolQueue = run.then(
          () => {
            permits.delete(key);
          },
          () => {
            permits.delete(key);
          }
        );
        return new Promise((resolve, reject) => {
          const onAbort = () =>
            resolve(signal.aborted ? abortResult() : timedOut());
          callSignal.addEventListener("abort", onAbort, { once: true });
          void run.then(
            (result) => {
              callSignal.removeEventListener("abort", onAbort);
              resolve(result);
            },
            (error: unknown) => {
              callSignal.removeEventListener("abort", onAbort);
              reject(error);
            }
          );
        });
      },
      onUpdate: (params) => {
        if (prompting && params.sessionId === sessionId && !signal.aborted) {
          events.update(params.update);
          const update = record(params.update);
          if (
            (update.sessionUpdate === "tool_call" ||
              update.sessionUpdate === "tool_call_update") &&
            (update.name === "invoke_subagent" ||
              update.name === "send_message")
          ) {
            void subagentObserver?.pollNow();
          }
        }
      },
      onPermission: async (params) => {
        const tool = record(params.toolCall);
        const toolCallId = tool.toolCallId;
        const deny = permissionOutcome(params.options, false);
        if (
          signal.aborted ||
          !prompting ||
          params.sessionId !== sessionId ||
          typeof toolCallId !== "string" ||
          permissionIds.has(toolCallId)
        )
          return deny;
        permissionIds.add(toolCallId);
        if (toolCallId.includes(":")) {
          await subagentObserver?.pollNow();
        }
        const reason = await antigravityPermissionReason(
          launch.cwd,
          tool,
          activeTools
        );
        if (signal.aborted || !prompting) return deny;
        if (reason) {
          events.denied(tool, reason, english);
          return deny;
        }
        const allow = permissionOutcome(params.options, true);
        if (allow.outcome.outcome !== "selected") return deny;
        const call = deepwriteMcpCall(tool);
        if (call) {
          const key = permitKey(call.name, call.args);
          if (permits.has(key)) {
            events.denied(
              tool,
              english
                ? "Identical DeepWrite call already pending"
                : "相同的 DeepWrite 调用仍在处理",
              english
            );
            return deny;
          }
          permits.set(key, { toolCallId, consumed: false });
        }
        return allow;
      }
    };
    const params = {
      cwd: launch.cwd,
      mcpServers: [
        {
          name: "deepwrite",
          command: launch.bridgeCommand,
          args: [launch.bridgeEntry],
          env: [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }]
        }
      ]
    };
    await sessionWrite;
    const saved = record(
      (await readSessions(launch.sessionsFile))[input.sessionId]
    );
    const resumeId =
      input.conversationHistoryMode !== "replace" &&
      saved.workId === launch.workId &&
      typeof saved.acpSessionId === "string"
        ? saved.acpSessionId
        : undefined;
    let restored = false;
    const openSession = async (opened: AntigravityHost) => {
      const { acp } = opened;
      if (!opened.reused) {
        stage = "initialize";
        const initialize = await acp.initialize(signal);
        if (initialize.protocolVersion !== 1)
          throw new Error("Antigravity ACP protocol is not supported.");
      }
      sessionId = resumeId === opened.sessionId ? resumeId : undefined;
      resumeFallbackNotice = undefined;
      if (resumeId && resumeId !== opened.sessionId) {
        try {
          stage = "session_resume";
          const establish = await acp.request(
            "session/resume",
            { ...params, sessionId: resumeId },
            { signal, timeout: ACP_SESSION_TIMEOUT }
          );
          sessionId =
            typeof establish.sessionId === "string"
              ? establish.sessionId
              : resumeId;
        } catch (error) {
          if (
            acp.networkFailure ||
            !(error instanceof AcpRequestError) ||
            error.reason !== "acp_error" ||
            signal.aborted
          )
            throw error;
          resumeFallbackNotice = english
            ? "Could not resume Antigravity. Starting a new session with recent DeepWrite history."
            : "无法恢复 Antigravity 会话，已用最近的对话记录重新开始。";
        }
      }
      restored = Boolean(sessionId);
      if (!sessionId) {
        stage = "session_new";
        const establish = await acp.request("session/new", params, {
          signal,
          timeout: ACP_SESSION_TIMEOUT
        });
        if (typeof establish.sessionId !== "string" || !establish.sessionId)
          throw new Error("Antigravity returned no session ID.");
        sessionId = establish.sessionId;
      }
      opened.sessionId = sessionId;
      stage = "session_configure";
      await acp.request(
        "session/set_mode",
        { sessionId, modeId: "default" },
        { signal }
      );
      const configured = await acp
        .request(
          "session/set_config_option",
          { sessionId, configId: "model", value: selection.model },
          { signal }
        )
        .catch((error: unknown) => {
          if (
            !acp.networkFailure &&
            error instanceof AcpRequestError &&
            error.reason === "acp_error"
          )
            throw new AntigravityModelMissingError();
          throw error;
        });
      if (
        antigravityConfigOptions(configured, "model").current !==
        selection.model
      ) {
        if (acp.networkFailure)
          throw new AcpRequestError({
            code: -32603,
            message: "network failure"
          });
        throw new AntigravityModelMissingError();
      }
      const thoughtLevel =
        selection.thoughtLevel ??
        antigravityConfigOptions(configured, "thought_level").current;
      if (thoughtLevel) {
        const result = await acp.request(
          "session/set_config_option",
          { sessionId, configId: "thought_level", value: thoughtLevel },
          { signal }
        );
        if (
          antigravityConfigOptions(result, "thought_level").current !==
          thoughtLevel
        )
          throw new Error(
            "Antigravity did not select the requested reasoning level."
          );
      }
    };
    const connectingAt = performance.now();
    for (;;) {
      signal.throwIfAborted();
      host = await acquireAntigravityHost(launch, tools.tools);
      host.turn = turn;
      const { reused } = host;
      try {
        signal.throwIfAborted();
        await openSession(host);
        break;
      } catch (error) {
        // An idle process can lose its connection, for example during sleep.
        // Nothing was sent yet, so a new process can take over.
        if (!reused || signal.aborted) throw error;
        await releaseAntigravityHost(host, false);
      }
    }
    if (!sessionId) throw new Error("Antigravity returned no session ID.");
    console.info("Antigravity session ready", {
      reused: host.reused,
      milliseconds: Math.round(performance.now() - connectingAt)
    });
    await saveSession(launch.sessionsFile, input.sessionId, {
      workId: launch.workId,
      acpSessionId: sessionId,
      updatedAt: nowIso()
    });
    const history = !restored
      ? input.conversationHistory
          ?.slice(-12)
          .map(({ role, content }) => `${role}: ${content.slice(0, 4_000)}`)
          .join("\n\n")
      : undefined;
    const settlements = renderProposalSettlements(
      input.proposalSettlements,
      input.promptLocale
    );
    const workspaceContext = [
      renderExternalLongWorkspaceContext(
        input.workspaceContext?.longWorkspace,
        english
      ),
      renderExternalAcademicWorkspaceContext(
        input.workspaceContext?.academicWorkspace,
        english
      ),
      renderExternalMysteryWorkspaceContext(
        input.workspaceContext?.mysteryWorkspace,
        english
      )
    ]
      .filter(Boolean)
      .join("\n\n");
    const prompt = [
      ...(history
        ? [{ type: "text", text: `Recent DeepWrite conversation:\n${history}` }]
        : []),
      ...(settlements ? [{ type: "text", text: settlements }] : []),
      ...(workspaceContext ? [{ type: "text", text: workspaceContext }] : []),
      { type: "text", text: input.prompt },
      ...(input.attachments ?? []).map((attachment) =>
        attachment.kind === "image"
          ? {
              type: "image",
              data: attachment.data,
              mimeType: attachment.mediaType
            }
          : { type: "text", text: `${attachment.name}\n${attachment.content}` }
      )
    ];
    signal.throwIfAborted();
    subagentObserver = createAntigravitySubagentObserver({
      home: launch.home,
      parentSessionId: sessionId,
      sink: events
    });
    await subagentObserver.captureBaseline();
    signal.throwIfAborted();
    events.start();
    if (resumeFallbackNotice) {
      events.notice(resumeFallbackNotice);
    }
    prompting = true;
    stage = "session_prompt";
    subagentObserver.start();
    stop = {
      result: await host.acp.request(
        "session/prompt",
        { sessionId, prompt },
        { timeout: 60 * 60_000 }
      )
    };
  } catch (error) {
    if (!input.signal?.aborted && !approvalInterrupted) {
      console.warn("Antigravity turn failed", {
        stage,
        errorName: error instanceof Error ? error.name : typeof error,
        ...(error instanceof AcpTimeoutError
          ? { method: error.method }
          : error instanceof AcpRequestError
            ? { reason: error.reason }
            : {}),
        networkFailure: Boolean(host?.acp.networkFailure),
        message: error instanceof Error ? error.message : String(error)
      });
    }
    const isTimeout =
      error instanceof AcpTimeoutError ||
      (error instanceof Error && error.name === "TimeoutError");
    const isConnectTimeout =
      isTimeout &&
      (CONNECT_STAGES.has(stage) ||
        (error instanceof AcpTimeoutError &&
          (error.method === "initialize" ||
            error.method === "session/new" ||
            error.method === "session/resume")));
    if (
      error instanceof AcpRequestError &&
      error.reason === "sign_in_required"
    ) {
      stop = {
        code: "antigravity.sign_in_required",
        message: english
          ? "Sign in to Google in Antigravity settings before trying again."
          : "请在 Antigravity 设置中登录 Google 后重试。"
      };
    } else if (isTimeout) {
      stop = {
        code: "antigravity.network",
        message: isConnectTimeout
          ? english
            ? "Connecting to Antigravity timed out. Check your network or the Antigravity System proxy setting."
            : "连接 Antigravity 超时，请检查网络或设置中的 Antigravity 系统代理。"
          : english
            ? "Antigravity timed out. Check your network or the Antigravity System proxy setting and try again."
            : "Antigravity 响应超时，请检查网络或 Antigravity 系统代理后重试。"
      };
    } else if (
      host?.acp.networkFailure ||
      (error instanceof AcpRequestError && error.reason === "network")
    ) {
      stop = {
        code: "antigravity.network",
        message: english
          ? "Could not connect to Google. Check your network or proxy."
          : "无法连接 Google，请检查网络或代理。"
      };
    } else if (error instanceof AntigravityModelMissingError) {
      stop = {
        code: "antigravity.model_missing",
        message: english
          ? "This Antigravity model is no longer available. Refresh the model list and choose again."
          : "这个模型已不在 Antigravity 的可用列表里，请刷新模型列表后重选。"
      };
    } else {
      stop = {
        code: "antigravity.run_failed",
        message: english
          ? "Antigravity could not complete the turn."
          : "Antigravity 未能完成本轮对话。"
      };
    }
  } finally {
    prompting = false;
    input.signal?.removeEventListener("abort", cancel);
    clearTimeout(cancelTimer);
    await subagentObserver?.stopAndFlush();
    // Only a turn that ended cleanly leaves a process worth keeping.
    const keep =
      !signal.aborted &&
      "result" in stop! &&
      stop.result.stopReason === "end_turn" &&
      !host?.acp.networkFailure &&
      !subagentObserver?.hasActiveSubagents();
    lifecycle.abort();
    if (host) await releaseAntigravityHost(host, keep);
  }
  if (input.signal?.aborted)
    events.finish({
      ...("result" in stop ? stop.result : {}),
      stopReason: "cancelled"
    });
  else if (approvalInterrupted)
    events.failed(
      english
        ? "Review is still pending, so this run stopped. Review the proposal; your decision will be included in your next message."
        : "修改仍在等待人工审批，本轮已停止。请处理提案，审批结果将在下一轮消息中告知智能体。",
      "antigravity.approval"
    );
  else if ("result" in stop) events.finish(stop.result);
  else events.failed(stop.message, stop.code);
}

export async function* runAntigravity(
  input: AgentRunInput,
  selection: NonNullable<AgentPromptCommandPayload["externalAgent"]>,
  launch: Runtime,
  runtime: AgentRuntimeRef,
  broker: Broker
): AsyncIterable<AgentRuntimeEvent> {
  const queue = new AsyncEventQueue<AgentRuntimeEvent>();
  // A consumer that stops reading (for example after an invalid event) must
  // also stop the native turn, or it keeps calling DeepWrite tools unseen.
  const abandoned = new AbortController();
  const run = executeAntigravity(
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
    (event) => queue.push(event)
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

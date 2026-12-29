import {
  canonicalWritingToolName,
  createEnvelope,
  isMainAgentOnlyToolName,
  MAIN_AGENT_ONLY_TOOL_DENIAL,
  type AgentRuntimeRef,
  type AgentUserInputSource,
  type ExternalAgentSelection,
  type LocalAgentLaunch,
  type LocalAgentProbe,
  type LocalAgentRuntime,
  type LocalCopyEdit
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
import { createId } from "@deepwrite/shared";
import { localAgentEnv } from "../extras/local-agent-env";
import {
  permitKey,
  normalizedArguments,
  isWritingContextEdit
} from "./antigravity-permission";
import { createAntigravityEvents } from "./antigravity-events";
import { PiAuthError } from "./local-pi-events";
import { PiRpcTimeout } from "./local-pi-rpc";
import { namedCopyTools, piCopyTools } from "./local-pi-copies";
import { readLocalAgentContext } from "./local-agent-context";
import type { LocalSdkRun } from "./local-agent-sdk";
import { mappedSkillNames } from "./work-mapping-layout";
import type { UtilityCommandHandlerContext } from "./runtime";
import { inspectCodex, runCodex } from "./local-codex";
import { UNIDENTIFIED_CODEX_MEMBER } from "./local-codex-config";

type Broker = Pick<PiAgentRuntimeAdapter, "waitForUserInput">;
type Events = ReturnType<typeof createAntigravityEvents>;
const adapters = {
  codex: { inspect: inspectCodex, run: runCodex },
  pi: {
    inspect: async (ctx: ReturnType<typeof context>) =>
      (await import("./local-pi")).inspectPi(ctx),
    run: async (run: LocalSdkRun) => (await import("./local-pi")).runPi(run)
  },
  "claude-code": {
    inspect: async (ctx: ReturnType<typeof context>) =>
      (await import("./local-claude")).inspectClaude(ctx),
    run: async (run: LocalSdkRun) =>
      (await import("./local-claude")).runClaude(run)
  }
};
const message = (text: string, isError = true) => ({
  content: [{ type: "text" as const, text }],
  isError
});
function context(launch: LocalAgentLaunch, signal: AbortSignal) {
  const { executable, version, cwd, home, tmp, proxyUrl, provider } = launch;
  return {
    executable,
    version,
    cwd,
    tmp,
    signal,
    env: localAgentEnv(tmp, provider, proxyUrl, process.env, home)
  };
}

export async function inspectLocalAgent(
  launch: LocalAgentLaunch
): Promise<LocalAgentProbe> {
  const signal = AbortSignal.timeout(30_000);
  try {
    return await adapters[launch.provider].inspect(context(launch, signal));
  } catch (error) {
    if (
      launch.provider === "pi" &&
      (signal.aborted || error instanceof PiRpcTimeout)
    )
      return { state: "timeout", models: [] };
    return { state: signal.aborted ? "offline" : "unavailable", models: [] };
  }
}

function writingTools(
  input: AgentRunInput,
  runtime: AgentRuntimeRef,
  broker: Broker,
  events: Events,
  emit: (event: AgentRuntimeEvent) => void,
  signal: AbortSignal,
  onApprovalInterrupted: () => void
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const request: AgentUserInputRequester = (
    question,
    requestSignal = signal
  ) => {
    const requestId = createId("review");
    const response = broker.waitForUserInput(
      { ...ids, requestId, questions: question.questions },
      AbortSignal.any([requestSignal, AbortSignal.timeout(80_000)])
    );
    emit({
      type: "agent.user_input_requested",
      ...ids,
      payload: { ...question, requestId, runtime }
    });
    return response;
  };
  const host = createExternalAgentWritingTools(
    input,
    runtime,
    request,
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
  let queue = Promise.resolve();
  // Preserve the original result if the model retries a submitted change
  // after a delayed review, even across two SDK turns of a single team run.
  type ToolResult = Awaited<ReturnType<LocalSdkRun["call"]>>;
  const mutations = new Map<string, ToolResult>();
  const call: LocalSdkRun["call"] = (requestedName, args, caller) => {
    const name = canonicalWritingToolName(requestedName);
    // Check provenance before returning a cached result or invoking the tool.
    if (caller !== "main" && isWritingContextEdit(name, args))
      return Promise.resolve(
        message(
          "Only the main agent can edit AGENTS.md or Distilled Experience."
        )
      );
    if (caller !== "main" && isMainAgentOnlyToolName(name))
      return Promise.resolve(message(MAIN_AGENT_ONLY_TOOL_DENIAL));
    if (signal.aborted || !host.tools.some((tool) => tool.name === name))
      return Promise.resolve(message("Inactive tool."));
    const key = permitKey(name, args);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(89_000)]);
    const task = queue.then(async () => {
      // A blocked edit can be followed by a read and the same edit in one
      // batch. Only earlier calls that actually submitted a proposal count.
      const duplicate = mutations.get(key);
      if (duplicate) return duplicate;
      if (deadline.aborted) return message("Inactive tool.");
      const toolCallId = createId("local_tool");
      const member =
        caller &&
        caller !== "main" &&
        events.subagentToolStarted(caller.agentId, toolCallId, name, args)
          ? caller.agentId
          : undefined;
      if (!member)
        events.update({ sessionUpdate: "tool_call", toolCallId, name, args });
      const settle = (failed: boolean, content: ToolResult["content"]) => {
        if (member)
          events.subagentToolCompleted(
            member,
            toolCallId,
            content.map(({ text }) => text).join("\n"),
            failed
          );
        else
          events.update({
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: failed ? "failed" : "completed",
            ...(failed
              ? { content: content.map((block) => ({ content: block })) }
              : {})
          });
      };
      let waiting: AgentUserInputSource | undefined;
      let submitted = false;
      let response: ToolResult;
      try {
        const result = await host.execute(
          name,
          toolCallId,
          normalizedArguments(args),
          deadline,
          (source) => {
            waiting = source ?? "write_approval";
          },
          () => {
            submitted = true;
          }
        );
        response = {
          content: result.content
            .filter((block) => block.type === "text")
            .map((block) => ({ type: "text" as const, text: block.text }))
        };
        settle(false, response.content);
      } catch (error) {
        const writeApprovalPending = waiting === "write_approval" && submitted;
        if (writeApprovalPending && !signal.aborted) onApprovalInterrupted();
        response =
          waiting === "dw_preset_change"
            ? message(
                "Preset review timed out before confirmation. No changes were saved.",
                true
              )
            : writeApprovalPending
              ? message(
                  "Approval is still pending. This run has stopped; the user's decision will be reported in the next turn."
                )
              : message(
                  error instanceof Error
                    ? error.message
                    : "DeepWrite could not complete this tool call."
                );
        settle(true, response.content);
      }
      if (submitted) mutations.set(key, response);
      return response;
    });
    queue = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  };
  return { tools: host.tools, call, drain: () => queue };
}

// A transcript may include turns from other providers. Only restore turns
// whose accepted run IDs belong to this account, profile, work and session.
// Losing this in-memory provenance on restart is safer than inferring it.
const historyScopes = new Map<string, string>();
function historyScope(input: AgentRunInput, launch: LocalAgentRuntime) {
  return JSON.stringify([
    launch.provider,
    launch.identity,
    launch.workId,
    input.sessionId
  ]);
}
function sameAccountHistory(input: AgentRunInput, launch: LocalAgentRuntime) {
  const scope = historyScope(input, launch);
  return input.conversationHistory
    ?.filter((turn) => turn.runId && historyScopes.get(turn.runId) === scope)
    .slice(-12)
    .map(({ role, content }) => role + ": " + content.slice(0, 4000))
    .join("\n");
}

async function execute(
  input: AgentRunInput,
  selection: ExternalAgentSelection,
  launch: LocalAgentRuntime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  bridge: UtilityCommandHandlerContext | undefined,
  emit: (event: AgentRuntimeEvent) => void
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const events = createAntigravityEvents(ids, runtime, emit, {
    subagents: launch.members.map((member) => ({
      id: member.nativeName,
      nativeName: member.nativeName,
      name: member.description.split(" — ")[0]!.slice(0, 80)
    }))
  });
  const english = input.promptLocale === "en-US";
  const lifecycle = new AbortController();
  const signal = AbortSignal.any([
    lifecycle.signal,
    AbortSignal.timeout(3600_000),
    ...(input.signal ? [input.signal] : [])
  ]);
  let stage: "context" | "run" = "context";
  let usage: { inputTokens: number; outputTokens: number } | undefined;
  let drain: (() => Promise<void>) | undefined;
  let failed = false;
  let approvalInterrupted = false;
  let piAuthFailed = false;
  events.start();
  try {
    signal.throwIfAborted();
    if (input.attachments?.some((attachment) => attachment.kind === "image"))
      throw new Error("Unsupported attachment.");
    const references = await readLocalAgentContext(launch, input);
    const host = writingTools(
      input,
      runtime,
      broker,
      events,
      emit,
      signal,
      () => {
        approvalInterrupted = true;
        lifecycle.abort();
      }
    );
    drain = host.drain;
    // Document listings omit the work title and cannot tell the model which
    // section is open in the editor.
    const workspace = input.workspaceContext;
    const sections = workspace?.shortWorkspace ?? workspace?.scriptWorkspace;
    const work = sections ?? workspace?.wemediaWorkspace;
    const prompt = [
      sameAccountHistory(input, launch),
      renderProposalSettlements(input.proposalSettlements, input.promptLocale),
      launch.provider === "pi" &&
        (english ? "Current work " : "当前作品 ") +
          JSON.stringify({
            title: work?.title ?? workspace?.longWorkspace?.title,
            stage: work?.activeStageId,
            section: sections?.activeSectionId
          }),
      renderExternalLongWorkspaceContext(
        input.workspaceContext?.longWorkspace,
        english
      ),
      ...(input.attachments ?? []).map((attachment) =>
        attachment.kind === "image"
          ? ""
          : attachment.name + "\n" + attachment.content
      ),
      input.prompt
    ]
      .filter(Boolean)
      .join("\n\n");
    const text = (delta: string) =>
      events.update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: delta }
      });
    const saveCopy = async (edit: LocalCopyEdit) => {
      signal.throwIfAborted();
      const result = await bridge?.requestInternalCommand(
        "core",
        createEnvelope("core.local_edit_copy", edit, {
          id: createId("copy"),
          context: { ...ids, resourceId: launch.workId }
        }),
        { timeoutMs: 15_000 }
      );
      if (result?.status !== "accepted") throw new Error("Copy not updated.");
    };
    const copies = launch.activePaths.length
      ? piCopyTools(
          launch,
          saveCopy,
          input.writeApprovalMode === "auto-approve"
        )
      : undefined;
    const pi = launch.provider === "pi";
    // Pi keeps copies on a server of their own. The others get one tool list.
    const beside = copies && !pi ? namedCopyTools(copies) : undefined;
    const run: LocalSdkRun = {
      ...context(launch, signal),
      ...(pi
        ? {
            piSubagentsPath: launch.piSubagentsPath,
            ...(copies ? { copies } : {})
          }
        : {}),
      skills: mappedSkillNames(launch.provider, launch.activePaths),
      model: selection.model,
      thoughtLevel: selection.thoughtLevel,
      identity: launch.identity,
      bridgeEntry: launch.bridgeEntry,
      bridgeCommand: launch.bridgeCommand,
      rules: [launch.rules, references].filter(Boolean).join("\n\n"),
      prompt,
      members: launch.members,
      tools: [...host.tools, ...(beside?.tools ?? [])],
      call: async (name, args, caller) =>
        (await beside?.call(name, args)) ?? host.call(name, args, caller),
      text,
      memberStarted: (id, nativeName, task) =>
        events.bindSubagentConversation(id, id, {
          typeName: nativeName,
          ...(nativeName === UNIDENTIFIED_CODEX_MEMBER
            ? { role: english ? "Unidentified role" : "未识别岗位" }
            : {}),
          prompt: task
        }),
      memberTaskUpdated: (id, task, nativeName) =>
        events.subagentTaskUpdated(
          id,
          task,
          nativeName && nativeName !== UNIDENTIFIED_CODEX_MEMBER
            ? { typeName: nativeName }
            : undefined
        ),
      memberMessage: (id, delta) => events.subagentMessage(id, delta),
      memberThinking: (id, delta) => events.subagentThinking(id, delta),
      memberToolStarted: (id, callId, name) =>
        events.subagentToolStarted(id, callId, name, {}),
      memberToolCompleted: (id, callId, failed) =>
        events.subagentToolCompleted(id, callId, "", failed),
      memberUsage: (id, inputTokens, outputTokens) =>
        events.subagentUsage(id, { inputTokens, outputTokens }),
      memberCompleted: (id, summary, status) =>
        events.subagentCompleted(id, {
          status,
          summary,
          ...(status !== "completed" && summary
            ? { errorMessage: summary }
            : {})
        }),
      usage: (inputTokens, outputTokens) => {
        usage = {
          inputTokens: inputTokens + (usage?.inputTokens ?? 0),
          outputTokens: outputTokens + (usage?.outputTokens ?? 0)
        };
      }
    };
    stage = "run";
    signal.throwIfAborted();
    await adapters[launch.provider].run(run);
    // An SDK can finish its stream before an in-flight tool callback settles.
    // Do not treat that as a completed turn while a proposal still needs review.
    await drain();
    signal.throwIfAborted();
  } catch (error) {
    failed = true;
    piAuthFailed = error instanceof PiAuthError;
  } finally {
    lifecycle.abort();
    await drain?.();
  }
  if (input.signal?.aborted) events.finish({ stopReason: "cancelled", usage });
  else if (approvalInterrupted) {
    events.failed(
      english
        ? "Review is still pending, so this run stopped. Review the proposal; your decision will be included in your next message."
        : "修改仍在等待人工审批，本轮已停止。请处理提案，审批结果将在下一轮消息中告知智能体。",
      "local_agent.approval"
    );
  } else if (!failed) {
    historyScopes.set(input.runId, historyScope(input, launch));
    if (historyScopes.size > 1024)
      historyScopes.delete(historyScopes.keys().next().value!);
    events.finish({ stopReason: "end_turn", usage });
  } else if (piAuthFailed) {
    const codex = selection.model.startsWith("openai-codex/");
    events.failed(
      codex
        ? english
          ? "Pi sign-in expired. In Settings → Pi, sign in to ChatGPT separately or reuse your current Codex sign-in."
          : "Pi 登录已失效。请在设置的 Pi 页面独立登录 ChatGPT，或重新复用 Codex 登录。"
        : english
          ? "Check this provider’s credentials in Pi and refresh its models in Settings."
          : "请检查 Pi 中该服务商的登录凭据，然后在设置中刷新模型。",
      "local_agent.auth"
    );
  } else
    events.failed(
      stage === "context"
        ? english
          ? "Check work bindings, unique titles and text attachment sizes."
          : "请检查作品绑定和引用条目名称，缩短过长的内容并移除图片附件。"
        : english
          ? "The local SDK could not finish. Recheck the account, model and installation in Settings."
          : "本机智能体未完成本轮请求，请在设置中复检账号、模型和程序。",
      "local_agent." + stage
    );
}

export async function* runLocalAgent(
  input: AgentRunInput,
  selection: ExternalAgentSelection,
  launch: LocalAgentRuntime,
  runtime: AgentRuntimeRef,
  broker: Broker,
  bridge?: UtilityCommandHandlerContext
): AsyncIterable<AgentRuntimeEvent> {
  const queue = new AsyncEventQueue<AgentRuntimeEvent>();
  const abandoned = new AbortController();
  const signal = input.signal
    ? AbortSignal.any([abandoned.signal, input.signal])
    : abandoned.signal;
  const pending = execute(
    { ...input, signal },
    selection,
    launch,
    runtime,
    broker,
    bridge,
    (event) => queue.push(event)
  );
  void pending.then(
    () => queue.close(),
    () => queue.close()
  );
  try {
    yield* queue;
  } finally {
    abandoned.abort();
    await pending;
  }
}

import { z } from "zod";
import {
  createEnvelope,
  type AgentRuntimeRef,
  type ExternalAgentSelection,
  type LocalAgentLaunch,
  type LocalAgentProbe,
  type LocalAgentRuntime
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
import { readLocalAgentContext } from "./local-agent-context";
import type { LocalSdkRun } from "./local-agent-sdk";
import type { UtilityCommandHandlerContext } from "./runtime";
import { inspectCodex, runCodex } from "./local-codex";

type Broker = Pick<PiAgentRuntimeAdapter, "waitForUserInput">;
type Events = ReturnType<typeof createAntigravityEvents>;
const adapters = {
  codex: { inspect: inspectCodex, run: runCodex },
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
const copyResult = z
  .object({ replacement: z.string().trim().min(1).max(100_000) })
  .strict();
const delegation = z
  .object({
    delegate: z
      .array(
        z
          .object({ member: z.string(), task: z.string().min(1).max(20_000) })
          .strict()
      )
      .min(1)
      .max(4)
  })
  .strict();

function context(launch: LocalAgentLaunch, signal: AbortSignal) {
  const { executable, version, cwd, tmp, proxyUrl, provider } = launch;
  return {
    executable,
    version,
    cwd,
    tmp,
    signal,
    env: localAgentEnv(tmp, provider, proxyUrl)
  };
}

export async function inspectLocalAgent(
  launch: LocalAgentLaunch
): Promise<LocalAgentProbe> {
  const signal = AbortSignal.timeout(30_000);
  try {
    return await adapters[launch.provider].inspect(context(launch, signal));
  } catch {
    return { state: signal.aborted ? "offline" : "unavailable", models: [] };
  }
}

// Codex's stream has no reliable child permission boundary. Accept one bounded
// roster of tasks and create separate, tool-scoped SDK turns for those members.
export async function runLocalTeam(
  run: LocalSdkRun,
  events: Events,
  send = runCodex
) {
  const roster = run.members.map(({ nativeName, description, tools }) => ({
    member: nativeName,
    description,
    tools
  }));
  const single = { ...run, members: [] };
  let initial = "";
  await send({
    ...single,
    rules:
      run.rules +
      "\nAvailable team members " +
      JSON.stringify(roster) +
      '\nWhen delegation is useful, reply only with JSON {"delegate":[{"member":"exact member","task":"task with all needed excerpts"}]}. Use at most four different members once. Otherwise answer directly.',
    text: (delta) => {
      initial += delta;
    }
  });
  if (!/^\s*\{\s*"delegate"/u.test(initial)) return run.text(initial);
  const tasks = delegation.parse(JSON.parse(initial)).delegate;
  if (
    new Set(tasks.map((task) => task.member)).size !== tasks.length ||
    tasks.some((task) => !run.members.some((m) => m.nativeName === task.member))
  )
    throw new Error("Unexpected team member.");
  const replies = [];
  for (const { member, task } of tasks) {
    run.signal.throwIfAborted();
    const role = run.members.find((m) => m.nativeName === member)!;
    const id = createId("member");
    events.bindSubagentConversation(id, id, {
      typeName: member,
      role: role.description,
      prompt: task
    });
    let result = "";
    await send({
      ...single,
      rules: role.prompt,
      prompt: task,
      tools: role.tools === "full" ? run.tools : [],
      call:
        role.tools === "full"
          ? (name, args) => run.call(name, args, { agentId: id })
          : async () => message("Tools are unavailable."),
      text: (delta) => {
        result += delta;
        events.subagentMessage(id, delta);
      }
    });
    events.subagentCompleted(id, {
      status: "completed",
      summary: result.slice(0, 20_000)
    });
    replies.push({ member, result: result.slice(0, 20_000) });
  }
  await send({
    ...single,
    prompt:
      run.prompt +
      "\nTeam results. Finish the task without further delegation.\n" +
      JSON.stringify(replies)
  });
}

function writingTools(
  input: AgentRunInput,
  runtime: AgentRuntimeRef,
  broker: Broker,
  events: Events,
  emit: (event: AgentRuntimeEvent) => void,
  signal: AbortSignal
) {
  const ids = { runId: input.runId, sessionId: input.sessionId };
  const request: AgentUserInputRequester = (
    question,
    requestSignal = signal
  ) => {
    const requestId = createId("review");
    const response = broker.waitForUserInput(
      { ...ids, requestId, questions: question.questions },
      AbortSignal.any([requestSignal, AbortSignal.timeout(45_000)])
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
          event.payload.resultSummary
        );
      else emit(event);
    }
  );
  let queue = Promise.resolve();
  // Preserve the original result if the model retries a submitted change
  // after a delayed review, even across two SDK turns of a single team run.
  type ToolResult = Awaited<ReturnType<LocalSdkRun["call"]>>;
  const mutations = new Map<string, ToolResult>();
  const call: LocalSdkRun["call"] = (name, args, caller) => {
    // Check provenance before returning a cached result or invoking the tool.
    if (caller !== "main" && isWritingContextEdit(name, args))
      return Promise.resolve(
        message("Only the main agent can edit AGENTS.md.")
      );
    if (signal.aborted || !host.tools.some((tool) => tool.name === name))
      return Promise.resolve(message("Inactive tool."));
    const key = permitKey(name === "write" ? "edit" : name, args);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(89_000)]);
    const task = queue.then(async () => {
      // A blocked edit can be followed by a read and the same edit in one
      // batch. Only earlier calls that actually submitted a proposal count.
      const duplicate = mutations.get(key);
      if (duplicate) return duplicate;
      if (deadline.aborted) return message("Inactive tool.");
      const toolCallId = createId("local_tool");
      events.update({ sessionUpdate: "tool_call", toolCallId, name, args });
      let waiting = false;
      let submitted = false;
      let response: ToolResult;
      try {
        const result = await host.execute(
          name,
          toolCallId,
          normalizedArguments(args),
          deadline,
          () => {
            waiting = true;
          },
          () => {
            submitted = true;
          }
        );
        events.update({
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed"
        });
        response = {
          content: result.content
            .filter((block) => block.type === "text")
            .map((block) => ({ type: "text" as const, text: block.text }))
        };
      } catch {
        events.update({
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: waiting ? "completed" : "failed"
        });
        response = waiting
          ? message(
              "Approval pending. Do not resubmit. The outcome will be reported later.",
              false
            )
          : message("DeepWrite could not complete this tool call.");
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
    launch.cwd,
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
  let stage: "context" | "run" | "copy" = "context";
  let usage: { inputTokens: number; outputTokens: number } | undefined;
  let drain: (() => Promise<void>) | undefined;
  let failed = false;
  events.start();
  try {
    signal.throwIfAborted();
    if (input.attachments?.some((attachment) => attachment.kind === "image"))
      throw new Error("Unsupported attachment.");
    const { references, target, requestedName } = await readLocalAgentContext(
      launch,
      input
    );
    const host = writingTools(input, runtime, broker, events, emit, signal);
    drain = host.drain;
    const prompt = [
      sameAccountHistory(input, launch),
      renderProposalSettlements(input.proposalSettlements, input.promptLocale),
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
    let draft = "";
    const run: LocalSdkRun = {
      ...context(launch, signal),
      model: selection.model,
      thoughtLevel: selection.thoughtLevel,
      identity: launch.identity,
      bridgeEntry: launch.bridgeEntry,
      bridgeCommand: launch.bridgeCommand,
      rules: [
        launch.rules,
        references,
        target
          ? 'Edit only the supplied copy "' +
            requestedName +
            '". Return only JSON {"replacement":"full revised body without frontmatter"}. No other actions.'
          : ""
      ]
        .filter(Boolean)
        .join("\n\n"),
      prompt,
      members: target
        ? []
        : launch.members.map((member) => ({
            ...member,
            prompt:
              member.tools === "none"
                ? member.prompt
                : member.prompt + "\n" + references
          })),
      tools: target ? [] : host.tools,
      call: target ? async () => message("Copy editing only.") : host.call,
      text: target
        ? (delta) => {
            draft += delta;
          }
        : text,
      memberStarted: (id, nativeName, task) =>
        events.bindSubagentConversation(id, id, {
          typeName: nativeName,
          prompt: task
        }),
      memberCompleted: (id, summary, status) =>
        events.subagentCompleted(id, { status, summary }),
      usage: (inputTokens, outputTokens) => {
        usage = {
          inputTokens: inputTokens + (usage?.inputTokens ?? 0),
          outputTokens: outputTokens + (usage?.outputTokens ?? 0)
        };
      }
    };
    stage = "run";
    signal.throwIfAborted();
    if (launch.provider === "codex" && run.members.length)
      await runLocalTeam(run, events);
    else await adapters[launch.provider].run(run);
    signal.throwIfAborted();
    if (target) {
      stage = "copy";
      const { replacement } = copyResult.parse(JSON.parse(draft));
      const result = await bridge?.requestInternalCommand(
        "core",
        createEnvelope(
          "core.local_edit_copy",
          { ...target, content: replacement },
          {
            id: createId("copy"),
            context: { ...ids, resourceId: launch.workId }
          }
        ),
        { timeoutMs: 15_000 }
      );
      if (result?.status !== "accepted") throw new Error("Copy not updated.");
      text(
        english
          ? "The mapped copy is ready for review. The source library is unchanged."
          : "已更新映射副本，请在回写卡中核对差异。来源库保持原样。"
      );
    }
  } catch {
    failed = true;
  } finally {
    lifecycle.abort();
    await drain?.();
  }
  if (input.signal?.aborted) events.finish({ stopReason: "cancelled", usage });
  else if (!failed) {
    historyScopes.set(input.runId, historyScope(input, launch));
    if (historyScopes.size > 1024)
      historyScopes.delete(historyScopes.keys().next().value!);
    events.finish({ stopReason: "end_turn", usage });
  } else
    events.failed(
      stage === "context"
        ? english
          ? "Check work bindings, unique titles and text attachment sizes."
          : "请检查作品绑定和引用条目名称，缩短过长的内容并移除图片附件。"
        : stage === "copy"
          ? english
            ? "Could not verify the revised copy. Review its current version."
            : "无法核对副本改稿，请检查当前版本。"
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

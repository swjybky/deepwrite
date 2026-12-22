import { randomBytes } from "node:crypto";
import { unlink } from "node:fs/promises";
import type {
  CollabToolCallItem,
  ThreadEvent,
  ThreadItem
} from "@openai/codex-sdk";
import { openAntigravityMcp } from "./antigravity-mcp";
import type {
  LocalSdkContext,
  LocalSdkRun,
  LocalAgentProbe
} from "./local-agent-sdk";
import {
  codexBridgeConfig,
  codexFlags,
  formatCodexMemberMapping,
  removeCodexAgentRoles,
  UNIDENTIFIED_CODEX_MEMBER,
  writeCodexAgentRoles,
  writeCodexCatalog
} from "./local-codex-config";
import {
  probeCodex,
  reasoningEffort,
  verifyCodexRun
} from "./local-codex-probe";
import { CodexProbeError } from "./local-codex-server";
import { resolveCodexChildRole } from "./local-codex-threads";

export async function inspectCodex(
  ctx: LocalSdkContext
): Promise<LocalAgentProbe> {
  try {
    return (await probeCodex(ctx)).snapshot;
  } catch (error) {
    ctx.signal.throwIfAborted();
    return {
      state: error instanceof CodexProbeError ? error.state : "incompatible",
      models: []
    };
  }
}

interface TrackedCodexChild {
  nativeName: string;
  runId: string;
  round: number;
  status: "running" | "completed" | "error" | "aborted";
  taskPrompt: string;
  appliedPromptCallIds: Set<string>;
  lastMessage: string | undefined;
  previousRoundMessage: string | undefined;
  awaitingFollowupStart: boolean;
}

const FOLLOWUP_DISPATCH_TOOLS = new Set<CollabToolCallItem["tool"]>([
  "followup_task",
  "send_message",
  "send_input"
]);

function appendFollowupTaskPrompt(current: string, incoming: string): string {
  if (!current) return incoming;
  if (current === incoming) return current;
  const entry = /^(?:补充指令|追加指令|follow-?up)/iu.test(incoming)
    ? incoming
    : `补充指令：${incoming}`;
  return `${current}\n\n${entry}`;
}

async function consumeCodexEvents(
  run: LocalSdkRun,
  codexHome: string,
  server: string,
  events: AsyncIterable<ThreadEvent>
) {
  let completed = false;
  let rootThreadId: string | undefined;
  const pending = new Set<string>();
  const messages = new Set<string>();
  const promptsByCallId = new Map<string, string>();
  const subagents = new Map<string, TrackedCodexChild>();

  const status = (
    value: string | undefined
  ): "completed" | "error" | "aborted" | undefined => {
    if (value === "completed") return "completed";
    if (value === "errored" || value === "not_found") return "error";
    if (value === "interrupted" || value === "shutdown") return "aborted";
    return undefined;
  };

  const messageFor = (item: CollabToolCallItem, childId: string) => {
    const message = item.agents_states[childId]?.message?.trim();
    return message || undefined;
  };

  const expectedParentsFor = (senderThreadId: string | undefined) => {
    const parents = new Set<string>();
    if (rootThreadId) {
      parents.add(rootThreadId);
      for (const childId of subagents.keys()) parents.add(childId);
    } else if (senderThreadId) {
      parents.add(senderThreadId);
    }
    return parents;
  };

  const syncSubagents = async (item: CollabToolCallItem) => {
    if (item.tool === "list_agents") return;
    const rawPrompt = item.prompt?.trim() || "";
    if (rawPrompt) promptsByCallId.set(item.id, rawPrompt);
    const prompt = rawPrompt || promptsByCallId.get(item.id) || "";
    const isFollowup = FOLLOWUP_DISPATCH_TOOLS.has(item.tool);
    const failedCall =
      item.status === "failed" || item.status === "interrupted";
    for (const childId of item.receiver_thread_ids) {
      if (!childId) continue;
      const rawStateStatus = item.agents_states[childId]?.status;
      const childStatus = status(rawStateStatus);
      const message = messageFor(item, childId);
      let tracked = subagents.get(childId);
      let startedNow = false;
      if (!tracked) {
        const resolvedRole = await resolveCodexChildRole({
          ctx: run,
          codexHome,
          childId,
          expectedParentIds: expectedParentsFor(item.sender_thread_id),
          expectedCwd: run.cwd,
          members: run.members,
          prompt: prompt || null
        });
        const nativeName = resolvedRole ?? UNIDENTIFIED_CODEX_MEMBER;
        tracked = {
          nativeName,
          runId: childId,
          round: 1,
          status: "running",
          taskPrompt: prompt,
          appliedPromptCallIds: new Set(prompt ? [item.id] : []),
          lastMessage: undefined,
          previousRoundMessage: undefined,
          awaitingFollowupStart: false
        };
        subagents.set(childId, tracked);
        startedNow = true;
        run.memberStarted?.(tracked.runId, nativeName, prompt);
      } else if (
        tracked.status !== "running" &&
        (isFollowup ||
          (item.tool === "wait" &&
            (rawStateStatus === "running" ||
              rawStateStatus === "pending_init" ||
              (Boolean(message) && message !== tracked.lastMessage))))
      ) {
        if (tracked.nativeName === UNIDENTIFIED_CODEX_MEMBER) {
          const resolvedRole = await resolveCodexChildRole({
            ctx: run,
            codexHome,
            childId,
            expectedParentIds: expectedParentsFor(item.sender_thread_id),
            expectedCwd: run.cwd,
            members: run.members,
            prompt: prompt || null
          });
          if (resolvedRole) tracked.nativeName = resolvedRole;
        }
        tracked.round += 1;
        tracked.runId = `${childId}#${tracked.round}`;
        tracked.taskPrompt = prompt;
        tracked.appliedPromptCallIds = new Set(prompt ? [item.id] : []);
        tracked.previousRoundMessage = tracked.lastMessage;
        tracked.lastMessage = undefined;
        tracked.status = "running";
        tracked.awaitingFollowupStart = isFollowup;
        startedNow = true;
        run.memberStarted?.(tracked.runId, tracked.nativeName, prompt);
      }

      if (tracked.status !== "running") continue;

      let taskUpdated = false;
      if (!startedNow && prompt && !tracked.appliedPromptCallIds.has(item.id)) {
        if (!tracked.taskPrompt) {
          tracked.taskPrompt = prompt;
          tracked.appliedPromptCallIds.add(item.id);
          taskUpdated = true;
        } else if (isFollowup) {
          const updatedPrompt = appendFollowupTaskPrompt(
            tracked.taskPrompt,
            prompt
          );
          tracked.appliedPromptCallIds.add(item.id);
          if (updatedPrompt !== tracked.taskPrompt) {
            tracked.taskPrompt = updatedPrompt;
            taskUpdated = true;
          }
        }
      }

      let roleResolved = false;
      if (
        !startedNow &&
        tracked.nativeName === UNIDENTIFIED_CODEX_MEMBER &&
        (taskUpdated || item.status === "completed" || item.tool === "wait")
      ) {
        const resolvedRole = await resolveCodexChildRole({
          ctx: run,
          codexHome,
          childId,
          expectedParentIds: expectedParentsFor(item.sender_thread_id),
          expectedCwd: run.cwd,
          members: run.members,
          prompt: tracked.taskPrompt || prompt || null
        });
        if (resolvedRole) {
          tracked.nativeName = resolvedRole;
          roleResolved = true;
        }
      }

      if (taskUpdated || roleResolved) {
        run.memberTaskUpdated?.(
          tracked.runId,
          tracked.taskPrompt,
          roleResolved ? tracked.nativeName : undefined
        );
      }

      if (rawStateStatus === "running" || rawStateStatus === "pending_init") {
        tracked.awaitingFollowupStart = false;
      }

      // During a follow-up dispatch call, Codex may briefly snapshot the child's
      // completed status and reply from the previous round before the new turn starts.
      const staleFollowupSnapshot =
        isFollowup &&
        tracked.awaitingFollowupStart &&
        childStatus === "completed" &&
        (item.status === "in_progress" ||
          !message ||
          message === tracked.previousRoundMessage);
      if (staleFollowupSnapshot) continue;

      if (message && message !== tracked.lastMessage) {
        tracked.lastMessage = message;
        run.memberMessage?.(tracked.runId, message);
      }
      if (childStatus || failedCall) {
        const finalStatus =
          childStatus ?? (item.status === "interrupted" ? "aborted" : "error");
        tracked.status = finalStatus;
        tracked.awaitingFollowupStart = false;
        run.memberCompleted?.(
          tracked.runId,
          message || (failedCall ? "Codex 子智能体调用失败。" : ""),
          finalStatus
        );
      }
    }
  };

  const syncSubagentActivity = (
    item: Extract<ThreadItem, { type: "sub_agent_activity" }>
  ) => {
    const threadId =
      "agent_thread_id" in item && typeof item.agent_thread_id === "string"
        ? item.agent_thread_id
        : item.id;
    const tracked = subagents.get(threadId);
    if (!tracked || tracked.status !== "running") return;
    if (item.kind === "interacted") {
      tracked.awaitingFollowupStart = false;
      return;
    }
    if (item.kind === "completed" || item.kind === "interrupted") {
      const finalStatus = item.kind === "completed" ? "completed" : "aborted";
      tracked.status = finalStatus;
      tracked.awaitingFollowupStart = false;
      run.memberCompleted?.(
        tracked.runId,
        tracked.lastMessage ?? "",
        finalStatus
      );
    }
  };

  try {
    for await (const event of events) {
      run.signal.throwIfAborted();
      switch (event.type) {
        case "thread.started":
          rootThreadId = event.thread_id;
          break;
        case "turn.started":
          break;
        case "turn.completed":
          run.usage(event.usage.input_tokens, event.usage.output_tokens);
          completed = true;
          break;
        case "item.started":
        case "item.updated":
        case "item.completed": {
          const { item } = event;
          switch (item.type) {
            case "agent_message":
              // The SDK emits replaceable snapshots. Only a completed item is
              // safe to append to the host's delta stream.
              if (event.type === "item.completed" && !messages.has(item.id)) {
                messages.add(item.id);
                if (item.phase !== "commentary") run.text(item.text);
              }
              break;
            case "mcp_tool_call":
              if (
                item.server !== server ||
                !run.tools.some((tool) => tool.name === item.tool) ||
                item.error ||
                item.status === "failed"
              )
                throw new Error("Codex tool failed.");
              if (
                event.type === "item.completed" &&
                item.status === "completed"
              )
                pending.delete(item.id);
              else pending.add(item.id);
              break;
            case "collab_tool_call":
              await syncSubagents(item);
              break;
            case "sub_agent_activity":
              syncSubagentActivity(item);
              break;
            case "todo_list":
            case "reasoning":
            case "error": // Non-fatal CLI notices. Stream errors and turn.failed are fatal.
              break;
            default:
              // Keep forward-compatible item variants from aborting the root
              // turn. Known native subagent items are handled above.
              break;
          }
          break;
        }
        default:
          throw new Error("Codex stream failed.");
      }
    }
  } finally {
    const turnFailed = !completed || pending.size > 0;
    for (const tracked of subagents.values()) {
      if (tracked.status !== "running") continue;
      const finalStatus = run.signal.aborted
        ? "aborted"
        : turnFailed
          ? "error"
          : "aborted";
      const summary = run.signal.aborted
        ? (tracked.lastMessage ?? "")
        : turnFailed
          ? tracked.lastMessage || "Codex 本轮运行异常中断，子成员未完成。"
          : tracked.lastMessage || "Codex 主智能体在子成员完成前结束了本轮。";
      tracked.status = finalStatus;
      run.memberCompleted?.(tracked.runId, summary, finalStatus);
    }
  }
  if (!completed || pending.size) throw new Error("Incomplete Codex turn.");
}

export async function runCodex(run: LocalSdkRun): Promise<void> {
  const controller = new AbortController();
  let bridge: Awaited<ReturnType<typeof openAntigravityMcp>> | undefined;
  let catalog: string | undefined;
  let rolesDirectory: string | undefined;
  let accepting = false;
  const stop = () => {
    accepting = false;
    controller.abort();
  };
  run.signal.addEventListener("abort", stop, { once: true });
  try {
    run.signal.throwIfAborted();
    const { snapshot: probe, config: base } = await probeCodex(run);
    const model = probe.models.find((item) => item.id === run.model);
    if (
      probe.state !== "ready" ||
      probe.identity !== run.identity ||
      !model ||
      (run.thoughtLevel &&
        !model.thoughtLevels.some((item) => item.id === run.thoughtLevel))
    )
      throw new Error("Codex account, model or configuration changed.");
    if (!run.env.CODEX_HOME)
      throw new Error("Codex isolated home is unavailable.");
    const serverName = `deepwrite_${randomBytes(8).toString("hex")}`;
    const roles = await writeCodexAgentRoles(
      run.tmp,
      run.members,
      run.tools.length
        ? { serverName, toolNames: run.tools.map((tool) => tool.name) }
        : undefined
    );
    rolesDirectory = roles.directory;
    catalog = await writeCodexCatalog(run.tmp, model);
    if (run.tools.length) {
      bridge = await openAntigravityMcp({
        tmp: run.tmp,
        tools: run.tools,
        signal: controller.signal,
        call: async (name, args) => {
          if (!accepting || run.signal.aborted)
            throw new Error("Inactive DeepWrite tool.");
          return run.call(name, args, "main");
        }
      });
    }
    const effort = reasoningEffort(run.thoughtLevel);
    const config = {
      ...base,
      model_catalog_json: catalog,
      ...roles.overrides,
      ...(bridge ? codexBridgeConfig(run, serverName, bridge) : {}),
      model: run.model,
      ...(effort ? { model_reasoning_effort: effort } : {})
    };
    const { Codex } = await import("@openai/codex-sdk");
    await verifyCodexRun(run, config, run.identity);
    run.signal.throwIfAborted();
    const sdk = new Codex({
      codexPathOverride: run.executable,
      env: run.env,
      configOverrides: codexFlags(config)
    });
    const thread = sdk.startThread({
      model: run.model,
      ...(effort ? { modelReasoningEffort: effort } : {}),
      workingDirectory: run.cwd,
      skipGitRepoCheck: true,
      sandboxMode: "read-only",
      approvalPolicy: "never",
      webSearchMode: "disabled"
    });
    accepting = true;
    const roleMapping = formatCodexMemberMapping(run.members);
    const { events } = await thread.runStreamed(
      [run.rules, roleMapping, run.prompt].filter(Boolean).join("\n\n"),
      { signal: controller.signal }
    );
    await consumeCodexEvents(run, run.env.CODEX_HOME, serverName, events);
  } catch {
    run.signal.throwIfAborted();
    // SDK exceptions can include command output, configuration or model input.
    throw new Error("Could not verify or complete the local Codex turn.");
  } finally {
    run.signal.removeEventListener("abort", stop);
    // runStreamed owns its child and removes its error listener on iterator
    // return. Aborting that disposed child would emit an unhandled AbortError.
    accepting = false;
    await bridge?.close();
    await removeCodexAgentRoles(rolesDirectory);
    if (catalog) await unlink(catalog).catch(() => undefined);
  }
}

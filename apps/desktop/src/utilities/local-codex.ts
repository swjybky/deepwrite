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
  removeCodexAgentRoles,
  writeCodexAgentRoles,
  writeCodexCatalog
} from "./local-codex-config";
import {
  probeCodex,
  reasoningEffort,
  verifyCodexRun
} from "./local-codex-probe";
import { CodexProbeError } from "./local-codex-server";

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

async function consumeCodexEvents(
  run: LocalSdkRun,
  server: string,
  events: AsyncIterable<ThreadEvent>
) {
  let completed = false;
  const pending = new Set<string>();
  const messages = new Set<string>();
  const subagents = new Map<
    string,
    { nativeName: string; lastMessage?: string; completed: boolean }
  >();
  let fallbackRole = 0;

  const roleForTask = (task: string | null) => {
    const normalized = task?.toLowerCase() ?? "";
    const direct = run.members.find(
      (member) =>
        normalized.includes(member.nativeName.toLowerCase()) ||
        (Boolean(member.description.trim()) &&
          normalized.includes(member.description.toLowerCase()))
    );
    if (direct) return direct;
    const role = run.members[fallbackRole % Math.max(run.members.length, 1)];
    fallbackRole += 1;
    return role;
  };

  const status = (
    value: string | undefined
  ): "completed" | "error" | "aborted" | undefined => {
    if (value === "completed") return "completed";
    if (value === "errored" || value === "not_found") return "error";
    if (value === "interrupted" || value === "shutdown") return "aborted";
    return undefined;
  };

  const messageFor = (item: CollabToolCallItem, childId: string) => {
    const state = item.agents_states[childId];
    return (
      state?.message?.trim() ||
      (item.tool === "send_message" || item.tool === "followup_task"
        ? item.prompt?.trim()
        : undefined)
    );
  };

  const syncSubagents = (item: CollabToolCallItem) => {
    const childIds = item.receiver_thread_ids;
    for (const childId of childIds) {
      if (!childId) continue;
      let tracked = subagents.get(childId);
      if (!tracked) {
        const role = roleForTask(item.prompt);
        const nativeName = role?.nativeName ?? childId;
        tracked = { nativeName, completed: false };
        subagents.set(childId, tracked);
        run.memberStarted?.(
          childId,
          nativeName,
          item.prompt?.trim() || nativeName
        );
      }
      const message = messageFor(item, childId);
      if (message && message !== tracked.lastMessage) {
        tracked.lastMessage = message;
        run.memberMessage?.(childId, message);
      }
      const childStatus = status(item.agents_states[childId]?.status);
      const failedCall =
        item.status === "failed" || item.status === "interrupted";
      if (!tracked.completed && (childStatus || failedCall)) {
        tracked.completed = true;
        run.memberCompleted?.(
          childId,
          message || (failedCall ? "Codex 子智能体调用失败。" : ""),
          childStatus ?? (item.status === "interrupted" ? "aborted" : "error")
        );
      }
    }
  };

  const syncSubagentActivity = (
    item: Extract<ThreadItem, { type: "sub_agent_activity" }>
  ) => {
    const tracked = subagents.get(item.id);
    if (!tracked || tracked.completed) return;
    if (item.kind === "completed" || item.kind === "interrupted") {
      tracked.completed = true;
      run.memberCompleted?.(
        item.id,
        tracked.lastMessage ?? "",
        item.kind === "completed" ? "completed" : "aborted"
      );
    }
  };

  for await (const event of events) {
    run.signal.throwIfAborted();
    switch (event.type) {
      case "thread.started":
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
            if (event.type === "item.completed" && item.status === "completed")
              pending.delete(item.id);
            else pending.add(item.id);
            break;
          case "collab_tool_call":
            syncSubagents(item);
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
  if (!completed || pending.size) throw new Error("Incomplete Codex turn.");
}

export async function runCodex(run: LocalSdkRun): Promise<void> {
  const controller = new AbortController();
  let bridge: Awaited<ReturnType<typeof openAntigravityMcp>> | undefined;
  let catalog: string | undefined;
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
    await writeCodexAgentRoles(run.env.CODEX_HOME, run.members);
    catalog = await writeCodexCatalog(run.tmp, model);
    const serverName = `deepwrite_${randomBytes(8).toString("hex")}`;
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
    const { events } = await thread.runStreamed(
      [run.rules, run.prompt].filter(Boolean).join("\n\n"),
      { signal: controller.signal }
    );
    await consumeCodexEvents(run, serverName, events);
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
    if (run.env.CODEX_HOME) await removeCodexAgentRoles(run.env.CODEX_HOME);
    if (catalog) await unlink(catalog).catch(() => undefined);
  }
}

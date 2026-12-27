import {
  BUILTIN_TOOL_NAMES,
  createSdkMcpServer,
  tool,
  type HookCallback,
  type Options,
  type Query,
  type SDKMessage
} from "@anthropic-ai/claude-agent-sdk";
import { isDeepStrictEqual } from "node:util";
import { isMainAgentOnlyToolName } from "@deepwrite/contracts";
import { z } from "zod";
import { record } from "./antigravity-permission";
import type { LocalSdkRun } from "./local-agent-sdk";

const serverName = "deepwrite";
const delegate = z.strictObject({
  subagent_type: z.string(),
  description: z.string(),
  prompt: z.string(),
  run_in_background: z.boolean().optional(),
  model: z.string().optional(),
  effort: z.union([z.string(), z.number()]).optional(),
  name: z.string().optional(),
  team_name: z.string().optional(),
  mode: z.string().optional()
});
const qualified = (name: string) => "mcp__" + serverName + "__" + name;
const same = (a: string[], b: string[]) =>
  isDeepStrictEqual(a.toSorted(), b.toSorted());
const denied = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny"
  }
} as const;
const failure = {
  isError: true,
  content: [{ type: "text" as const, text: "DeepWrite tool unavailable." }]
};

// A fresh instance per query. Only the MCP callback can execute a writing tool.
// The SDK's pre-tool hook supplies provenance absent from bare MCP arguments.
export function claudeTools(run?: LocalSdkRun) {
  const tools = run?.tools ?? [];
  const members = new Map(
    run?.members.map((member) => [member.nativeName, member])
  );
  const names = [...members.keys()];
  const mcpNames = tools.map((t) => qualified(t.name));
  const native: string[] = [
    ...(names.length ? ["Agent"] : []),
    ...(run?.skills.length ? ["Skill"] : [])
  ];
  if (
    members.size !== (run?.members.length ?? 0) ||
    names.some(
      (name) => name === "fork" || !/^[a-z0-9][a-z0-9_-]*$/u.test(name)
    )
  )
    throw new Error("Invalid Claude Code team.");
  const calls = new Map<
    string,
    { name: string; args: unknown; agentId: string | undefined }
  >();
  const seen = new Set<string>();
  const delegations = new Map<string, string>();
  const tasks = new Map<string, { name: string; callId: string }>();
  let sessionId: string | undefined;
  let delegated = false;
  const active = () => !!sessionId && !!run && !run.signal.aborted;
  const guard: HookCallback = async (input) => {
    if (
      !active() ||
      input.hook_event_name !== "PreToolUse" ||
      input.session_id !== sessionId ||
      !input.tool_use_id ||
      seen.has(input.tool_use_id)
    )
      return denied;
    seen.add(input.tool_use_id);
    const root = !input.agent_id && !input.agent_type;
    if (
      (input.tool_name === "Agent" || input.tool_name === "Task") &&
      root &&
      !input.mcp_server
    ) {
      const args = delegate.safeParse(input.tool_input);
      if (!args.success || !members.has(args.data.subagent_type)) return denied;
      const { subagent_type, description, prompt } = args.data;
      delegations.set(input.tool_use_id, subagent_type);
      // Members run in the background. Claude Code hands each result to the
      // main agent when it is ready, which starts another turn if necessary.
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "allow",
          updatedInput: {
            subagent_type,
            description,
            prompt,
            run_in_background: true
          }
        }
      };
    }
    if (input.tool_name === "Skill" && root && !input.mcp_server)
      return run?.skills.includes(String(record(input.tool_input).skill))
        ? {}
        : denied;
    if (
      !root &&
      (!input.agent_id ||
        !input.agent_type ||
        tasks.get(input.agent_id)?.name !== input.agent_type ||
        isMainAgentOnlyToolName(input.tool_name.slice(qualified("").length)))
    )
      return denied;
    if (
      input.mcp_server?.name !== serverName ||
      input.mcp_server.source !== "sdk" ||
      !mcpNames.includes(input.tool_name)
    )
      return denied;
    calls.set(input.tool_use_id, {
      name: input.tool_name,
      args: input.tool_input,
      agentId: input.agent_id
    });
    return {};
  };
  const options: Options = {
    // Members come from the book's `.claude/agents` folder.
    tools: native,
    allowedTools: [
      ...mcpNames,
      ...(run?.skills.length ? ["Skill"] : []),
      ...names.map((name) => "Agent(" + name + ")")
    ],
    disallowedTools: [
      ...BUILTIN_TOOL_NAMES.filter((name) => !native.includes(name)),
      "Agent(fork)"
    ],
    hooks: { PreToolUse: [{ hooks: [guard], onFailure: "block" }] }
  };
  if (tools.length && run) {
    const server = createSdkMcpServer({
      name: serverName,
      alwaysLoad: true,
      timeout: 90_000,
      tools: tools.map((spec) => {
        const schema = z.fromJSONSchema(spec.inputSchema);
        if (!(schema instanceof z.ZodObject))
          throw new Error("Invalid DeepWrite schema.");
        return tool(
          spec.name,
          spec.description,
          schema.shape,
          async (args, extra) => {
            const id = record(record(extra)._meta)["claudecode/toolUseId"];
            if (!active() || typeof id !== "string") return failure;
            const allowed = calls.get(id);
            calls.delete(id);
            if (
              allowed?.name !== qualified(spec.name) ||
              (allowed.agentId && !tasks.has(allowed.agentId)) ||
              !isDeepStrictEqual(args, allowed.args)
            )
              return failure;
            return run
              .call(
                spec.name,
                args,
                allowed.agentId ? { agentId: allowed.agentId } : "main"
              )
              .catch(() => failure);
          }
        );
      })
    });
    options.mcpServers = { [serverName]: server };
  }
  const matches = (
    servers: { name: string; status: string; source?: string }[]
  ) =>
    servers.length === (tools.length ? 1 : 0) &&
    servers.every(
      (server) =>
        server.name === serverName &&
        server.status === "connected" &&
        server.source === "sdk"
    );
  return {
    options,
    async verify(session: Query) {
      const [roster, servers] = await Promise.all([
        session.supportedAgents(),
        session.mcpServerStatus()
      ]);
      return (
        same(
          roster.map((a) => a.name),
          names
        ) &&
        matches(servers) &&
        servers.every(
          (server) =>
            server.serverInfo?.name === serverName &&
            same(server.tools?.map((t) => qualified(t.name)) ?? [], mcpNames)
        )
      );
    },
    observe(event: SDKMessage) {
      if (event.type === "system" && event.subtype === "init") {
        // The CLI still uses the legacy "Task" name in system/init.
        const actual = event.tools.map((name) =>
          name === "Task" ? "Agent" : name
        );
        const expected = [...mcpNames, ...native];
        if (
          // Each later turn of the run reports the same session again.
          (sessionId && sessionId !== event.session_id) ||
          !same(actual, expected) ||
          !same(event.agents ?? [], names) ||
          !matches(event.mcp_servers) ||
          event.permissionMode !== "dontAsk" ||
          event.plugins.some((plugin) => plugin.path !== "builtin")
        )
          throw new Error("Unverified Claude Code tool configuration.");
        sessionId = event.session_id;
      }
      if (event.type === "system" && event.subtype === "task_started") {
        if (
          (event.ambient || event.skip_transcript) &&
          (!event.tool_use_id || !delegations.has(event.tool_use_id))
        )
          return;
        if (
          !event.tool_use_id ||
          !event.subagent_type ||
          !event.task_id ||
          tasks.has(event.task_id) ||
          delegations.get(event.tool_use_id) !== event.subagent_type
        )
          throw new Error("Unverified Claude Code team.");
        delegations.delete(event.tool_use_id);
        delegated = true;
        tasks.set(event.task_id, {
          name: event.subagent_type,
          callId: event.tool_use_id
        });
        run?.memberStarted?.(
          event.task_id,
          event.subagent_type,
          (event.prompt ?? event.description).slice(0, 20000)
        );
      }
      if (event.type === "system" && event.subtype === "task_notification") {
        if (
          (event.ambient || event.skip_transcript) &&
          !tasks.has(event.task_id)
        )
          return;
        if (
          !event.tool_use_id ||
          tasks.get(event.task_id)?.callId !== event.tool_use_id
        )
          throw new Error("Unverified Claude Code team.");
        tasks.delete(event.task_id);
        const status =
          event.status === "failed"
            ? "error"
            : event.status === "stopped"
              ? "aborted"
              : "completed";
        run?.memberCompleted?.(
          event.task_id,
          status === "completed" ? event.summary.slice(0, 20000) : "",
          status
        );
      }
      if (event.type === "assistant" && event.parent_tool_use_id) {
        // Tool calls are reported by the MCP callback, which has their results.
        const member = [...tasks].find(
          ([, { callId }]) => callId === event.parent_tool_use_id
        )?.[0];
        for (const block of member ? event.message.content : []) {
          if (block.type === "text" && block.text.trim())
            run?.memberMessage?.(member!, block.text);
          if (block.type === "thinking" && block.thinking.trim())
            run?.memberThinking?.(member!, block.thinking);
        }
      }
      if (
        event.type === "user" &&
        !event.parent_tool_use_id &&
        Array.isArray(event.message.content)
      ) {
        for (const block of event.message.content) {
          const item = record(block);
          if (
            item.type === "tool_result" &&
            item.is_error === true &&
            typeof item.tool_use_id === "string"
          )
            delegations.delete(item.tool_use_id);
        }
      }
      if (event.type === "result" && (!active() || delegations.size))
        throw new Error("Incomplete Claude Code run.");
    },
    /** Whether this run delegated work, whose results may start more turns. */
    delegated: () => delegated,
    running: () => tasks.size > 0,
    close() {
      sessionId = undefined;
      calls.clear();
      for (const id of tasks.keys()) run?.memberCompleted?.(id, "", "aborted");
      tasks.clear();
    }
  };
}

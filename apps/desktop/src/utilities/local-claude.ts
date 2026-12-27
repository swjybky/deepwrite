import {
  query,
  resolveSettings,
  type EffortLevel,
  type ModelInfo,
  type Query,
  type SDKUserMessage
} from "@anthropic-ai/claude-agent-sdk";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, sep } from "node:path";
import { PassThrough } from "node:stream";
import type {
  LocalSdkContext,
  LocalSdkRun,
  LocalAgentProbe
} from "./local-agent-sdk";
import { claudeAccess } from "./local-claude-auth";
import { claudeTools } from "./local-claude-tools";
import { readClaudeLimits } from "./local-claude-usage";

const efforts: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

function catalog(supported: ModelInfo[]) {
  return supported
    .filter((model) =>
      /^[a-zA-Z0-9][a-zA-Z0-9.:[\]_-]{0,127}$/u.test(model.value)
    )
    .map((model) => ({
      id: model.value,
      name: model.displayName.trim().slice(0, 160) || model.value,
      thoughtLevels: efforts
        .filter((level) => model.supportedEffortLevels?.includes(level))
        .map((id) => ({ id, name: id }))
    }));
}

/**
 * Claude Code also reads the rules of every parent folder as project rules.
 * The author's home folder is usually one of them.
 */
function outsideRules(cwd: string) {
  const patterns: string[] = [];
  for (let folder = dirname(cwd); ; folder = dirname(folder)) {
    const root = folder.replaceAll(sep, "/").replace(/\/$/u, "");
    patterns.push(
      ...["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"].map(
        (name) => `${root}/${name}`
      ),
      `${root}/.claude/CLAUDE.md`,
      `${root}/.claude/rules/**`
    );
    if (dirname(folder) === folder) return patterns;
  }
}

async function readResult(
  session: Query,
  run: LocalSdkRun,
  tools: ReturnType<typeof claudeTools>,
  model: ModelInfo
) {
  let partial = "";
  let emitted = false;
  let finished = false;
  let separate = false;
  const say = (text: string) => {
    if (separate) run.text("\n\n");
    separate = false;
    emitted = true;
    run.text(text);
  };
  for await (const event of session) {
    run.signal.throwIfAborted();
    if (event.type === "system" && event.subtype === "init") {
      finished = false;
      if (
        (event.cwd !== run.cwd &&
          (await realpath(event.cwd)) !== (await realpath(run.cwd))) ||
        (model.resolvedModel && event.model !== model.resolvedModel)
      )
        throw new Error("Claude Code session changed.");
    }
    tools.observe(event);
    if (event.type === "stream_event" && !event.parent_tool_use_id) {
      const piece = event.event;
      if (
        piece.type === "content_block_delta" &&
        piece.delta.type === "text_delta"
      ) {
        partial += piece.delta.text;
        say(piece.delta.text);
      }
    }
    if (event.type === "assistant" && !event.parent_tool_use_id) {
      if (event.error) throw new Error("Claude Code assistant failed.");
      // The CLI sends one complete assistant frame per content block.
      for (const block of event.message.content) {
        if (block.type !== "text") continue;
        if (
          block.text.startsWith(partial) &&
          block.text.length > partial.length
        )
          say(block.text.slice(partial.length));
        partial = "";
      }
    }
    if (event.type === "result") {
      if (event.subtype !== "success" || event.is_error !== false)
        throw new Error("Claude Code request failed.");
      if (!emitted && event.result) say(event.result);
      run.usage(event.usage.input_tokens, event.usage.output_tokens);
      if (!tools.delegated()) return;
      // Members may still be working. Their results start another turn.
      finished = true;
      separate = emitted;
    }
    if (
      finished &&
      !tools.running() &&
      event.type === "system" &&
      event.subtype === "session_state_changed" &&
      event.state === "idle"
    )
      return;
  }
  if (!finished || tools.running())
    throw new Error("Claude Code returned no result.");
}

async function invoke(
  ctx: LocalSdkContext,
  run?: LocalSdkRun
): Promise<LocalAgentProbe> {
  const { signal, cwd, executable } = ctx;
  signal.throwIfAborted();
  const restricted: LocalAgentProbe = { state: "restricted", models: [] };
  const incompatible: LocalAgentProbe = { state: "incompatible", models: [] };
  if (!isAbsolute(executable) || !isAbsolute(cwd)) return incompatible;
  // Even with settingSources: [], managed policies may inject endpoints, hooks
  // or plugins. Do not attempt to override an administrator's configuration.
  const policy = await resolveSettings({ cwd, settingSources: [] });
  if (policy.machinePolicy?.didNotLoad || Object.keys(policy.effective).length)
    return restricted;
  const env = {
    ...ctx.env,
    CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1",
    // Reports when no turn or background member is left.
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
    DISABLE_AUTOUPDATER: "1",
    ENABLE_TOOL_SEARCH: "false"
  };
  const quietEnv = { ...env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const access = await claudeAccess({ ...ctx, env: quietEnv });
  if ("state" in access) return access;
  const { auth, identity, account } = access;
  if (run && run.identity !== identity) return restricted;
  // The blanket traffic switch also suppresses /usage. Only a subscription
  // probe without a prompt may fetch it, respecting the user's own opt-out.
  const checkLimits =
    !run &&
    auth === "claude" &&
    !ctx.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
  const effort = efforts.find((level) => level === run?.thoughtLevel);
  if (run?.thoughtLevel && !effort) return restricted;
  const tools = claudeTools(run);
  const controller = new AbortController();
  const input = new PassThrough({ objectMode: true });
  signal.throwIfAborted();
  const session = query({
    prompt: input,
    options: {
      pathToClaudeCodeExecutable: executable,
      cwd,
      abortController: controller,
      env: checkLimits
        ? {
            ...env,
            DISABLE_TELEMETRY: "1",
            DISABLE_ERROR_REPORTING: "1",
            DISABLE_FEEDBACK_COMMAND: "1",
            CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1"
          }
        : quietEnv,
      ...(run ? { systemPrompt: run.rules } : {}),
      ...(run && run.model !== "default" ? { model: run.model } : {}),
      ...(effort ? { effort } : {}),
      // The book's own `.claude` folder: rules, skills and subagents.
      settingSources: run ? ["project"] : [],
      settings: {
        autoMemoryEnabled: false,
        claudeMdExcludes: outsideRules(cwd)
      },
      settingsDelivery: "initialize",
      plugins: [],
      skills: [...(run?.skills ?? [])],
      verbatimPrompts: true,
      strictMcpConfig: true,
      permissionMode: "dontAsk",
      persistSession: false,
      promptSuggestions: false,
      agentProgressSummaries: false,
      includePartialMessages: true,
      forwardSubagentText: true,
      ...tools.options
    }
  });
  const deadline = setTimeout(() => controller.abort(), 15_000);
  let grace: NodeJS.Timeout | undefined;
  const cancel = () => {
    tools.close();
    grace = setTimeout(() => controller.abort(), 1000);
    void session.interrupt().catch(() => controller.abort());
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const init = await session.initializationResult();
    if (
      !init.hooks_applied ||
      !init.hook_on_failure_supported ||
      !init.settings_applied ||
      init.claude_code_version !== ctx.version
    )
      return incompatible;
    const [info, supported, verified] = await Promise.all([
      session.accountInfo(),
      session.supportedModels(),
      tools.verify(session)
    ]);
    signal.throwIfAborted();
    controller.signal.throwIfAborted();
    if (!verified || !access.accepts(info)) return { ...restricted, auth };
    const models = catalog(supported);
    if (!models.length) return incompatible;
    const result: LocalAgentProbe = {
      state: "ready",
      auth,
      identity,
      account,
      models
    };
    if (!run) {
      if (checkLimits && info.subscriptionType) {
        clearTimeout(deadline);
        result.limits = await readClaudeLimits(session, info.subscriptionType);
        signal.throwIfAborted();
      }
      return result;
    }
    const model = supported.find((item) => item.value === run.model);
    if (
      !model ||
      !models.some((item) => item.id === run.model) ||
      (effort && !model.supportedEffortLevels?.includes(effort))
    )
      return restricted;
    clearTimeout(deadline);
    // A probe never writes to the stream. No work enters a turn until this
    // exact query has reported its account, model, members and MCP inventory.
    input.write({
      type: "user",
      parent_tool_use_id: null,
      client_composed: true,
      message: { role: "user", content: run.prompt }
    } satisfies SDKUserMessage);
    await readResult(session, run, tools, model);
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(grace);
    clearTimeout(deadline);
    tools.close();
    input.end();
    session.close();
  }
}

export async function inspectClaude(
  ctx: LocalSdkContext
): Promise<LocalAgentProbe> {
  try {
    return await invoke(ctx);
  } catch {
    return { state: "offline", models: [] };
  }
}

const knownFailureReasons = new Set([
  "Claude Code session changed.",
  "Claude Code assistant failed.",
  "Claude Code request failed.",
  "Claude Code returned no result.",
  "Claude Code account check failed.",
  "Invalid Claude Code team.",
  "Invalid DeepWrite schema.",
  "Unverified Claude Code tool configuration.",
  "Unverified Claude Code team.",
  "Incomplete Claude Code run."
]);

export async function runClaude(run: LocalSdkRun): Promise<void> {
  let failureReason: string | undefined;
  const result = await invoke(run, run).catch((error: unknown) => {
    failureReason =
      error instanceof Error && knownFailureReasons.has(error.message)
        ? error.message
        : "sdk_exception";
    return undefined;
  });
  run.signal.throwIfAborted();
  if (result?.state !== "ready") {
    console.warn(
      "[local-claude] run failed:",
      failureReason ?? result?.state ?? "unknown"
    );
    throw new Error("Claude Code could not complete this run.");
  }
}

import { record } from "./antigravity-permission";
import { memberDisplayName } from "./local-agent-members";
import type {
  LocalAgentProbe,
  LocalSdkContext,
  LocalSdkRun
} from "./local-agent-sdk";
import { withPiProfile, withPiTools } from "./local-pi-config";
import { piEvents } from "./local-pi-events";
import { PiRequestRejected, withPiRpc, type PiRpc } from "./local-pi-rpc";

const levels = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
]);
function normalizeProxyTargetOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return undefined;
    if (!parsed.hostname || /[{}]/u.test(parsed.hostname)) return undefined;
    return `${parsed.origin}/`;
  } catch {
    return undefined;
  }
}

async function availableModels(rpc: PiRpc) {
  const { models } = await rpc.request("get_available_models");
  if (!Array.isArray(models)) throw new Error("Invalid Pi catalog.");
  const result = new Map<string, LocalAgentProbe["models"][number]>();
  const proxyTargets: Record<string, string> = {};
  for (const entry of models) {
    const { provider, id: modelId, name, reasoning, baseUrl } = record(entry);
    if (
      typeof provider !== "string" ||
      !/^[\w][\w.-]*$/u.test(provider) ||
      typeof modelId !== "string" ||
      !/^[^\s\0-\x1f]+$/u.test(modelId)
    )
      continue;
    const id = provider + "/" + modelId;
    if (id.length > 200 || result.has(id)) continue;
    const model: LocalAgentProbe["models"][number] = {
      id,
      name:
        provider +
        " / " +
        (typeof name === "string" && name.trim()
          ? name.trim().slice(0, 160)
          : modelId),
      thoughtLevels: []
    };
    if (reasoning === true) {
      // The levels are relative to the active model. Pi handles RPC requests
      // concurrently, so wait for each switch before asking about that model.
      try {
        await rpc.request("set_model", { provider, modelId });
      } catch (error) {
        // An unavailable custom model must not hide other working providers.
        if (error instanceof PiRequestRejected) continue;
        throw error;
      }
      const supported = (await rpc.request("get_available_thinking_levels"))
        .levels;
      if (Array.isArray(supported)) {
        model.thoughtLevels = [...new Set(supported)].flatMap(
          (level: unknown) =>
            typeof level === "string" && levels.has(level)
              ? [{ id: level, name: level }]
              : []
        );
        const state = await rpc.request("get_state");
        const selected = record(state.model);
        if (selected.provider !== provider || selected.id !== modelId) continue;
        const current = state.thinkingLevel;
        model.defaultThoughtLevel =
          model.thoughtLevels.find(({ id }) => id === current)?.id ??
          model.thoughtLevels[0]?.id;
      }
    }
    result.set(id, model);
    const target = normalizeProxyTargetOrigin(baseUrl);
    if (target) proxyTargets[id] = target;
  }
  if (models.length && !result.size) throw new Error("No usable Pi model.");
  return { models: [...result.values()], proxyTargets };
}

export async function inspectPi(
  ctx: LocalSdkContext
): Promise<LocalAgentProbe> {
  return withPiProfile(ctx, async (session, profile) => {
    const { models, proxyTargets } = await withPiRpc(
      session,
      ["--no-approve", "--no-mcp", "--no-tools"],
      availableModels
    );
    if (!models.length) return { state: "signed_out", models: [] };
    const codex = models.some(({ id }) => id.startsWith("openai-codex/"));
    return {
      state: "ready",
      identity: profile.identity,
      auth: codex ? "openai-codex" : "pi",
      ...(codex && profile.account ? { account: profile.account } : {}),
      ...(Object.keys(proxyTargets).length ? { proxyTargets } : {}),
      models
    };
  });
}

export async function runPi(run: LocalSdkRun) {
  return withPiProfile(run, async (session) => {
    const events = piEvents(run);
    const roles = run.members.map(
      (member) =>
        "- " +
        JSON.stringify(memberDisplayName(member)) +
        " -> " +
        member.nativeName
    );
    const rules = [
      run.rules,
      run.copies
        ? "The main agent's read, write and edit tools are scoped to bound skill and material copies only. Use deepwrite_work tools for manuscript documents."
        : "",
      roles.length
        ? "Agents for subagent (display name -> agent):\n" + roles.join("\n")
        : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      await withPiTools(run, session, rules, async (flags) => {
        flags.push("--model", run.model);
        if (run.thoughtLevel) flags.push("--thinking", run.thoughtLevel);
        await withPiRpc({ ...session, cwd: run.cwd }, flags, async (rpc) => {
          const state = await rpc.request("get_state");
          const { provider, id } = record(state.model);
          if (
            provider + "/" + id !== run.model ||
            (run.thoughtLevel && state.thinkingLevel !== run.thoughtLevel)
          )
            throw new Error("Unexpected Pi model.");
          const { commands } = await rpc.request("get_commands");
          const names = new Set(
            Array.isArray(commands)
              ? commands.map((row) => record(row).name)
              : []
          );
          if (
            !names.has("deepwrite-policy") ||
            !names.has("mcp") ||
            (roles.length && !names.has("subagents"))
          )
            throw new Error("Missing Pi extension.");
          // Untrusted book prose must never execute a Pi slash command.
          await rpc.prompt("DeepWrite request\n\n" + run.prompt, events.event);
          events.finish();
        });
      });
    } finally {
      events.dispose();
    }
  });
}

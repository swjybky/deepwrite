import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { dirname, join } from "node:path";
import { isMainAgentOnlyToolName } from "@deepwrite/contracts";
import { sha256Hex } from "@deepwrite/shared/node";
import { piAgentDirectory } from "../extras/local-agent-env";
import { piCommand } from "../extras/local-pi-program";
import { PiAuthError } from "./local-pi-events";
import { readMappedFile } from "./antigravity-mapping";
import { mcpText, openAntigravityMcp } from "./antigravity-mcp";
import { isWritingContextEdit, record } from "./antigravity-permission";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { piProjectFiles } from "./local-pi-mapping";
import policy from "./local-pi-policy.mjs?raw";

function maskedAccount(access: unknown) {
  if (typeof access !== "string") return;
  try {
    const claims = record(
      JSON.parse(
        Buffer.from(access.split(".")[1]!, "base64url").toString("utf8")
      )
    );
    const email =
      record(claims["https://api.openai.com/profile"]).email ?? claims.email;
    const match =
      typeof email === "string" &&
      /^([^@\s])[^@\s]*@([^@\s])[^@\s]*$/u.exec(email);
    if (match) return match[1] + "***@" + match[2] + "***";
  } catch {
    /* Non-JWT providers are identified by their provider name. */
  }
  return undefined;
}

const privateFile = { flag: "wx", mode: 0o600 };
async function readProfile(path: string) {
  const raw = await readMappedFile(path);
  return record(
    raw ? JSON.parse(raw.toString("utf8").replace(/^\uFEFF/u, "")) : {}
  );
}

// Refresh a selected ChatGPT account in Pi's own locked store. A temporary
// profile must never spend its single-use refresh token, and Windows may
// require elevated privileges to link to auth.json.
async function refreshChatGPT(
  ctx: LocalSdkContext,
  authPath: string,
  accountId: unknown
) {
  const { command, args } = piCommand(ctx.executable, [
    "auth",
    "check",
    "--provider",
    "openai-codex",
    "--no-extensions",
    "--offline"
  ]);
  try {
    await promisify(execFile)(command, args, {
      env: ctx.env,
      cwd: ctx.cwd,
      signal: ctx.signal,
      windowsHide: true,
      timeout: 25_000,
      maxBuffer: 8192,
      killSignal: "SIGKILL"
    });
    const next = record((await readProfile(authPath))["openai-codex"]);
    if (
      next.type === "oauth" &&
      next.accountId === accountId &&
      typeof next.expires === "number" &&
      next.expires > Date.now() &&
      typeof next.access === "string" &&
      next.access
    )
      return next;
  } catch {
    // Do not attach CLI output, OAuth payloads or local paths to the error.
  }
  throw new PiAuthError();
}
async function projectProfile(
  ctx: LocalSdkContext | LocalSdkRun,
  agent: string
) {
  const run = "model" in ctx ? ctx : undefined;
  const source = piAgentDirectory(ctx.env);
  const authPath = join(source, "auth.json");
  const profile = await readProfile(authPath);
  const models = await readMappedFile(join(source, "models.json"));
  const accounts = Object.keys(profile)
    .sort()
    .map((name) => {
      const entry = record(profile[name]);
      if (entry.type !== "api_key" && entry.type !== "oauth")
        throw new Error("Invalid Pi auth profile.");
      return [name, entry.type, entry.accountId ?? entry.key ?? entry.access];
    });
  const environment = Object.keys(ctx.env)
    .filter((key) => key.endsWith("_API_KEY"))
    .sort()
    .map((key) => [key, ctx.env[key]]);
  const identity = sha256Hex(
    JSON.stringify([source, accounts, environment, models && sha256Hex(models)])
  );
  if (run && run.identity !== identity) throw new Error("Pi identity changed.");
  const codex = record(profile["openai-codex"]);
  if (models) await writeFile(join(agent, "models.json"), models, privateFile);
  const provider = run?.model.split("/")[0];
  const credentials: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(profile)) {
    if (provider && provider !== name) continue;
    let entry = record(value);
    if (entry.type === "oauth") {
      if (
        provider === "openai-codex" &&
        typeof entry.expires === "number" &&
        entry.expires <= Date.now()
      )
        entry = await refreshChatGPT(ctx, authPath, entry.accountId);
      entry = { ...entry, refresh: "" };
    }
    credentials[name] = entry;
  }
  if (Object.keys(credentials).length)
    await writeFile(
      join(agent, "auth.json"),
      JSON.stringify(credentials),
      privateFile
    );
  return { identity, account: maskedAccount(codex.access) };
}

type Bridge = Awaited<ReturnType<typeof openAntigravityMcp>>;

export async function withPiProfile<T>(
  ctx: LocalSdkContext | LocalSdkRun,
  use: (
    session: LocalSdkContext,
    profile: { identity: string; account: string | undefined }
  ) => Promise<T>
) {
  const root = await mkdtemp(join(ctx.tmp, "dw-pi-"));
  try {
    const agent = join(root, "agent");
    const cwd = join(root, "work");
    await mkdir(agent, { mode: 0o700 });
    await mkdir(cwd, { mode: 0o700 });
    const profile = await projectProfile({ ...ctx, cwd }, agent);
    // Subagents put their transcripts and result artifacts under os.tmpdir().
    // Scope them to the same lifetime as the work's private profile.
    const env = {
      ...ctx.env,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      TMPDIR: root,
      TEMP: root,
      TMP: root
    };
    return await use({ ...ctx, env, cwd }, profile);
  } finally {
    await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
}

export async function withPiTools<T>(
  run: LocalSdkRun,
  ctx: LocalSdkContext,
  rules: string,
  blockedWrite: (name: string) => boolean,
  use: (flags: string[]) => Promise<T>
) {
  const bridges: Bridge[] = [];
  const servers: Record<string, unknown> = {};
  async function add(
    name: string,
    tools: LocalSdkRun["tools"],
    call: Parameters<typeof openAntigravityMcp>[0]["call"]
  ) {
    const bridge = await openAntigravityMcp({
      tmp: run.tmp,
      tools,
      call,
      signal: run.signal
    });
    bridges.push(bridge);
    const key = name.toUpperCase();
    ctx.env[key + "_SOCKET"] = bridge.endpoint;
    ctx.env[key + "_TOKEN_FILE"] = bridge.tokenFile;
    servers[name] = {
      command: run.bridgeCommand,
      args: [run.bridgeEntry],
      // Member servers must remain in getAllTools() so pi-subagents can
      // resolve the selectors. Only a child session declares them directly.
      exposure:
        name === "deepwrite_member" || name === "deepwrite_files"
          ? "deferred"
          : "direct",
      timeout: 100,
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        DEEPWRITE_AG_MCP_SOCKET: "${" + key + "_SOCKET}",
        DEEPWRITE_AG_MCP_TOKEN_FILE: "${" + key + "_TOKEN_FILE}"
      }
    };
  }
  try {
    const team = run.members.length > 0;
    if (team && !run.piSubagentsPath) throw new Error("Missing pi-subagents.");
    const needReceipt = () =>
      mcpText(
        "Wait for the explicitly requested team's completed results before editing.",
        true
      );
    await add("deepwrite_work", run.tools, (name, args) =>
      blockedWrite(name)
        ? Promise.resolve(needReceipt())
        : run.call(name, args, "main")
    );
    if (team) {
      await add(
        "deepwrite_member",
        run.tools.filter(({ name }) => !isMainAgentOnlyToolName(name)),
        async (name, args) => {
          if (isMainAgentOnlyToolName(name) || isWritingContextEdit(name, args))
            return mcpText("Only the main agent can do that.", true);
          return run.call(name, args, { agentId: "pi-member" });
        }
      );
    }
    if (run.copies) {
      const copies = run.copies;
      if (team) await add("deepwrite_files", copies.tools, copies.call);
      await add("deepwrite_copies", copies.tools, (name, args) =>
        blockedWrite(name)
          ? Promise.resolve(needReceipt())
          : copies.call(name, args)
      );
    }
    const flags = ["--approve", "-e", "builtin:mcp"];
    if (team) flags.push("-e", run.piSubagentsPath!);
    const policyFile = join(ctx.cwd, "deepwrite-policy.mjs");
    const prompt = join(ctx.cwd, "instructions.md");
    await writeFile(policyFile, policy, privateFile);
    await writeFile(prompt, rules, privateFile);
    const allowed = ["mcp__deepwrite_work__*"];
    if (team) {
      allowed.push("subagent", "mcp__deepwrite_member__*");
      if (run.copies) allowed.push("mcp__deepwrite_files__*");
    }
    if (run.copies)
      allowed.push("read", "write", "edit", "mcp__deepwrite_copies__*");
    ctx.env.DEEPWRITE_PI_POLICY = JSON.stringify({
      roles: run.members.map(({ nativeName }) => nativeName),
      files: run.copies?.tools ?? []
    });
    flags.push(
      "-e",
      policyFile,
      "--system-prompt",
      prompt,
      "--tools",
      allowed.join(","),
      "--exclude-tools",
      "subagents_enable,bash,powershell,grep,find,ls,codemode,tool_search"
    );
    for (const file of piProjectFiles(
      run.members,
      run.tools.map(({ name }) => name),
      Boolean(run.copies)
    )) {
      const path = join(ctx.cwd, file.path);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, file.content, privateFile);
    }
    await writeFile(
      join(ctx.cwd, ".pi", "mcp.json"),
      JSON.stringify({ autoEnableCodemode: false, mcpServers: servers }),
      privateFile
    );
    return await use(flags);
  } finally {
    await Promise.all(bridges.map((bridge) => bridge.close()));
  }
}

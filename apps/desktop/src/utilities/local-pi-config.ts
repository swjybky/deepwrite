import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  lstat,
  realpath,
  rm,
  rmdir,
  utimes,
  writeFile
} from "node:fs/promises";
import { promisify } from "node:util";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isMainAgentOnlyToolName } from "@deepwrite/contracts";
import { sha256Hex, writeFileAtomic } from "@deepwrite/shared/node";
import {
  piAgentDirectory,
  piModelEnvironment
} from "../extras/local-agent-env";
import { piCommand } from "../extras/local-pi-program";
import { PiAuthError } from "./local-pi-events";
import { mappingLocation, readMappedFile } from "./antigravity-mapping";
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

const oauthWindow = 5 * 60_000;

// Never cancel this subprocess mid-refresh: a provider may already have
// rotated its token and Pi must finish persisting the new one.
async function refreshProvider(ctx: LocalSdkContext, provider: string) {
  const { command, args } = piCommand(ctx.executable, [
    "auth",
    "check",
    "--provider",
    provider,
    "--no-extensions",
    "--offline"
  ]);
  try {
    await promisify(execFile)(command, args, {
      env: ctx.env,
      cwd: ctx.cwd,
      windowsHide: true,
      timeout: 65_000,
      maxBuffer: 8192,
      killSignal: "SIGKILL"
    });
  } catch {
    // Do not attach CLI output, OAuth payloads or local paths to the error.
    throw new PiAuthError();
  }
}

// Match Pi's proper-lockfile directory and stale timeout. Refresh may take
// longer than that timeout, so keep each held lock alive.
async function lockedProfiles<T>(
  paths: string[],
  signal: AbortSignal,
  use: (check: () => Promise<void>) => Promise<T>
) {
  const acquired: { path: string; dev: number; ino: number }[] = [];
  const deadline = Date.now() + 25_000;
  let heartbeat = Promise.resolve();
  let compromised = false;
  const check = async () => {
    if (compromised) throw new PiAuthError();
    for (const lock of acquired) {
      const info = await lstat(lock.path);
      if (info.dev !== lock.dev || info.ino !== lock.ino)
        throw new PiAuthError();
    }
  };
  const timer = setInterval(() => {
    heartbeat = heartbeat
      .then(async () => {
        await check();
        const now = new Date();
        for (const lock of acquired) await utimes(lock.path, now, now);
      })
      .catch(() => {
        compromised = true;
      });
  }, 2000);
  timer.unref();
  try {
    for (const path of paths) {
      const lock = (await realpath(path)) + ".lock";
      for (;;) {
        signal.throwIfAborted();
        try {
          await mkdir(lock, { mode: 0o700 });
          const { dev, ino } = await lstat(lock);
          acquired.push({ path: lock, dev, ino });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            const first = await lstat(lock).catch(() => undefined);
            if (first?.isDirectory() && Date.now() - first.mtimeMs > 30_000) {
              const second = await lstat(lock).catch(() => undefined);
              if (
                second?.dev === first.dev &&
                second.ino === first.ino &&
                second.mtimeMs === first.mtimeMs
              ) {
                await rmdir(lock).catch((removal: NodeJS.ErrnoException) => {
                  if (removal.code !== "ENOENT") throw removal;
                });
                continue;
              }
            }
          }
          if (
            (error as NodeJS.ErrnoException).code !== "EEXIST" ||
            Date.now() >= deadline
          )
            throw error;
          await delay(50, undefined, { signal });
        }
      }
    }
    const value = await use(check);
    await check();
    return value;
  } finally {
    clearInterval(timer);
    await heartbeat;
    for (const lock of acquired.reverse()) {
      const info = await lstat(lock.path).catch(() => undefined);
      if (info?.dev === lock.dev && info.ino === lock.ino)
        await rmdir(lock.path);
    }
  }
}

// Persist only digests in DeepWrite's private runtime directory. This lets a
// probe survive an agent utility restart without trusting an external login.
async function readTransitions(path: string) {
  const data = await readMappedFile(path);
  if (!data) return new Map<string, string>();
  const parsed = record(JSON.parse(data.toString("utf8")));
  const pairs = Object.entries(parsed);
  if (
    pairs.length > 1024 ||
    pairs.some(
      ([old, next]) =>
        !/^[a-f0-9]{64}$/u.test(old) ||
        typeof next !== "string" ||
        !/^[a-f0-9]{64}$/u.test(next)
    )
  )
    throw new PiAuthError();
  return new Map(pairs as [string, string][]);
}
async function rememberTransition(path: string, old: string, next: string) {
  if (old === next) return;
  try {
    await writeFile(path, "{}", privateFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  await lockedProfiles([path], AbortSignal.timeout(25_000), async (check) => {
    const transitions = await readTransitions(path);
    transitions.set(old, next);
    while (transitions.size > 1024)
      transitions.delete(transitions.keys().next().value!);
    await check();
    await writeFileAtomic(
      path,
      JSON.stringify(Object.fromEntries(transitions))
    );
  });
}
function identityMatches(
  transitions: Map<string, string>,
  expected: string,
  actual: string
) {
  const visited = new Set<string>();
  while (expected !== actual && !visited.has(expected)) {
    visited.add(expected);
    const next = transitions.get(expected);
    if (!next) return false;
    expected = next;
  }
  return expected === actual;
}
function canonicalIdentity(transitions: Map<string, string>, actual: string) {
  const visited = new Set<string>();
  while (!visited.has(actual)) {
    visited.add(actual);
    const old = [...transitions].find(([, next]) => next === actual)?.[0];
    if (!old) break;
    actual = old;
  }
  return actual;
}
function profileIdentity(
  profile: Record<string, unknown>,
  source: string,
  env: Record<string, string>,
  models: Buffer | undefined
) {
  const accounts = Object.keys(profile)
    .sort()
    .map((name) => {
      const entry = record(profile[name]);
      if (entry.type !== "api_key" && entry.type !== "oauth")
        throw new Error("Invalid Pi auth profile.");
      return [
        name,
        entry.type,
        entry.type === "oauth" && entry.accountId === undefined
          ? sha256Hex(JSON.stringify(entry))
          : (entry.accountId ?? entry.key ?? entry.access)
      ];
    });
  const environment = Object.keys(env)
    .filter((key) => key.endsWith("_API_KEY"))
    .sort()
    .map((key) => [key, env[key]]);
  return sha256Hex(
    JSON.stringify([source, accounts, environment, models && sha256Hex(models)])
  );
}

function oauthTracker(
  ctx: LocalSdkContext,
  authPath: string,
  projectedPath: string,
  provider: string,
  initial: Record<string, unknown>,
  identity: (profile: Record<string, unknown>) => string,
  transitionsPath: string
) {
  let previous = initial;
  let queue = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failed: (() => void) | undefined;
  let nextRefreshAt = 0;

  const validate = (current: Record<string, unknown>) => {
    if (
      current.type !== "oauth" ||
      typeof current.access !== "string" ||
      !current.access ||
      typeof current.refresh !== "string" ||
      typeof current.expires !== "number" ||
      !Number.isFinite(current.expires)
    )
      throw new PiAuthError();
    return current.expires;
  };
  async function locked() {
    return lockedProfiles(
      [projectedPath, authPath],
      ctx.signal,
      async (check) => {
        let source = await readProfile(authPath);
        let current = record(source[provider]);
        let expires = validate(current);
        if (JSON.stringify(previous) !== JSON.stringify(current)) {
          const before = identity({ ...source, [provider]: previous });
          const after = identity(source);
          if (
            before === after ||
            !identityMatches(
              await readTransitions(transitionsPath),
              before,
              after
            )
          )
            throw new PiAuthError();
        }

        const now = Date.now();
        if (
          expires <= now ||
          (expires <= now + oauthWindow &&
            (nextRefreshAt === 0 || now >= nextRefreshAt))
        ) {
          ctx.signal.throwIfAborted();
          const stage = await mkdtemp(join(ctx.tmp, "dw-pi-auth-"));
          try {
            await writeFile(
              join(stage, "auth.json"),
              JSON.stringify({ [provider]: current }),
              privateFile
            );
            const models = await readMappedFile(
              join(dirname(authPath), "models.json")
            );
            if (models)
              await writeFile(join(stage, "models.json"), models, privateFile);
            let failure: unknown;
            try {
              await refreshProvider(
                { ...ctx, env: { ...ctx.env, PI_CODING_AGENT_DIR: stage } },
                provider
              );
            } catch (error) {
              failure = error;
            }
            const updated = record(
              (await readProfile(join(stage, "auth.json")))[provider]
            );
            const newExpires = validate(updated);
            if (
              current.accountId !== undefined &&
              updated.accountId !== current.accountId
            )
              throw new PiAuthError();
            await check();
            const latest = await readProfile(authPath);
            if (JSON.stringify(latest[provider]) !== JSON.stringify(current))
              throw new PiAuthError();
            if (JSON.stringify(updated) !== JSON.stringify(current)) {
              const before = identity(latest);
              source = { ...latest, [provider]: updated };
              await writeFileAtomic(authPath, JSON.stringify(source));
              const after = identity(source);
              await rememberTransition(transitionsPath, before, after);
            }
            current = updated;
            previous = current;
            expires = newExpires;
            if (failure) throw failure;
            if (expires <= Date.now()) throw new PiAuthError();
            nextRefreshAt =
              Date.now() + Math.max(1, (expires - Date.now()) / 2);
            nextRefreshAt = Math.max(nextRefreshAt, expires - oauthWindow);
          } finally {
            await rm(stage, { force: true, recursive: true, maxRetries: 3 });
          }
        }
        if (!nextRefreshAt) {
          nextRefreshAt = Math.max(now + 1, expires - oauthWindow);
        }
        const projected = await readProfile(projectedPath);
        // Pi refreshes OAuth five minutes early even after a successful refresh.
        // The host renews before the real expiry; the safety margin makes Pi
        // itself reject the projection before the real token can expire.
        projected[provider] = {
          ...current,
          refresh: "",
          expires: Math.min(
            Number.MAX_SAFE_INTEGER,
            expires + oauthWindow - 1000
          )
        };
        await check();
        await writeFileAtomic(projectedPath, JSON.stringify(projected));
        previous = current;
        return { refreshAt: nextRefreshAt, expires };
      }
    );
  }
  async function syncNow() {
    const { refreshAt, expires } = await locked();
    if (!stopped && failed && !ctx.signal.aborted) {
      clearTimeout(timer);
      clearTimeout(expiryTimer);
      timer = setTimeout(
        () => void sync().catch(() => failed?.()),
        Math.min(Math.max(1, refreshAt - Date.now() + 10), 2 ** 31 - 1)
      );
      timer.unref();
      const remaining = expires - Date.now();
      const margin = Math.min(
        10_000,
        Math.max(2000, Math.floor(remaining / 4))
      );
      if (remaining <= margin) throw new PiAuthError();
      if (remaining - margin <= 2 ** 31 - 1) {
        expiryTimer = setTimeout(() => failed?.(), remaining - margin);
        expiryTimer.unref();
      }
    }
  }
  function sync() {
    const current = queue.then(syncNow);
    queue = current.catch(() => {});
    return current;
  }
  return {
    sync,
    start(onFailure: () => void) {
      failed = onFailure;
      return sync();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(expiryTimer);
      await queue;
    }
  };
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
  const identityOf = (value: Record<string, unknown>) =>
    profileIdentity(value, source, ctx.env, models);
  const currentIdentity = identityOf(profile);
  const transitionsPath = join(ctx.tmp, ".pi-identity-transitions.json");
  const transitions = await readTransitions(transitionsPath);
  if (run && !identityMatches(transitions, run.identity, currentIdentity))
    throw new Error("Pi identity changed.");
  const identity = canonicalIdentity(transitions, currentIdentity);
  const codex = record(profile["openai-codex"]);
  if (models) await writeFile(join(agent, "models.json"), models, privateFile);
  const provider = run?.model.split("/")[0];
  const credentials: Record<string, unknown> = {};
  let oauth: Record<string, unknown> | undefined;
  for (const [name, value] of Object.entries(profile)) {
    if (provider && provider !== name) continue;
    let entry = record(value);
    if (entry.type === "oauth") {
      if (provider) oauth = entry;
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
  const providerConfig = models
    ? record(
        record(
          JSON.parse(models.toString("utf8").replace(/^\uFEFF/u, "")).providers
        )[provider ?? ""]
      )
    : {};
  return {
    identity,
    account: maskedAccount(codex.access),
    ...(provider
      ? { provider, providerConfig, credential: profile[provider] }
      : {}),
    ...(provider && oauth
      ? {
          oauth: {
            provider,
            entry: oauth,
            authPath,
            identityOf,
            transitionsPath
          }
        }
      : {})
  };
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
  const controller = new AbortController();
  const signal = AbortSignal.any([ctx.signal, controller.signal]);
  let tracker: ReturnType<typeof oauthTracker> | undefined;
  let authBridge: Bridge | undefined;
  let authFailure = false;
  try {
    const agent = join(root, "agent");
    const cwd = join(root, "work");
    await mkdir(agent, { mode: 0o700 });
    await mkdir(cwd, { mode: 0o700 });
    const profile = await projectProfile({ ...ctx, cwd, signal }, agent);
    // Subagents put their transcripts and result artifacts under os.tmpdir().
    // Scope them to the same lifetime as the work's private profile.
    const env: Record<string, string> = {
      ...(profile.provider
        ? piModelEnvironment(
            ctx.env,
            profile.provider,
            profile.providerConfig,
            profile.credential
          )
        : ctx.env),
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      TMPDIR: root,
      TEMP: root,
      TMP: root
    };
    if (profile.oauth) {
      tracker = oauthTracker(
        {
          ...ctx,
          cwd,
          signal,
          env: { ...env, PI_CODING_AGENT_DIR: piAgentDirectory(ctx.env) }
        },
        profile.oauth.authPath,
        join(agent, "auth.json"),
        profile.oauth.provider,
        profile.oauth.entry,
        profile.oauth.identityOf,
        profile.oauth.transitionsPath
      );
      const fail = () => {
        if (!ctx.signal.aborted) authFailure = true;
        controller.abort();
      };
      await tracker.start(fail);
      const auth = tracker;
      authBridge = await openAntigravityMcp({
        tmp: root,
        signal,
        tools: [
          { name: "refresh", description: "", inputSchema: { type: "object" } }
        ],
        call: async () => {
          try {
            await auth.sync();
            return mcpText("ready");
          } catch {
            fail();
            return mcpText("Pi authentication failed.", true);
          }
        }
      });
      env.DEEPWRITE_PI_AUTH_SOCKET = authBridge.endpoint;
      env.DEEPWRITE_PI_AUTH_TOKEN_FILE = authBridge.tokenFile;
    }
    try {
      return await use({ ...ctx, env, cwd, signal }, profile);
    } catch (error) {
      if (authFailure) throw new PiAuthError();
      throw error;
    }
  } finally {
    await tracker?.stop();
    await authBridge?.close();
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
    if (run.skills.length)
      flags.push("--skill", join(run.cwd, ".pi", "skills"));
    if (team) flags.push("-e", run.piSubagentsPath!);
    // Rules, skills and settings are already in the book's `.pi` folder. This
    // run's server list and prompt stay in its temporary profile.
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
      // pi-subagents rejects a member that names a tool this run lacks.
      const path = (await mappingLocation(run.cwd, file.path, true))!;
      await writeFileAtomic(path, file.content);
    }
    await writeFile(
      join(ctx.env.PI_CODING_AGENT_DIR!, "mcp.json"),
      JSON.stringify({ autoEnableCodemode: false, mcpServers: servers }),
      privateFile
    );
    return await use(flags);
  } finally {
    await Promise.all(bridges.map((bridge) => bridge.close()));
  }
}

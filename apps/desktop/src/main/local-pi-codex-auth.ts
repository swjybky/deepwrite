import type { PiAgentState } from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import {
  ensureDirectory,
  isNodeError,
  sha256Hex,
  writeJsonAtomic
} from "@deepwrite/shared/node";
import { lstat, mkdir, readFile, realpath, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const provider = "openai-codex";
const authFile = "auth.json";
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().regex(/^\S+$/u),
  account_id: z.string().trim().min(1).optional(),
  expires_in: z.int().positive().optional()
});
const claimsSchema = z.object({
  exp: z.int().positive(),
  "https://api.openai.com/auth": z.object({
    chatgpt_account_id: z.string().trim().min(1)
  })
});

function credential(input: unknown, origin: "codex" | "oauth") {
  const token = tokenSchema.safeParse(input).data;
  if (!token) return;
  const parts = token.access_token.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[\w-]+$/u.test(part)))
    return;
  try {
    const claims = claimsSchema.parse(
      JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"))
    );
    const accountId = claims["https://api.openai.com/auth"].chatgpt_account_id;
    // Don't immediately rotate a shared Codex refresh token on import.
    let expires = claims.exp * 1000;
    if (
      (token.account_id && token.account_id !== accountId) ||
      !Number.isSafeInteger(expires) ||
      expires <= Date.now()
    )
      return;
    if (origin === "oauth") {
      if (!token.expires_in) return;
      expires = Math.min(expires, Date.now() + token.expires_in * 1000);
    }
    return {
      type: "oauth" as const,
      access: token.access_token,
      refresh: token.refresh_token,
      expires,
      accountId
    };
  } catch {
    return;
  }
}

function codexHome() {
  return process.env.CODEX_HOME || join(homedir(), ".codex");
}

async function readAuth(path: string) {
  const data: unknown = JSON.parse(
    (await readFile(path, "utf8")).replace(/^\uFEFF/u, "")
  );
  if (!isRecord(data)) throw new Error("Invalid credentials.");
  return data;
}

async function codexLogin(activeCodexDir?: string) {
  let apiKeyOnly = false;
  for (const dir of new Set([activeCodexDir, codexHome()])) {
    if (!dir || !isAbsolute(dir)) continue;
    const source = await readAuth(join(dir, authFile)).catch(() => undefined);
    if (!source) continue;
    if (source.auth_mode === "chatgpt") {
      const value = credential(source.tokens, "codex");
      if (value) return value;
    } else if (
      source.auth_mode === "apikey" ||
      source.auth_mode === "api_key" ||
      (typeof source.OPENAI_API_KEY === "string" &&
        source.OPENAI_API_KEY.trim())
    )
      apiKeyOnly = true;
  }
  return apiKeyOnly ? "api_key_only" : "unavailable";
}

async function canonicalDirectory(path: string) {
  return realpath(path).catch((error: unknown) => {
    if (!isNodeError(error, "ENOENT")) throw error;
    return resolve(path);
  });
}

async function piPath(agentDir: string, activeCodexDir?: string) {
  if (!isAbsolute(agentDir)) throw new Error("Invalid Pi directory.");
  const directory = await canonicalDirectory(agentDir);
  const sources = new Set([
    activeCodexDir,
    codexHome(),
    join(homedir(), ".codex")
  ]);
  for (const dir of sources) {
    if (dir && relative(directory, await canonicalDirectory(dir)) === "")
      throw new Error("Overlapping credential directories.");
  }
  return join(directory, authFile);
}

async function readPi(path: string): Promise<Record<string, unknown>> {
  const info = await lstat(path).catch((error: unknown) => {
    if (!isNodeError(error, "ENOENT")) throw error;
  });
  if (!info) return {};
  if (!info.isFile() || info.nlink !== 1) throw new Error("Invalid Pi file.");
  const auth = await readAuth(path);
  if (Object.values(auth).some((entry) => !isRecord(entry)))
    throw new Error("Invalid Pi credentials.");
  return auth;
}

function revisionOf(entry: unknown) {
  return sha256Hex(JSON.stringify(entry ?? null));
}

export async function inspectPiAuth(
  agentDir: string,
  activeCodexDir?: string
): Promise<
  Pick<PiAgentState, "codexAuthReuse" | "hasOpenAI"> & { revision: string }
> {
  try {
    const auth = await readPi(await piPath(agentDir, activeCodexDir));
    const current = auth[provider];
    const source = await codexLogin(activeCodexDir);
    return {
      codexAuthReuse:
        typeof source === "string"
          ? source
          : isRecord(current) &&
              current.type === "oauth" &&
              current.accountId === source.accountId &&
              current.access === source.access &&
              current.refresh === source.refresh &&
              current.expires === source.expires
            ? "synced"
            : "available",
      hasOpenAI: current !== undefined,
      revision: revisionOf(current)
    };
  } catch {
    return { codexAuthReuse: "unavailable", hasOpenAI: false, revision: "" };
  }
}

// Pi's proper-lockfile uses an exclusive directory next to the real auth.json.
// Never break a lock held by Pi while it rotates a refresh token.
async function acquireLock(lock: string, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      await mkdir(lock, { mode: 0o700 });
      return;
    } catch (error) {
      if (attempt >= 40 || !isNodeError(error, "EEXIST")) throw error;
      await delay(50, undefined, { signal });
    }
  }
}

async function saveLogin(
  agentDir: string,
  revision: string,
  login: NonNullable<ReturnType<typeof credential>>,
  signal?: AbortSignal,
  activeCodexDir?: string
) {
  if (!revision || !isAbsolute(agentDir)) throw new Error("Recheck Pi first.");
  signal?.throwIfAborted();
  await ensureDirectory(agentDir);
  const path = await piPath(agentDir, activeCodexDir);
  const lock = path + ".lock";
  await acquireLock(lock, signal);
  try {
    const auth = await readPi(path);
    if (revisionOf(auth[provider]) !== revision)
      throw new Error("Pi sign-in changed.");
    signal?.throwIfAborted();
    await writeJsonAtomic(
      path,
      { ...auth, [provider]: login },
      { mode: 0o600 }
    );
  } finally {
    await rmdir(lock);
  }
}

export async function reuseCodexAuth(
  agentDir: string,
  activeCodexDir: string | undefined,
  revision: string
) {
  const login = await codexLogin(activeCodexDir);
  if (typeof login === "string") throw new Error("No valid Codex sign-in.");
  try {
    await saveLogin(agentDir, revision, login, undefined, activeCodexDir);
  } catch {
    throw new Error("Could not update Pi sign-in.");
  }
}

export async function savePiOAuth(
  agentDir: string,
  revision: string,
  response: unknown,
  signal: AbortSignal
) {
  const login = credential(response, "oauth");
  if (!login) throw new Error("Invalid ChatGPT sign-in.");
  await saveLogin(agentDir, revision, login, signal);
}

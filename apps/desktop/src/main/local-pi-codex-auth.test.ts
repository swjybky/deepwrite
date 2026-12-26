import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  rmdir,
  stat,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inspectPiAuth, reuseCodexAuth } from "./local-pi-codex-auth";

let root: string;
let active: string;
let codex: string;
let pi: string;
const pathOf = (dir: string) => join(dir, "auth.json");
const read = async (dir: string) =>
  JSON.parse(await readFile(pathOf(dir), "utf8"));
const save = async (dir: string, data: unknown) => {
  await mkdir(dir, { recursive: true });
  await writeFile(pathOf(dir), JSON.stringify(data));
};
const exp = Math.floor(Date.now() / 1000) + 86_400;
function source(id: string, claims: object = {}) {
  const payload = Buffer.from(
    JSON.stringify({
      exp,
      "https://api.openai.com/auth": { chatgpt_account_id: id },
      ...claims
    })
  ).toString("base64url");
  return {
    auth_mode: "chatgpt",
    tokens: {
      account_id: id,
      access_token: "header." + payload + ".signature",
      refresh_token: "private-" + id,
      id_token: "omit-this"
    }
  };
}
const other = {
  deepseek: { type: "api_key", key: "existing-key" },
  anthropic: {
    type: "oauth",
    access: "existing",
    refresh: "existing",
    expires: 1
  }
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-pi-auth-"));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  codex = join(root, "configured-codex");
  vi.stubEnv("CODEX_HOME", codex);
  active = join(root, "active");
  pi = join(root, "pi");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("prefers the active DeepWrite account and writes a private Pi record without changing either source", async () => {
  const profile = source("active");
  await save(codex, source("system"));
  await save(active, profile);
  await save(pi, other);
  const before = await inspectPiAuth(pi, active);
  expect(before).toMatchObject({
    codexAuthReuse: "available",
    hasOpenAI: false
  });
  expect(JSON.stringify(before)).not.toMatch(
    /private|signature|existing|active/u
  );
  await reuseCodexAuth(pi, active, before.revision);
  expect(await read(pi)).toEqual({
    ...other,
    "openai-codex": {
      type: "oauth",
      accountId: "active",
      access: profile.tokens.access_token,
      refresh: profile.tokens.refresh_token,
      expires: exp * 1000
    }
  });
  if (process.platform !== "win32")
    expect((await stat(pathOf(pi))).mode & 0o777).toBe(0o600);
  expect(await readdir(pi)).toEqual(["auth.json"]);
  expect(await readFile(pathOf(active), "utf8")).toBe(JSON.stringify(profile));
  expect(await readFile(pathOf(codex), "utf8")).toBe(
    JSON.stringify(source("system"))
  );
  expect(await inspectPiAuth(pi, active)).toMatchObject({
    codexAuthReuse: "synced",
    hasOpenAI: true
  });
  await save(active, {
    ...profile,
    tokens: { ...profile.tokens, refresh_token: "different-session" }
  });
  expect((await inspectPiAuth(pi, active)).codexAuthReuse).toBe("available");
});

it("falls back to CODEX_HOME, then uses the default home only when the override is unset", async () => {
  await save(join(root, ".codex"), source("default"));
  expect((await inspectPiAuth(pi, active)).codexAuthReuse).toBe("unavailable");
  const system = source("system");
  await save(codex, {
    ...system,
    tokens: { ...system.tokens, account_id: undefined }
  });
  await reuseCodexAuth(pi, active, (await inspectPiAuth(pi, active)).revision);
  expect((await read(pi))["openai-codex"].accountId).toBe("system");
  vi.stubEnv("CODEX_HOME", undefined);
  await reuseCodexAuth(pi, active, (await inspectPiAuth(pi, active)).revision);
  expect((await read(pi))["openai-codex"].accountId).toBe("default");
});

it.each([
  ["missing", undefined, "unavailable"],
  ["API key only", { OPENAI_API_KEY: "sensitive" }, "api_key_only"],
  ["corrupt", "{broken", "unavailable"],
  [
    "missing claim",
    source("a", { "https://api.openai.com/auth": {} }),
    "unavailable"
  ],
  [
    "mismatch",
    {
      auth_mode: "chatgpt",
      tokens: { ...source("a").tokens, account_id: "b" }
    },
    "unavailable"
  ],
  [
    "truncated JWT",
    {
      auth_mode: "chatgpt",
      tokens: { ...source("a").tokens, access_token: "header.bad" }
    },
    "unavailable"
  ],
  ["expired", source("a", { exp: 1 }), "unavailable"],
  [
    "no refresh",
    {
      auth_mode: "chatgpt",
      tokens: { ...source("a").tokens, refresh_token: " " }
    },
    "unavailable"
  ]
] as const)(
  "does not import %s credentials",
  async (_label, input, expected) => {
    if (typeof input === "string") {
      await mkdir(codex);
      await writeFile(pathOf(codex), input);
    } else if (input) await save(codex, input);
    await save(pi, other);
    const before = await inspectPiAuth(pi);
    expect(before.codexAuthReuse).toBe(expected);
    await expect(
      reuseCodexAuth(pi, undefined, before.revision)
    ).rejects.toThrow("No valid Codex");
    expect(await read(pi)).toEqual(other);
  }
);

it.each(["{broken-private", "[]", "null", '{"openai-codex":null}'])(
  "does not repair or replace an unreadable Pi credential file (%#)",
  async (raw) => {
    await save(codex, source("system"));
    const { revision } = await inspectPiAuth(pi);
    await mkdir(pi);
    await writeFile(pathOf(pi), raw);
    expect((await inspectPiAuth(pi)).revision).toBe("");
    await expect(reuseCodexAuth(pi, undefined, revision)).rejects.toThrow(
      "Could not update"
    );
    expect(await readFile(pathOf(pi), "utf8")).toBe(raw);
    expect(await readdir(pi)).toEqual(["auth.json"]);
  }
);

it("waits for a Pi refresh and merges unrelated provider changes under the same lock", async () => {
  await save(codex, source("system"));
  await save(pi, other);
  const { revision } = await inspectPiAuth(pi);
  const lock = pathOf(pi) + ".lock";
  await mkdir(lock);
  const pending = reuseCodexAuth(pi, undefined, revision);
  await delay(80);
  expect(await read(pi)).toEqual(other);
  const rotated = { ...other, deepseek: { type: "api_key", key: "rotated" } };
  await save(pi, rotated);
  await rmdir(lock);
  await pending;
  expect(await read(pi)).toMatchObject({
    ...rotated,
    "openai-codex": { accountId: "system" }
  });
});

it("cannot overwrite an independently changed login using an earlier confirmation", async () => {
  await save(codex, source("system"));
  await save(active, source("active"));
  const { revision } = await inspectPiAuth(pi);
  const writes = await Promise.allSettled([
    reuseCodexAuth(pi, active, revision),
    reuseCodexAuth(pi, undefined, revision)
  ]);
  expect(writes.map((result) => result.status).sort()).toEqual([
    "fulfilled",
    "rejected"
  ]);
  expect(["active", "system"]).toContain(
    (await read(pi))["openai-codex"].accountId
  );
  expect(await readdir(pi)).toEqual(["auth.json"]);
});

it("never writes a Codex directory, directory alias or hard-linked auth file", async () => {
  await save(codex, source("system"));
  await save(active, source("active"));
  const { revision } = await inspectPiAuth(pi);
  const alias = join(root, "alias");
  await symlink(
    codex,
    alias,
    process.platform === "win32" ? "junction" : "dir"
  );
  await mkdir(pi);
  await link(pathOf(codex), pathOf(pi));
  for (const dir of [codex, active, alias, pi, join(root, ".codex")]) {
    expect((await inspectPiAuth(dir, active)).revision).toBe("");
    await expect(reuseCodexAuth(dir, active, revision)).rejects.toThrow();
  }
  expect(await read(codex)).toEqual(source("system"));
  expect(await read(active)).toEqual(source("active"));
  expect((await stat(pathOf(pi))).nlink).toBe(2);
  await expect(stat(pathOf(join(root, ".codex")))).rejects.toMatchObject({
    code: "ENOENT"
  });
});

it.skipIf(process.platform === "win32")(
  "rejects a symlinked Pi auth file",
  async () => {
    await save(codex, source("system"));
    const { revision } = await inspectPiAuth(pi);
    await mkdir(pi);
    await symlink(pathOf(codex), pathOf(pi));
    await expect(reuseCodexAuth(pi, undefined, revision)).rejects.toThrow();
    expect(await read(pi)).toEqual(source("system"));
  }
);

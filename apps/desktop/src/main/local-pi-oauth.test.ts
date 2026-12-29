import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inspectPiAuth } from "./local-pi-codex-auth";
import { loginPiChatGPT } from "./local-pi-oauth";

type Options = Parameters<typeof loginPiChatGPT>[0];
let root: string;
let options: Options;
let controller: AbortController;
let target: string;
const existing = { deepseek: { type: "api_key", key: "preserved" } };
const expiry = Math.floor(Date.now() / 1000) + 3600;
const claims = Buffer.from(
  JSON.stringify({
    exp: expiry,
    "https://api.openai.com/auth": { chatgpt_account_id: "independent" }
  })
).toString("base64url");
const grant = {
  access_token: "header." + claims + ".signature",
  refresh_token: "private-independent",
  expires_in: 7200,
  id_token: "not-needed"
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-pi-oauth-"));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  vi.stubEnv("CODEX_HOME", join(root, ".codex"));
  const agentDir = join(root, "pi");
  target = join(agentDir, "auth.json");
  await mkdir(agentDir);
  await writeFile(target, JSON.stringify(existing));
  controller = new AbortController();
  options = {
    agentDir,
    revision: (await inspectPiAuth(agentDir)).revision,
    signal: controller.signal,
    openExternal: vi.fn(async () => {}),
    fetch: vi.fn(async () => Response.json(grant))
  };
});
afterEach(async () => {
  controller.abort();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function begin() {
  let done!: Promise<void>;
  const url = await new Promise<URL>((resolve, reject) => {
    options.openExternal = async (value) => resolve(new URL(value));
    done = loginPiChatGPT(options, 0);
    void done.catch(reject);
  });
  const redirect = new URL(url.searchParams.get("redirect_uri")!);
  const params = new URLSearchParams({
    code: "one-time-code",
    state: url.searchParams.get("state")!
  });
  function callback(query = params.toString(), host = redirect.host) {
    return new Promise<{
      status: number | undefined;
      text: string;
      cache?: string | undefined;
    }>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port: redirect.port,
          path: redirect.pathname + "?" + query,
          headers: { Host: host },
          agent: false
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8").on("data", (chunk) => {
            text += chunk;
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              text,
              cache: res.headers["cache-control"]
            })
          );
        }
      );
      req.on("error", reject);
      req.end();
    });
  }
  return { done, callback, url, redirect, params };
}

it("launches Pi's ChatGPT browser flow, binds S256 and the redirect, and saves only the independent grant", async () => {
  const { url, done, redirect, callback } = await begin();
  expect(url.origin + url.pathname).toBe(
    "https://auth.openai.com/oauth/authorize"
  );
  expect(redirect.hostname).toBe("localhost");
  expect(redirect.pathname).toBe("/auth/callback");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    response_type: "code",
    scope: "openid profile email offline_access",
    code_challenge_method: "S256",
    originator: "pi"
  });
  expect(url.searchParams.get("state")!.length).toBeGreaterThanOrEqual(32);
  expect(url.searchParams.has("code_verifier")).toBe(false);
  const success = await callback();
  expect(success).toMatchObject({ status: 200, cache: "no-store" });
  expect(success.text).toContain("Pi 已登录");
  expect(success.text).not.toMatch(/private|one-time-code|signature/u);
  await done;
  const [endpoint, init] = vi.mocked(options.fetch).mock.calls[0]!;
  expect(endpoint).toBe("https://auth.openai.com/oauth/token");
  expect(init).toMatchObject({
    method: "POST",
    redirect: "error",
    credentials: "omit"
  });
  const form = new URLSearchParams(String(init.body));
  expect(Object.fromEntries(form)).toMatchObject({
    client_id: url.searchParams.get("client_id"),
    code: "one-time-code",
    grant_type: "authorization_code",
    redirect_uri: redirect.href
  });
  const challenge = createHash("sha256")
    .update(form.get("code_verifier")!)
    .digest("base64url");
  expect(challenge).toBe(url.searchParams.get("code_challenge"));
  expect(JSON.parse(await readFile(target, "utf8"))).toEqual({
    ...existing,
    "openai-codex": {
      type: "oauth",
      access: grant.access_token,
      refresh: grant.refresh_token,
      accountId: "independent",
      expires: expiry * 1000
    }
  });
  expect(await readdir(root)).toEqual(["pi"]);
  if (process.platform !== "win32")
    expect((await stat(target)).mode & 0o777).toBe(0o600);
  await expect(callback()).rejects.toThrow();
});

it("rejects unexpected hosts and duplicate or missing state, and accepts a valid callback only once", async () => {
  const { params, done, callback } = await begin();
  expect((await callback(undefined, "foreign.invalid")).status).toBe(404);
  for (const query of [
    "code=bad",
    "code=bad&state=wrong",
    params + "&state=extra"
  ])
    expect((await callback(query)).status).toBe(400);
  expect(options.fetch).not.toHaveBeenCalled();
  let duplicate: number | undefined;
  vi.mocked(options.fetch).mockImplementationOnce(async () => {
    duplicate = (await callback()).status;
    return Response.json(grant);
  });
  expect((await callback()).status).toBe(200);
  await done;
  expect(duplicate).toBe(409);
  expect(options.fetch).toHaveBeenCalledOnce();
});

it("never reflects an authorization error or exchanges a rejected grant", async () => {
  options.locale = "en-US";
  const { params, done, callback } = await begin();
  params.set("error", "access_denied");
  params.set("error_description", "private-diagnostic");
  const failure = await callback(params.toString());
  expect(failure).toEqual({
    status: 400,
    text: "Pi sign-in failed. Return to DeepWrite and try again.",
    cache: "no-store"
  });
  await expect(done).rejects.toThrow("Could not complete Pi sign-in.");
  expect(options.fetch).not.toHaveBeenCalled();
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(existing));
});

it.each([
  ["exchange failed", () => new Response("private-error", { status: 400 })],
  [
    "missing refresh token",
    () => Response.json({ ...grant, refresh_token: undefined })
  ],
  [
    "missing expiration",
    () => Response.json({ ...grant, expires_in: undefined })
  ],
  [
    "unreadable token",
    () => Response.json({ ...grant, access_token: "private-invalid" })
  ]
] as const)("keeps credentials untouched on %s", async (_label, response) => {
  options.fetch = async () => response();
  const { done, callback } = await begin();
  const failure = await callback();
  expect(failure.status).toBe(502);
  expect(failure.text).not.toContain("private");
  await expect(done).rejects.toThrow("Could not complete Pi sign-in.");
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(existing));
});

it("distinguishes proxy and token transport failures from rejected credentials without leaking details", async () => {
  options.fetch = async () => {
    throw new Error("private-proxy-password");
  };
  const { done, callback } = await begin();
  const failed = expect(done).rejects.toThrow("Could not reach ChatGPT.");
  expect((await callback()).status).toBe(502);
  await failed;
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(existing));
});

it("requires a fresh confirmation if the Pi account changed while the browser was open", async () => {
  const { done, callback } = await begin();
  const updated = {
    ...existing,
    "openai-codex": { type: "api_key", key: "another-session" }
  };
  await writeFile(target, JSON.stringify(updated));
  expect((await callback()).status).toBe(502);
  await expect(done).rejects.toThrow();
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(updated));
});

it("cancels the listener when the user leaves login and uses a fresh challenge on retry", async () => {
  const previous = await begin();
  controller.abort();
  await expect(previous.done).rejects.toThrow();
  await expect(previous.callback()).rejects.toThrow();
  controller = new AbortController();
  options.signal = controller.signal;
  const next = await begin();
  for (const key of ["state", "code_challenge"])
    expect(next.url.searchParams.get(key)).not.toBe(
      previous.url.searchParams.get(key)
    );
  controller.abort();
  await expect(next.done).rejects.toThrow();
  expect(options.fetch).not.toHaveBeenCalled();
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(existing));
});

it("does not open a browser when the callback port belongs to a different process", async () => {
  const other = createServer().listen(0, "127.0.0.1");
  await once(other, "listening");
  try {
    const address = other.address();
    if (!address || typeof address === "string") throw new Error("No port");
    await expect(loginPiChatGPT(options, address.port)).rejects.toThrow();
    expect(options.openExternal).not.toHaveBeenCalled();
    expect(options.fetch).not.toHaveBeenCalled();
  } finally {
    other.close();
  }
});

it("ignores a successful token response that arrives after cancellation", async () => {
  let exchangeSignal: AbortSignal | null | undefined;
  options.fetch = async (_url, init) => {
    exchangeSignal = init.signal;
    controller.abort();
    return Response.json(grant);
  };
  const { callback, done } = await begin();
  const pending = callback().catch(() => undefined);
  await expect(done).rejects.toThrow();
  await pending;
  expect(exchangeSignal?.aborted).toBe(true);
  expect(await readFile(target, "utf8")).toBe(JSON.stringify(existing));
  expect(await readdir(options.agentDir)).toEqual(["auth.json"]);
});

it("releases the callback port if the system browser fails to open", async () => {
  let port = 0;
  options.openExternal = async (authUrl) => {
    const redirect = new URL(
      new URL(authUrl).searchParams.get("redirect_uri")!
    );
    port = Number(redirect.port);
    throw new Error(authUrl);
  };
  await expect(loginPiChatGPT(options, 0)).rejects.toThrow(
    "Could not complete Pi sign-in."
  );
  expect(port).toBeGreaterThan(0);
  const other = createServer().listen(port, "127.0.0.1");
  try {
    await once(other, "listening");
    expect(options.fetch).not.toHaveBeenCalled();
  } finally {
    other.close();
  }
});

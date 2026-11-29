import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, expect, it, vi } from "vitest";
import {
  AntigravityLogin,
  parseAntigravityLoginCode,
  parseAntigravityLoginLink
} from "./antigravity-login";
import {
  callbackUrl,
  fakeLoginProcess,
  googleLoginLink
} from "./antigravity-login.test-support";

const exampleCode = "invalid-test-only-a_1./~-";
const callback = `${callbackUrl}?state=synthetic-state&code=${encodeURIComponent(exampleCode)}`;

function fixture() {
  const child = fakeLoginProcess();
  const launch = vi.fn(() => child);
  const terminate = vi.fn();
  const states: AntigravityLogin["state"][] = [];
  const login = new AntigravityLogin({
    launch,
    terminate,
    changed: () => states.push(login.state)
  });
  const prepare = vi.fn(async () => ({
    executable: "/synthetic/agy",
    cwd: "/synthetic/runtime",
    home: "/synthetic/home",
    tmp: "/synthetic/temp"
  }));
  const verify = vi.fn(async () => undefined);
  const saveVerified = vi.fn(async () => undefined);
  return {
    login,
    child,
    launch,
    terminate,
    states,
    operations: { prepare, verify, saveVerified }
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("accepts a valid single-line code or an exact callback containing the matching state", () => {
  const challenge = parseAntigravityLoginLink(googleLoginLink());
  assert(challenge);
  expect(challenge.needsCode).toBe(true);
  expect(parseAntigravityLoginCode(exampleCode, challenge)).toBe(exampleCode);
  expect(parseAntigravityLoginCode(callback, challenge)).toBe(exampleCode);
  for (const value of [
    callback.replace("synthetic-state", "wrong-state"),
    `${callback}&state=synthetic-state`,
    `${callback}&code=second`,
    callback.replace(callbackUrl, "https://example.test/oauth-callback"),
    callback.replace("/oauth-callback", "/elsewhere"),
    `${exampleCode}\nnext-line`,
    `${exampleCode}\r\n`,
    `${callback}%0A`,
    `${callback}\n`,
    "x".repeat(2049)
  ])
    expect(parseAntigravityLoginCode(value, challenge)).toBeUndefined();
});

it("requires the expected OAuth host, path, response type, one state and an allowed redirect", () => {
  const link = googleLoginLink();
  for (const value of [
    link.replace("accounts.google.com", "accounts.google.com.example.test"),
    link.replace("/o/oauth2/auth", "/elsewhere"),
    link.replace("response_type=code", "response_type=token"),
    `${link}&state=extra`,
    `${link}&code=unexpected`,
    googleLoginLink("https://example.test/oauth-callback"),
    googleLoginLink("http://localhost:1250/"),
    googleLoginLink("http://127.0.0.1:1250/callback")
  ])
    expect(parseAntigravityLoginLink(value)).toBeUndefined();
  expect(
    parseAntigravityLoginLink(googleLoginLink("http://127.0.0.1:1250/"))
  ).toMatchObject({ needsCode: false });
});

it("hands the code only to stdin and sanitizes even a subprocess error that echoes it", async () => {
  const { child, login, operations, states } = fixture();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const write = vi.spyOn(child.stdin, "write");
  const started = login.start(operations);
  await Promise.resolve();
  child.stderr.write(`${googleLoginLink()}\n`);
  const result = await started;
  expect(result).toMatchObject({ url: googleLoginLink(), needsCode: true });
  expect(() => login.start(operations)).toThrow(
    expect.objectContaining({ reason: "busy" })
  );
  const invalid = `${exampleCode}\n${exampleCode}`;
  expect(() => login.submit(result.loginId, invalid)).toThrow(
    expect.objectContaining({ reason: "invalid_code" })
  );
  try {
    login.submit(result.loginId, invalid);
  } catch (caught) {
    expect(String(caught)).not.toContain(exampleCode);
  }
  expect(write).not.toHaveBeenCalled();
  login.submit(result.loginId, callback);
  expect(write).toHaveBeenCalledExactlyOnceWith(
    `${exampleCode}\n`,
    expect.any(Function)
  );
  child.stderr.write(`unexpected diagnostic: ${exampleCode}\n`);
  child.stdin.emit("error", new Error(`synthetic failure: ${exampleCode}`));
  expect(login.state).toMatchObject({ phase: "failed", error: "failed" });
  expect(login.active).toBe(false);
  expect(operations.verify).not.toHaveBeenCalled();
  expect(
    JSON.stringify({
      states,
      result,
      logs: [warn.mock.calls, log.mock.calls, error.mock.calls]
    })
  ).not.toContain(exampleCode);
});

it("waits for successful loopback login without accepting a pasted authorization code", async () => {
  const { child, login, operations } = fixture();
  const started = login.start(operations);
  await Promise.resolve();
  child.stdout.write(`${googleLoginLink("http://127.0.0.1:1567/")}\n`);
  const result = await started;
  expect(result.needsCode).toBe(false);
  expect(() => login.submit(result.loginId, exampleCode)).toThrow(
    expect.objectContaining({ reason: "inactive" })
  );
  child.emit("close", 0);
  await vi.waitFor(() => expect(login.active).toBe(false));
  expect(operations.verify).toHaveBeenCalledOnce();
  expect(operations.saveVerified).toHaveBeenCalledOnce();
  expect(login.state).toBeUndefined();
});

it("cancels while the launch is pending and does not verify or save", async () => {
  const { child, login, operations, terminate } = fixture();
  const started = login.start(operations);
  const rejected = expect(started).rejects.toMatchObject({
    reason: "cancelled"
  });
  await Promise.resolve();
  login.cancel(login.state?.id);
  await rejected;
  expect(terminate).toHaveBeenCalledExactlyOnceWith(child);
  expect(operations.verify).not.toHaveBeenCalled();
  expect(operations.saveVerified).not.toHaveBeenCalled();
  expect(login.state).toBeUndefined();
});

it("shows a network hint at 30 seconds and fails if no link appeared by 90 seconds", async () => {
  vi.useFakeTimers();
  const { login, child, operations, terminate } = fixture();
  const rejected = expect(login.start(operations)).rejects.toMatchObject({
    reason: "network"
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(login.state).toMatchObject({ phase: "starting", notice: "network" });
  await vi.advanceTimersByTimeAsync(60_000);
  await rejected;
  expect(login.state).toMatchObject({ phase: "failed", error: "network" });
  expect(terminate).toHaveBeenCalledExactlyOnceWith(child);
});

it("does not save an account if login is cancelled during verification", async () => {
  const { child, login, operations } = fixture();
  let verified!: () => void;
  operations.verify.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        verified = () => resolve(undefined);
      })
  );
  const pending = login.start(operations);
  await Promise.resolve();
  child.stdout.write(`${googleLoginLink("http://127.0.0.1:1567/")}\n`);
  const { loginId } = await pending;
  child.emit("close", 0);
  expect(login.state).toMatchObject({ id: loginId, phase: "verifying" });
  login.cancel(loginId);
  verified();
  await Promise.resolve();
  expect(operations.saveVerified).not.toHaveBeenCalled();
  expect(login.active).toBe(false);
});

it.skipIf(process.platform === "win32")(
  "launches the CLI with the isolated home and sends the synthetic code only over stdin",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-ag-login-process-"));
    const login = new AntigravityLogin({ changed: () => undefined });
    try {
      const executable = join(dir, "synthetic-login");
      await writeFile(
        executable,
        `#!/usr/bin/env node
const cwd = process.cwd();
const args = process.argv.slice(2);
if (JSON.stringify(args) !== JSON.stringify(['acp', '--gemini-dir=' + cwd, '--app-data-dir=antigravity-acp', '--login'])) process.exit(1);
if (process.env.SSH_CONNECTION !== '127.0.0.1 0 127.0.0.1 0' || process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== 'true' || process.env.AGY_ACP_FORCE_FILE_STORAGE) process.exit(1);
process.stdout.write(${JSON.stringify(`${googleLoginLink()}\n`)});
require('node:readline').createInterface({ input: process.stdin }).once('line', (line) => process.exit(line === ${JSON.stringify(exampleCode)} ? 0 : 1));
`,
        { mode: 0o700 }
      );
      const verify = vi.fn(async () => undefined);
      const saveVerified = vi.fn(async () => undefined);
      const realDir = await import("node:fs/promises").then(({ realpath }) =>
        realpath(dir)
      );
      const started = await login.start({
        prepare: async () => ({
          executable,
          cwd: realDir,
          home: realDir,
          tmp: realDir
        }),
        verify,
        saveVerified
      });
      login.submit(started.loginId, exampleCode);
      await vi.waitFor(() => expect(login.active).toBe(false));
      expect(verify).toHaveBeenCalledOnce();
      expect(saveVerified).toHaveBeenCalledOnce();
    } finally {
      login.cancel();
      await rm(dir, { recursive: true, force: true });
    }
  }
);

it.each([
  ["SUBSCRIPTION_REQUIRED", "subscription_required"],
  ["access_denied", "access_denied"],
  ["cancelled", "access_denied"],
  ["ECONNREFUSED", "network"],
  ["unexpected", "failed"]
])(
  "classifies subprocess diagnostics without returning their text (%s)",
  async (diagnostic, failure) => {
    const { login, child, operations } = fixture();
    const rejected = expect(login.start(operations)).rejects.toMatchObject({
      reason: failure
    });
    await Promise.resolve();
    child.stderr.write(`${diagnostic} ${exampleCode}\n`);
    child.emit("close", 1);
    await rejected;
    expect(login.state).toMatchObject({ error: failure });
    expect(JSON.stringify(login.state)).not.toContain(exampleCode);
  }
);

import {
  createAntigravityProcessEnvironment,
  type AntigravityAccountVerificationResult,
  type AntigravityLaunch,
  type AntigravityLoginFailure,
  type AntigravityLoginStartResult,
  type AntigravitySetupState
} from "@deepwrite/contracts";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { win32 } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

type Child = {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  pid?: number | undefined;
  exitCode?: number | null;
  signalCode?: NodeJS.Signals | null;
  once(event: "error", listener: () => void): unknown;
  once(event: "close", listener: (code: number | null) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
};
type LoginState = NonNullable<AntigravitySetupState["login"]>;
type LoginErrorReason =
  AntigravityLoginFailure | "busy" | "cancelled" | "invalid_code" | "inactive";
const messages: Record<LoginErrorReason, string> = {
  subscription_required: "这个 Google 账号没有可用的 Antigravity 订阅。",
  access_denied: "Google 登录未被批准。",
  network: "无法完成 Google 登录，请检查网络或代理。",
  timeout: "登录已过期，请重新开始。",
  failed: "Antigravity 未能完成登录，请重新开始。",
  busy: "已有 Antigravity 登录进行中。",
  cancelled: "已取消 Antigravity 登录。",
  invalid_code: "授权码或回调地址无效，请检查后重试。",
  inactive: "当前登录不接受授权码，请重新开始。"
};
export class AntigravityLoginError extends Error {
  constructor(readonly reason: LoginErrorReason) {
    super(messages[reason]);
  }
}

type Challenge = {
  url: string;
  redirect: URL;
  state: string;
  needsCode: boolean;
};
function onlyParam(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  return values.length === 1 && values[0] ? values[0] : undefined;
}

export function parseAntigravityLoginLink(
  value: string
): Challenge | undefined {
  if (!value.startsWith("https://accounts.google.com/")) return undefined;
  try {
    const url = new URL(value);
    if (
      url.origin !== "https://accounts.google.com" ||
      url.pathname !== "/o/oauth2/auth" ||
      url.username ||
      url.password ||
      url.hash ||
      url.searchParams.has("code") ||
      onlyParam(url, "response_type") !== "code"
    )
      return undefined;
    const state = onlyParam(url, "state");
    const redirectUri = onlyParam(url, "redirect_uri");
    if (!state || !redirectUri) return undefined;
    const needsCode =
      redirectUri === "https://antigravity.google/oauth-callback";
    const port = Number(
      /^http:\/\/127\.0\.0\.1:(\d{1,5})\/$/u.exec(redirectUri)?.[1]
    );
    if (!needsCode && !(port > 0 && port <= 65535)) return undefined;
    return { url: url.href, redirect: new URL(redirectUri), state, needsCode };
  } catch {
    return undefined;
  }
}

const codePattern = /^[\w./~-]{1,2048}$/u;
export function parseAntigravityLoginCode(input: string, challenge: Challenge) {
  if (!challenge.needsCode || input.length > 8192 || /\s/u.test(input))
    return undefined;
  if (codePattern.test(input)) return input;
  try {
    const callback = new URL(input);
    if (
      callback.origin !== challenge.redirect.origin ||
      callback.pathname !== challenge.redirect.pathname ||
      callback.username ||
      callback.password ||
      callback.hash ||
      onlyParam(callback, "state") !== challenge.state
    )
      return undefined;
    const code = onlyParam(callback, "code");
    return code && !/\s/u.test(code) && codePattern.test(code)
      ? code
      : undefined;
  } catch {
    return undefined;
  }
}

function launchLogin(input: AntigravityLaunch): Child {
  return spawn(
    input.executable,
    [
      "acp",
      `--gemini-dir=${input.home}`,
      "--app-data-dir=antigravity-acp",
      "--login"
    ],
    {
      cwd: input.cwd,
      env: {
        ...createAntigravityProcessEnvironment(
          process.env,
          input.tmp,
          process.platform === "win32",
          {
            isolatedHome: input.isolated ? input.home : undefined,
            proxyUrl: input.proxyUrl,
            useSystemProxy: input.useSystemProxy
          }
        ),
        SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0"
      },
      detached: process.platform !== "win32",
      windowsHide: true
    }
  );
}

async function terminateLogin(child: Child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    if (child.exitCode != null || child.signalCode != null) return;
    try {
      await execFileAsync(
        win32.join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "taskkill.exe"
        ),
        ["/pid", String(child.pid), "/T", "/F"],
        { windowsHide: true, timeout: 1_000 }
      );
    } catch {
      child.kill();
    }
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

type Attempt = {
  id: string;
  resolveLink: (result: AntigravityLoginStartResult) => void;
  rejectLink: (error: AntigravityLoginError) => void;
  child?: Child;
  challenge?: Challenge;
  hintTimer?: NodeJS.Timeout;
  linkTimer?: NodeJS.Timeout;
  timeout?: NodeJS.Timeout;
  failure?: AntigravityLoginFailure;
  committing?: boolean;
  cleanup?: () => Promise<void>;
  pending?: Promise<unknown>;
};

export type AntigravityLoginOperations = {
  cleanup?: () => Promise<void>;
  prepare: () => Promise<AntigravityLaunch>;
  verify: () => Promise<AntigravityAccountVerificationResult>;
  saveVerified: (email?: string) => Promise<void>;
};

type LoginOptions = {
  changed: () => void;
  launch?: typeof launchLogin;
  terminate?: (child: Child) => void | Promise<void>;
};

export class AntigravityLogin {
  private attempt: Attempt | undefined;
  private stopping = Promise.resolve();
  state: LoginState | undefined;

  constructor(private readonly options: LoginOptions) {}

  get active() {
    return Boolean(this.attempt);
  }

  private update(state: LoginState | undefined) {
    this.state = state;
    this.options.changed();
  }

  start(
    operations: AntigravityLoginOperations
  ): Promise<AntigravityLoginStartResult> {
    if (this.attempt) throw new AntigravityLoginError("busy");
    return new Promise((resolveLink, rejectLink) => {
      const attempt: Attempt = { id: randomUUID(), resolveLink, rejectLink };
      if (operations.cleanup) attempt.cleanup = operations.cleanup;
      this.attempt = attempt;
      attempt.hintTimer = setTimeout(
        () =>
          this.update({ id: attempt.id, phase: "starting", notice: "network" }),
        30_000
      ).unref();
      attempt.linkTimer = setTimeout(
        () => this.finish(attempt, "network"),
        90_000
      ).unref();
      attempt.timeout = setTimeout(
        () => this.finish(attempt, "timeout"),
        5 * 60_000
      ).unref();
      this.update({ id: attempt.id, phase: "starting" });
      void this.run(attempt, operations);
    });
  }

  private async run(attempt: Attempt, operations: AntigravityLoginOperations) {
    try {
      const launch = await (attempt.pending = operations.prepare());
      if (this.attempt !== attempt) return;
      const child = (this.options.launch ?? launchLogin)(launch);
      attempt.child = child;
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("error", () => this.finish(attempt, "failed"));
        const lines = createInterface({ input: stream, crlfDelay: Infinity });
        lines.on("line", (line) => this.readLine(attempt, line));
      }
      child.stdin.on("error", () => this.finish(attempt, "failed"));
      child.once("error", () => this.finish(attempt, "failed"));
      child.once("close", (code) => {
        void this.closed(attempt, code, operations);
      });
    } catch {
      this.finish(attempt, "failed");
    }
  }

  private readLine(attempt: Attempt, line: string) {
    if (this.attempt !== attempt) return;
    if (/\bSUBSCRIPTION_REQUIRED\b/u.test(line))
      attempt.failure = "subscription_required";
    else if (
      attempt.failure !== "subscription_required" &&
      /\b(?:access_denied|cancelled)\b/iu.test(line)
    )
      attempt.failure = "access_denied";
    else if (
      !attempt.failure &&
      /\b(?:network|proxy|connection|timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT)\b/iu.test(
        line
      )
    )
      attempt.failure = "network";
    if (attempt.challenge) return;
    for (const [value] of line.matchAll(
      /https:\/\/accounts\.google\.com\/[^\s<>"'\\]+/gu
    )) {
      const challenge = parseAntigravityLoginLink(value);
      if (!challenge) continue;
      attempt.challenge = challenge;
      clearTimeout(attempt.hintTimer);
      clearTimeout(attempt.linkTimer);
      this.update({ id: attempt.id, phase: "waiting" });
      attempt.resolveLink({
        loginId: attempt.id,
        url: challenge.url,
        needsCode: challenge.needsCode
      });
      break;
    }
  }

  private async closed(
    attempt: Attempt,
    code: number | null,
    operations: AntigravityLoginOperations
  ) {
    if (this.attempt !== attempt) return;
    delete attempt.child;
    if (
      code !== 0 ||
      !attempt.challenge ||
      (attempt.challenge.needsCode && this.state?.phase !== "verifying")
    ) {
      this.finish(attempt, attempt.failure ?? "failed");
      return;
    }
    this.update({ id: attempt.id, phase: "verifying" });
    try {
      const verification = await (attempt.pending = operations.verify());
      if (this.attempt !== attempt) return;
      if (verification.state === "failed") {
        this.finish(
          attempt,
          verification.reason === "timeout" || verification.reason === "network"
            ? "network"
            : "failed"
        );
        return;
      }
      attempt.committing = true;
      clearTimeout(attempt.timeout);
      await operations.saveVerified(verification.email);
      this.finish(attempt);
    } catch {
      this.finish(attempt, "failed");
    }
  }

  submit(loginId: string, input: string): void {
    const attempt = this.attempt;
    if (
      !attempt ||
      attempt.id !== loginId ||
      !attempt.child ||
      !attempt.challenge?.needsCode ||
      this.state?.phase !== "waiting"
    )
      throw new AntigravityLoginError("inactive");
    const code = parseAntigravityLoginCode(input, attempt.challenge);
    if (!code) throw new AntigravityLoginError("invalid_code");
    this.update({ id: attempt.id, phase: "verifying" });
    try {
      attempt.child.stdin.write(`${code}\n`, (error) => {
        if (error) this.finish(attempt, "failed");
      });
    } catch {
      this.finish(attempt, "failed");
    }
  }

  cancel(loginId = this.attempt?.id) {
    const attempt = this.attempt;
    if (attempt && attempt.id === loginId && !attempt.committing)
      this.finish(attempt, "cancelled");
    return this.stopping;
  }

  private async stopProcess(child: Child) {
    try {
      await (this.options.terminate ?? terminateLogin)(child);
    } catch {
      /* The child may have already exited. */
    } finally {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
  }

  private finish(
    attempt: Attempt,
    failure?: AntigravityLoginFailure | "cancelled"
  ) {
    if (this.attempt !== attempt) return;
    this.attempt = undefined;
    clearTimeout(attempt.hintTimer);
    clearTimeout(attempt.linkTimer);
    clearTimeout(attempt.timeout);
    if (attempt.child) {
      this.stopping = Promise.all([
        this.stopping,
        this.stopProcess(attempt.child)
      ]).then(() => undefined);
    }
    if (attempt.cleanup) {
      const cleanup = attempt.cleanup;
      this.stopping = Promise.allSettled([this.stopping, attempt.pending])
        .then(cleanup)
        .catch(() => undefined);
    }
    if (failure) attempt.rejectLink(new AntigravityLoginError(failure));
    this.update(
      failure && failure !== "cancelled"
        ? { id: attempt.id, phase: "failed", error: failure }
        : undefined
    );
  }
}

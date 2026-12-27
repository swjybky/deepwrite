import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams
} from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import {
  AntigravityAccountVerificationResultSchema,
  AntigravityCatalogResultSchema,
  createAntigravityProcessEnvironment,
  type AntigravityAccountVerificationResult,
  type AntigravityFailureReason,
  type AntigravityLaunch,
  type AntigravityModel,
  type AntigravityProcessEnvironmentOptions
} from "@deepwrite/contracts";
import { readAntigravityAccountEmail } from "./antigravity-account-email";
import { record } from "./antigravity-permission";

type Pending = {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
};
const connections = new Set<AcpConnection>();
const execFileAsync = promisify(execFile);
export const ACP_SESSION_TIMEOUT = 60_000;

export class AcpTimeoutError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(`Antigravity ${method} timed out.`);
    this.name = "AcpTimeoutError";
    this.method = method;
  }
}
class AcpSpawnError extends Error {}

function isNetworkDiagnostic(line: string) {
  return /(?:\b(?:network|offline|unreachable|dial|connect|connection|tcp|dns|proxy|timeout|timed out|deadline exceeded|no such host|tls|ssl|certificate|handshake|broken pipe|unexpected eof|transport is closing|service unavailable|bad gateway|gateway timeout|code\s*=\s*unavailable|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|EPIPE|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_TIMED_OUT|socket hang up|fetch failed)\b|:\s*EOF\b)/iu.test(
    line
  );
}

// stderr also carries informational logs ("using proxy", "TLS handshake
// complete"); only a network word next to a failure word marks the run offline.
function isNetworkFailureLog(line: string) {
  return (
    isNetworkDiagnostic(line) &&
    /\b(?:err(?:or)?|fail(?:ed|ure)?|unable|cannot|could not|refused|reset|unreachable|offline|disconnected|no such host|deadline exceeded|timed out|timeout|broken pipe|eof|unavailable|E[A-Z]{4,})\b/iu.test(
      line
    )
  );
}

function errorDiagnosticText(raw: unknown): string {
  const { message, data } = record(raw);
  const parts: string[] = [];
  if (typeof message === "string" && message) parts.push(message);
  if (typeof data === "string" && data) {
    parts.push(data);
  } else if (data && typeof data === "object") {
    const detail = record(data);
    let added = false;
    for (const key of ["message", "details", "error", "reason", "cause"]) {
      const value = detail[key];
      if (typeof value === "string" && value) {
        parts.push(value);
        added = true;
      }
    }
    if (!added) {
      try {
        parts.push(JSON.stringify(data));
      } catch {
        // Ignore non-serializable error details.
      }
    }
  }
  return parts.join("\n");
}

export class AcpRequestError extends Error {
  readonly reason: "sign_in_required" | "network" | "acp_error";
  readonly code?: number;

  constructor(raw: unknown) {
    super("Antigravity rejected the request.");
    const { code, message } = record(raw);
    if (typeof code === "number") this.code = code;
    const diagnostic = errorDiagnosticText(raw);
    this.reason =
      code === -32000 ||
      (code === -32603 &&
        typeof message === "string" &&
        message.startsWith("No browser is available here"))
        ? "sign_in_required"
        : diagnostic && isNetworkDiagnostic(diagnostic)
          ? "network"
          : "acp_error";
  }
}

export function antigravityEnvironment(
  tmp: string,
  base = process.env,
  proxy?: string | AntigravityProcessEnvironmentOptions
): NodeJS.ProcessEnv {
  return createAntigravityProcessEnvironment(
    base,
    tmp,
    process.platform === "win32",
    proxy
  );
}

export class AcpConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, Pending>();
  private nextId = 0;
  private closed = false;
  private readonly exited: Promise<void>;
  private stopping = Promise.resolve();
  networkFailure = false;
  private failure: Error = new Error("Antigravity connection closed.");
  onUpdate?: (params: Record<string, unknown>) => void;
  onPermission?: (params: Record<string, unknown>) => Promise<unknown>;
  onClose?: () => void;

  get isClosed(): boolean {
    return this.closed;
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  constructor(
    {
      executable,
      home,
      cwd,
      tmp,
      proxyUrl,
      useSystemProxy,
      isolated
    }: AntigravityLaunch,
    writing?: {
      toolDirectory: string;
      env: {
        DEEPWRITE_AG_MCP_SOCKET: string;
        DEEPWRITE_AG_MCP_TOKEN_FILE: string;
      };
    }
  ) {
    this.child = spawn(
      executable,
      [
        "acp",
        `--gemini-dir=${home}`,
        "--app-data-dir=antigravity-acp",
        "--disable-telemetry",
        "--sandbox",
        ...(writing ? [`--add-dir=${writing.toolDirectory}`] : [])
      ],
      {
        cwd,
        env: {
          ...antigravityEnvironment(tmp, process.env, {
            isolatedHome: isolated ? home : undefined,
            proxyUrl,
            useSystemProxy
          }),
          ...writing?.env
        },
        detached: process.platform !== "win32",
        windowsHide: true
      }
    );
    connections.add(this);
    const stderr = createInterface({
      input: this.child.stderr,
      crlfDelay: Infinity
    });
    stderr.on("line", (line) => {
      this.networkFailure ||= isNetworkFailureLog(line);
    });
    this.child.stdin.on("error", () => this.close());
    this.child.once("error", () =>
      this.close(new AcpSpawnError("Could not launch Antigravity."))
    );
    this.exited = new Promise<void>((resolve) => {
      this.child.once("close", () => {
        resolve();
        void this.close();
      });
    });
    const output = createInterface({
      input: this.child.stdout,
      crlfDelay: Infinity
    });
    output.on("line", (line) => {
      if (line.length > 16 * 1024 * 1024) return void this.close();
      let message: Record<string, unknown>;
      try {
        message = record(JSON.parse(line));
      } catch {
        return void this.close();
      }
      if (message.jsonrpc !== "2.0") return;
      if (typeof message.method === "string") {
        const params = record(message.params);
        if (message.method === "session/update" && message.id === undefined) {
          this.onUpdate?.(params);
        }
        if (typeof message.id !== "number" && typeof message.id !== "string")
          return;
        const id = message.id;
        if (
          message.method === "session/request_permission" &&
          this.onPermission
        ) {
          void this.onPermission(params).then(
            (result) => this.send({ id, result }),
            () =>
              this.send({ id, result: { outcome: { outcome: "cancelled" } } })
          );
        } else {
          this.send({
            id,
            error: { code: -32601, message: "Method not available" }
          });
        }
        return;
      }
      if (typeof message.id !== "number") return;
      const pending = this.waiting.get(message.id);
      if (!pending) return;
      this.waiting.delete(message.id);
      if (message.error) pending.reject(new AcpRequestError(message.error));
      else pending.resolve(record(message.result));
    });
  }

  initialize(signal?: AbortSignal) {
    return this.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false
        }
      },
      { signal }
    );
  }

  private send(value: object) {
    if (!this.closed)
      this.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", ...value })}\n`
      );
  }

  notify(method: string, params: object) {
    this.send({ method, params });
  }

  request(
    method: string,
    params: object,
    options: { timeout?: number; signal?: AbortSignal | undefined } = {}
  ): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(this.failure);
    const { signal, timeout = 15_000 } = options;
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        this.waiting.delete(id);
      };
      const abort = () => {
        cleanup();
        reject(signal?.reason);
      };
      const timer =
        timeout > 0
          ? setTimeout(() => {
              cleanup();
              reject(new AcpTimeoutError(method));
            }, timeout)
          : undefined;
      this.waiting.set(id, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        }
      });
      signal?.addEventListener("abort", abort, { once: true });
      this.send({ id, method, params });
    });
  }

  close(failure = this.failure) {
    if (this.closed) return this.stopping;
    this.failure = failure;
    this.closed = true;
    for (const pending of this.waiting.values()) pending.reject(this.failure);
    this.stopping = this.terminateProcess()
      .catch((error: unknown) => {
        console.warn("Could not stop the Antigravity process", error);
      })
      .finally(() => {
        this.child.stdin.destroy();
        this.child.stdout.destroy();
        this.child.stderr.destroy();
        connections.delete(this);
      });
    this.onClose?.();
    return this.stopping;
  }

  private async terminateProcess() {
    const { pid } = this.child;
    if (!pid) return;
    if (process.platform === "win32") {
      if (this.child.exitCode === null && this.child.signalCode === null) {
        // Keep stdin open until taskkill can identify the whole tree.
        try {
          await execFileAsync(
            "taskkill.exe",
            ["/pid", String(pid), "/T", "/F"],
            {
              windowsHide: true,
              timeout: 5_000
            }
          );
        } catch (error) {
          if (this.child.exitCode === null && this.child.signalCode === null) {
            console.warn("Could not stop the Antigravity process tree", error);
            this.child.kill();
          }
        }
      }
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH")
          this.child.kill("SIGKILL");
      }
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.exited,
        new Promise<void>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(new Error("Antigravity process did not exit in time.")),
            5_000
          );
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function antigravityConfigOptions(
  result: Record<string, unknown>,
  id: string
) {
  const configs = Array.isArray(result.configOptions)
    ? result.configOptions.map(record)
    : [];
  const config = configs.find(
    (item) => item.id === id && item.type === "select"
  );
  const options = Array.isArray(config?.options)
    ? config.options.map(record)
    : [];
  return {
    choices: options.flatMap(({ value, name }) =>
      typeof value === "string" && typeof name === "string" && value && name
        ? [{ id: value, name }]
        : []
    ),
    ...(typeof config?.currentValue === "string"
      ? { current: config.currentValue }
      : {})
  };
}

async function openAcpSession(
  acp: AcpConnection,
  cwd: string,
  signal: AbortSignal
) {
  const initialized = await acp.initialize(signal);
  if (initialized.protocolVersion !== 1)
    throw new Error("Unsupported Antigravity ACP version.");
  const session = await acp.request(
    "session/new",
    { cwd, mcpServers: [] },
    { signal, timeout: ACP_SESSION_TIMEOUT }
  );
  const sessionId = session.sessionId;
  if (typeof sessionId !== "string" || !sessionId)
    throw new Error("Antigravity returned no session ID.");
  return { session, sessionId };
}

function failed(reason: AntigravityFailureReason) {
  return { state: "failed" as const, reason };
}

function acpFailure(error: unknown, acp: AcpConnection | undefined) {
  if (error instanceof AcpRequestError && error.reason === "sign_in_required")
    return failed(error.reason);
  if (!acp || error instanceof AcpSpawnError) return failed("spawn_failed");
  if (
    acp.networkFailure ||
    (error instanceof AcpRequestError && error.reason === "network")
  )
    return failed("network");
  return failed(
    error instanceof AcpTimeoutError ||
      (error instanceof Error && error.name === "TimeoutError")
      ? "timeout"
      : "acp_error"
  );
}

export async function verifyAntigravityAccount(
  input: AntigravityLaunch
): Promise<AntigravityAccountVerificationResult> {
  let acp: AcpConnection | undefined;
  try {
    const startedAt = Date.now();
    acp = new AcpConnection(input);
    await openAcpSession(acp, input.cwd, AbortSignal.timeout(75_000));
    if (acp.networkFailure) return failed("network");
    const email = await readAntigravityAccountEmail(input.home, {
      pid: acp.pid,
      startedAt
    });
    return AntigravityAccountVerificationResultSchema.parse({
      state: "verified",
      ...(email ? { email } : {})
    });
  } catch (error) {
    return acpFailure(error, acp);
  } finally {
    await acp?.close();
  }
}

export async function readAntigravityCatalog(
  input: AntigravityLaunch
): Promise<typeof AntigravityCatalogResultSchema._output> {
  let acp: AcpConnection | undefined;
  try {
    const startedAt = Date.now();
    acp = new AcpConnection(input);
    const signal = AbortSignal.timeout(100_000);
    const { session, sessionId } = await openAcpSession(acp, input.cwd, signal);
    const models = antigravityConfigOptions(session, "model");
    const choices: AntigravityModel[] = [];
    let nonDefaultInternalErrors = 0;
    for (const model of models.choices) {
      let configured = session;
      if (model.id !== models.current) {
        try {
          configured = await acp.request(
            "session/set_config_option",
            { sessionId, configId: "model", value: model.id },
            { signal, timeout: 2_000 }
          );
        } catch (error) {
          if (
            acp.networkFailure ||
            !(error instanceof AcpRequestError) ||
            error.reason !== "acp_error"
          )
            throw error;
          if (error.code !== -32602) nonDefaultInternalErrors += 1;
          continue;
        }
      }
      if (antigravityConfigOptions(configured, "model").current !== model.id) {
        if (acp.networkFailure) return failed("network");
        continue;
      }
      const thought = antigravityConfigOptions(configured, "thought_level");
      choices.push({
        ...model,
        thoughtLevels: thought.choices,
        ...(thought.current ? { defaultThoughtLevel: thought.current } : {})
      });
    }
    await acp
      .request("session/close", { sessionId }, { timeout: 1_000 })
      .catch(() => undefined);
    if (acp.networkFailure) return failed("network");
    if (choices.length === 0) return failed("no_models");
    if (
      models.choices.length > 1 &&
      nonDefaultInternalErrors > 0 &&
      choices.length === 1 &&
      choices[0]?.id === models.current
    )
      return failed("acp_error");
    const email = await readAntigravityAccountEmail(input.home, {
      pid: acp.pid,
      startedAt
    });
    return AntigravityCatalogResultSchema.parse({
      state: "ready",
      models: choices,
      ...(email ? { email } : {})
    });
  } catch (error) {
    return acpFailure(error, acp);
  } finally {
    await acp?.close();
  }
}

export function closeAntigravityConnections() {
  return Promise.all([...connections].map((connection) => connection.close()));
}

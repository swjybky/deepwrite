import { utilityProcess, type UtilityProcess } from "electron";
import { execFile } from "node:child_process";
import { join, win32 } from "node:path";
import {
  UtilityInternalCommandResultMessageSchema,
  UtilityOutboundMessageSchema,
  type CommandEnvelope,
  type CommandResult,
  type SystemEventEnvelope,
  type UtilityHealthPayload,
  type UtilityInboundMessage,
  type UtilityInternalCommandRequestMessage,
  type UtilityInternalCommandTarget,
  type UtilityOutboundMessage,
  type UtilityWorkerName
} from "@deepwrite/contracts";
import { createId, isRecord, nowIso } from "@deepwrite/shared";
import { rejectedResult } from "./ipc/errors";
import { UTILITY_ENTRY_NAMES } from "./utility-entry-names";

type WorkerStatus = UtilityHealthPayload["status"];

const MAX_PENDING_INTERNAL_COMMANDS = 32;
const TERMINATION_GRACE_MS = 750;
const WINDOWS_TREE_KILL_TIMEOUT_MS = 5_000;
const STRICT_INTERNAL_IPC = process.env.DEEPWRITE_STRICT_INTERNAL_IPC === "1";

function parseOutboundMessage(
  raw: unknown
): UtilityOutboundMessage | undefined {
  if (STRICT_INTERNAL_IPC) {
    const parsed = UtilityOutboundMessageSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }
  if (
    !isRecord(raw) ||
    typeof raw.kind !== "string" ||
    typeof raw.worker !== "string"
  ) {
    return undefined;
  }
  switch (raw.kind) {
    case "utility.ready":
      return typeof raw.pid === "number" && typeof raw.startedAt === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.heartbeat":
      return typeof raw.timestamp === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.health":
      return typeof raw.requestId === "string" && isRecord(raw.payload)
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.shutdown_ack":
      return typeof raw.requestId === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.command.result":
      return typeof raw.requestId === "string" &&
        isRecord(raw.result) &&
        (raw.result.status === "accepted" ||
          raw.result.status === "rejected") &&
        typeof raw.result.requestId === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.command.event":
      return typeof raw.requestId === "string" &&
        isRecord(raw.event) &&
        typeof raw.event.type === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    case "utility.internal.command.request":
      return typeof raw.requestId === "string" &&
        typeof raw.parentRequestId === "string" &&
        typeof raw.target === "string" &&
        typeof raw.timeoutMs === "number" &&
        isRecord(raw.command) &&
        typeof raw.command.id === "string" &&
        typeof raw.command.type === "string"
        ? (raw as UtilityOutboundMessage)
        : undefined;
    default:
      return undefined;
  }
}

export class UtilityCommandTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UtilityCommandTimeoutError";
  }
}

interface PendingHealthCheck {
  resolve(payload: UtilityHealthPayload): void;
  timer: NodeJS.Timeout;
}

interface PendingCommand {
  commandId: string;
  resolve(result: CommandResult): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout | undefined;
}

export interface UtilityShutdownEvent {
  worker: UtilityWorkerName;
  pid?: number;
  requestId: string;
  phase:
    | "requested"
    | "ack"
    | "sigterm"
    | "tree-kill"
    | "sigkill"
    | "exit"
    | "failed";
  elapsedMs: number;
  exitCode?: number;
}

interface PendingShutdown {
  requestId: string;
  pid: number | undefined;
  startedAt: number;
  promise: Promise<void>;
  resolve(): void;
  timer?: NodeJS.Timeout;
}

interface PendingInternalCommandBridge {
  source: "agent";
  target: UtilityInternalCommandTarget;
  requestId: string;
  parentRequestId: string;
  targetRequestId: string;
  commandId: string;
}

export interface UtilityInternalCommandAuthorizationContext {
  source: UtilityWorkerName;
  target: UtilityInternalCommandTarget;
  message: UtilityInternalCommandRequestMessage;
}

export type UtilityInternalCommandAuthorizationResult =
  | boolean
  | {
      authorized: boolean;
      /** Stable Main-owned reason code for diagnostics and tests. */
      code?: string;
      message?: string;
    };

export interface UtilitySupervisorOptions {
  onUtilityEvent(event: SystemEventEnvelope, worker: UtilityWorkerName): void;
  onUnexpectedExit(worker: UtilityWorkerName, reason: string): void;
  onWorkerRestarted(worker: UtilityWorkerName, reason: string): void;
  onShutdownEvent?(event: UtilityShutdownEvent): void;
  internalCommandAllowlist?: Readonly<
    Partial<
      Record<UtilityInternalCommandTarget, readonly CommandEnvelope["type"][]>
    >
  >;
  /**
   * Optional run-time authorization after the static allowlist and before
   * forwarding. A false/denied decision is always surfaced to Agent as
   * utility.internal_command_unauthorized.
   */
  /** Main-owned durable submission handler, after allowlist and run authorization. */
  internalCommandHandle?: (
    context: UtilityInternalCommandAuthorizationContext
  ) => Promise<CommandResult | undefined>;
  internalCommandAuthorize?: (
    context: UtilityInternalCommandAuthorizationContext
  ) => UtilityInternalCommandAuthorizationResult;
}

class UtilityWorker {
  private child: UtilityProcess | undefined;
  private revokedSiteGeneration = 0;
  private status: WorkerStatus = "stopped";
  private pid: number | undefined;
  private startedAt: string | undefined;
  private lastHeartbeatAt: string | undefined;
  private isStopping = false;
  private readonly pendingHealth = new Map<string, PendingHealthCheck>();
  private readonly pendingCommands = new Map<string, PendingCommand>();
  private pendingShutdown: PendingShutdown | undefined;

  constructor(
    private readonly name: UtilityWorkerName,
    private readonly entryPath: string,
    private readonly onUnexpectedExit: (
      worker: UtilityWorkerName,
      reason: string
    ) => void,
    private readonly onReady: (worker: UtilityWorkerName) => void,
    private readonly onUtilityEvent: (
      event: SystemEventEnvelope,
      worker: UtilityWorkerName
    ) => void,
    private readonly onInternalCommandRequest: (
      source: UtilityWorkerName,
      message: UtilityInternalCommandRequestMessage
    ) => void,
    private readonly onExit: (
      worker: UtilityWorkerName,
      reason: string
    ) => void,
    private readonly onShutdownEvent?: (event: UtilityShutdownEvent) => void
  ) {}

  start(): void {
    if (this.child || this.isStopping) {
      return;
    }

    this.status = "starting";
    const child = utilityProcess.fork(this.entryPath, [], {
      serviceName: `deepwrite-${this.name}`,
      env: { ...process.env }
    });
    this.child = child;
    this.pid = child.pid;
    // A queued run can reach a restarted worker after its key was removed.
    if (this.revokedSiteGeneration)
      this.invalidateSiteWebSearch(this.revokedSiteGeneration);

    child.on("message", (message: unknown) => this.handleMessage(message));
    child.once("exit", (code) => {
      const unexpected = !this.isStopping;
      const reason = `exit:${code ?? "unknown"}`;
      if (this.pendingShutdown) this.pendingShutdown.pid ??= this.pid;
      this.child = undefined;
      this.pid = undefined;
      this.status = "stopped";
      this.startedAt = undefined;
      this.lastHeartbeatAt = undefined;
      this.resolvePendingHealth("degraded");
      this.rejectPendingCommands(
        new Error(`${this.name} utility exited: ${reason}`)
      );
      this.resolvePendingShutdown(code);
      this.onExit(this.name, reason);

      if (unexpected) {
        this.onUnexpectedExit(this.name, reason);
      }
    });
  }

  invalidateSiteWebSearch(generation: number): void {
    this.revokedSiteGeneration = Math.max(
      this.revokedSiteGeneration,
      generation
    );
    this.child?.postMessage({
      kind: "utility.siteWebSearch.invalidate",
      generation: this.revokedSiteGeneration
    } satisfies UtilityInboundMessage);
  }

  async requestHealth(timeoutMs = 1600): Promise<UtilityHealthPayload> {
    const child = this.child;
    if (!child) {
      return this.snapshot("degraded");
    }

    const requestId = createId(`health_${this.name}`);
    return await new Promise<UtilityHealthPayload>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingHealth.delete(requestId);
        resolve(
          this.snapshot(this.status === "starting" ? "starting" : "degraded")
        );
      }, timeoutMs);
      this.pendingHealth.set(requestId, { resolve, timer });
      try {
        child.postMessage({ kind: "utility.health.request", requestId });
      } catch {
        clearTimeout(timer);
        this.pendingHealth.delete(requestId);
        resolve(this.snapshot("degraded"));
      }
    });
  }

  requestCommand(
    command: CommandEnvelope,
    timeoutMs = 60_000,
    requestId = command.id
  ): Promise<CommandResult> {
    const child = this.child;
    if (!child || this.isStopping) {
      return Promise.resolve(
        rejectedResult(
          command.id,
          "utility.not_running",
          `${this.name} utility is not available.`
        )
      );
    }

    if (
      this.pendingCommands.has(requestId) ||
      [...this.pendingCommands.values()].some(
        (pending) => pending.commandId === command.id
      )
    ) {
      return Promise.resolve(
        rejectedResult(
          command.id,
          "utility.duplicate_command",
          `A command with id ${command.id} is already pending.`
        )
      );
    }

    const deadlineMs = timeoutMs > 0 ? Date.now() + timeoutMs : undefined;
    return new Promise<CommandResult>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pendingCommands.delete(requestId);
              reject(
                new UtilityCommandTimeoutError(
                  `${this.name} utility command timed out: ${command.type}`
                )
              );
            }, timeoutMs)
          : undefined;
      this.pendingCommands.set(requestId, {
        commandId: command.id,
        resolve,
        reject,
        timer
      });

      try {
        child.postMessage({
          kind: "utility.command.request",
          requestId,
          command,
          ...(deadlineMs !== undefined ? { deadlineMs } : {})
        });
      } catch (error: unknown) {
        clearTimeout(timer);
        this.pendingCommands.delete(requestId);
        reject(
          error instanceof Error
            ? error
            : new Error("Failed to post utility command.")
        );
      }
    });
  }

  cancelCommandRequest(requestId: string, error: Error): void {
    const pending = this.pendingCommands.get(requestId);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.pendingCommands.delete(requestId);
    pending.reject(error);
  }

  sendInternalCommandResult(
    target: UtilityInternalCommandTarget,
    requestId: string,
    parentRequestId: string,
    result: CommandResult
  ): boolean {
    const child = this.child;
    if (!child || this.isStopping || this.name !== "agent") {
      return false;
    }
    try {
      const payload = {
        kind: "utility.internal.command.result" as const,
        worker: "agent" as const,
        target,
        requestId,
        parentRequestId,
        result
      };
      child.postMessage(
        STRICT_INTERNAL_IPC
          ? UtilityInternalCommandResultMessageSchema.parse(payload)
          : payload
      );
      return true;
    } catch {
      return false;
    }
  }

  shutdown(timeoutMs = 5_000): Promise<void> {
    this.isStopping = true;
    const child = this.child;
    if (!child) {
      this.status = "stopped";
      return Promise.resolve();
    }
    if (this.pendingShutdown) return this.pendingShutdown.promise;

    const requestId = createId(`shutdown_${this.name}`);
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const pending: PendingShutdown = {
      requestId,
      pid: child.pid ?? this.pid,
      startedAt: Date.now(),
      promise,
      resolve
    };
    this.pendingShutdown = pending;
    const stillRunning = () =>
      this.child === child && this.pendingShutdown === pending;
    const force = () => {
      if (!stillRunning()) return;
      this.logShutdown(pending, "sigkill");
      pending.timer = setTimeout(() => {
        if (!stillRunning()) return;
        this.logShutdown(pending, "failed");
        this.pendingShutdown = undefined;
        reject(new Error(`${this.name} utility exit was not observed.`));
      }, 1_000);
      // Only escalate against the current child if its exit is still pending.
      try {
        const pid = child.pid;
        if (process.platform === "win32") child.kill();
        else if (pid !== undefined) process.kill(pid, "SIGKILL");
      } catch {
        // The child may already have exited; wait for the actual exit event.
      }
    };
    const terminate = () => {
      if (!stillRunning()) return;
      clearTimeout(pending.timer);
      try {
        const pid = child.pid;
        if (process.platform === "win32" && pid !== undefined) {
          // Killing the utility first can orphan its live ACP subprocesses.
          this.logShutdown(pending, "tree-kill");
          execFile(
            win32.join(
              process.env.SystemRoot ?? "C:\\Windows",
              "System32",
              "taskkill.exe"
            ),
            ["/pid", String(pid), "/T", "/F"],
            { windowsHide: true, timeout: WINDOWS_TREE_KILL_TIMEOUT_MS },
            (error) => {
              if (!stillRunning()) return;
              if (error) force();
              else pending.timer = setTimeout(force, TERMINATION_GRACE_MS);
            }
          );
        } else {
          this.logShutdown(pending, "sigterm");
          pending.timer = setTimeout(force, TERMINATION_GRACE_MS);
          child.kill();
        }
      } catch {
        clearTimeout(pending.timer);
        force();
      }
    };
    this.logShutdown(pending, "requested");
    pending.timer = setTimeout(terminate, timeoutMs);
    try {
      child.postMessage({ kind: "utility.shutdown", requestId });
    } catch {
      terminate();
    }
    return promise;
  }

  async restart(canStart: () => boolean): Promise<void> {
    if (this.child) await this.shutdown();
    if (!canStart()) return;
    this.isStopping = false;
    this.start();
  }

  private snapshot(status: WorkerStatus = this.status): UtilityHealthPayload {
    return {
      name: this.name,
      status,
      ...(this.pid ? { pid: this.pid } : {}),
      ...(this.startedAt ? { startedAt: this.startedAt } : {}),
      ...(this.lastHeartbeatAt
        ? { lastHeartbeatAt: this.lastHeartbeatAt }
        : {}),
      details: { entry: this.entryPath }
    };
  }

  private handleMessage(rawMessage: unknown): void {
    const message = parseOutboundMessage(rawMessage);
    if (!message) {
      const raw = rawMessage as Record<string, unknown> | null;
      const requestId =
        raw && typeof raw.requestId === "string" ? raw.requestId : undefined;
      const isCommandResponse =
        raw?.kind === "utility.command.result" ||
        raw?.kind === "utility.command.event";
      const pending =
        requestId && isCommandResponse
          ? this.pendingCommands.get(requestId)
          : undefined;
      if (requestId && pending) {
        clearTimeout(pending.timer);
        this.pendingCommands.delete(requestId);
        pending.reject(
          new Error(`${this.name} utility emitted an invalid command message.`)
        );
      }
      return;
    }

    if (message.worker !== this.name) {
      return;
    }

    if (message.kind === "utility.ready") {
      this.status = "ok";
      this.pid = message.pid;
      this.startedAt = message.startedAt;
      this.lastHeartbeatAt = nowIso();
      this.onReady(this.name);
      return;
    }

    if (message.kind === "utility.heartbeat") {
      this.status = "ok";
      this.lastHeartbeatAt = message.timestamp;
      return;
    }

    if (message.kind === "utility.health") {
      const pending = this.pendingHealth.get(message.requestId);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingHealth.delete(message.requestId);
      if (message.payload.name !== this.name) {
        pending.resolve(this.snapshot("degraded"));
        return;
      }
      this.status = "ok";
      this.lastHeartbeatAt = nowIso();
      pending.resolve(message.payload);
      return;
    }

    if (message.kind === "utility.shutdown_ack") {
      const pending = this.pendingShutdown;
      if (pending?.requestId === message.requestId)
        this.logShutdown(pending, "ack");
      // An acknowledgement is not process exit.
      return;
    }

    if (message.kind === "utility.command.result") {
      const pending = this.pendingCommands.get(message.requestId);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingCommands.delete(message.requestId);
      if (message.result.requestId !== pending.commandId) {
        pending.reject(
          new Error("Utility result requestId does not match pending command.")
        );
        return;
      }
      pending.resolve(message.result);
      return;
    }

    if (message.kind === "utility.internal.command.request") {
      this.onInternalCommandRequest(this.name, message);
      return;
    }

    this.onUtilityEvent(message.event, this.name);
  }

  private resolvePendingHealth(status: WorkerStatus): void {
    for (const [requestId, pending] of this.pendingHealth) {
      clearTimeout(pending.timer);
      pending.resolve(this.snapshot(status));
      this.pendingHealth.delete(requestId);
    }
  }

  private rejectPendingCommands(error: Error): void {
    for (const requestId of this.pendingCommands.keys()) {
      this.cancelCommandRequest(requestId, error);
    }
  }

  private logShutdown(
    pending: PendingShutdown,
    phase: UtilityShutdownEvent["phase"],
    exitCode?: number
  ): void {
    const pid = pending.pid ?? this.pid;
    this.onShutdownEvent?.({
      worker: this.name,
      ...(pid !== undefined ? { pid } : {}),
      requestId: pending.requestId,
      phase,
      elapsedMs: Date.now() - pending.startedAt,
      ...(exitCode !== undefined ? { exitCode } : {})
    });
  }

  private resolvePendingShutdown(code: number | null): void {
    const pending = this.pendingShutdown;
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.pendingShutdown = undefined;
    this.logShutdown(pending, "exit", code ?? undefined);
    pending.resolve();
  }
}

export class UtilitySupervisor {
  private readonly workers: Map<UtilityWorkerName, UtilityWorker>;
  private readonly restartTimers = new Map<UtilityWorkerName, NodeJS.Timeout>();
  private readonly restartReasons = new Map<UtilityWorkerName, string>();
  private readonly pendingInternalCommands = new Map<
    string,
    PendingInternalCommandBridge
  >();
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | undefined;

  constructor(private readonly options: UtilitySupervisorOptions) {
    const makeWorker = (name: UtilityWorkerName): UtilityWorker =>
      new UtilityWorker(
        name,
        join(__dirname, `${UTILITY_ENTRY_NAMES[name]}.js`),
        (worker, reason) => this.handleUnexpectedExit(worker, reason),
        (worker) => this.handleWorkerReady(worker),
        options.onUtilityEvent,
        (source, message) => this.handleInternalCommandRequest(source, message),
        (worker, reason) => this.handleWorkerExit(worker, reason),
        options.onShutdownEvent
      );

    this.workers = new Map([
      ["core", makeWorker("core")],
      ["agent", makeWorker("agent")]
    ]);
  }

  invalidateSiteWebSearch(generation: number): void {
    this.workers.get("agent")?.invalidateSiteWebSearch(generation);
  }

  startAll(): void {
    if (this.shuttingDown) {
      return;
    }
    for (const worker of this.workers.values()) {
      worker.start();
    }
  }

  requestCommand(
    worker: UtilityWorkerName,
    command: CommandEnvelope,
    timeoutMs?: number
  ): Promise<CommandResult> {
    const target = this.workers.get(worker);
    if (!target) {
      return Promise.resolve(
        rejectedResult(
          command.id,
          "utility.unknown_worker",
          `Unknown utility worker: ${worker}`
        )
      );
    }
    return target.requestCommand(command, timeoutMs);
  }

  async collectHealth(): Promise<{
    status: "starting" | "ok" | "degraded";
    checkedAt: string;
    workers: UtilityHealthPayload[];
  }> {
    const workers = await Promise.all(
      [...this.workers.values()].map((worker) => worker.requestHealth())
    );
    const status = workers.every((worker) => worker.status === "ok")
      ? "ok"
      : workers.some((worker) => worker.status === "starting")
        ? "starting"
        : "degraded";
    return { status, checkedAt: nowIso(), workers };
  }

  beginShutdown(): void {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    for (const timer of this.restartTimers.values()) {
      clearTimeout(timer);
    }
    this.restartTimers.clear();
    this.restartReasons.clear();
    this.cancelPendingInternalCommands(
      "utility.internal_command_cancelled",
      "Utility supervisor is shutting down."
    );
  }

  shutdownAll(): Promise<void> {
    this.beginShutdown();
    this.shutdownPromise ??= (async () => {
      const failures: unknown[] = [];
      // Agent may emit final writes to Core while draining.
      for (const [name, budget] of [
        ["agent", 5_000],
        ["core", 30_000]
      ] as const) {
        try {
          await this.workers.get(name)?.shutdown(budget);
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length)
        throw new AggregateError(failures, "Utility exit failed.");
    })();
    return this.shutdownPromise;
  }

  async restartWorker(name: UtilityWorkerName, reason: string): Promise<void> {
    const worker = this.workers.get(name);
    if (!worker || this.shuttingDown) return;
    this.restartReasons.set(name, reason);
    await worker.restart(() => !this.shuttingDown);
  }

  private handleInternalCommandRequest(
    source: UtilityWorkerName,
    message: UtilityInternalCommandRequestMessage
  ): void {
    if (source !== "agent" || message.worker !== source) {
      return;
    }

    const sourceWorker = this.workers.get("agent");
    if (!sourceWorker) {
      return;
    }
    if (this.shuttingDown) {
      sourceWorker.sendInternalCommandResult(
        message.target,
        message.requestId,
        message.parentRequestId,
        this.createInternalCommandRejection(
          message.command.id,
          "utility.internal_command_cancelled",
          "Utility supervisor is shutting down."
        )
      );
      return;
    }
    const allowedCommandTypes =
      this.options.internalCommandAllowlist?.[message.target] ?? [];
    if (!allowedCommandTypes.includes(message.command.type)) {
      sourceWorker.sendInternalCommandResult(
        message.target,
        message.requestId,
        message.parentRequestId,
        this.createInternalCommandRejection(
          message.command.id,
          "utility.internal_command_not_allowed",
          `${message.command.type} is not allowed for the ${message.target} utility bridge.`
        )
      );
      return;
    }
    const authorization = this.authorizeInternalCommand({
      source,
      target: message.target,
      message
    });
    if (!authorization.authorized) {
      sourceWorker.sendInternalCommandResult(
        message.target,
        message.requestId,
        message.parentRequestId,
        this.createInternalCommandRejection(
          message.command.id,
          "utility.internal_command_unauthorized",
          authorization.message ??
            "The internal utility command is not authorized for the active run.",
          authorization.code
            ? { authorizationCode: authorization.code }
            : undefined
        )
      );
      return;
    }
    if (this.pendingInternalCommands.has(message.requestId)) {
      return;
    }
    if (this.pendingInternalCommands.size >= MAX_PENDING_INTERNAL_COMMANDS) {
      sourceWorker.sendInternalCommandResult(
        message.target,
        message.requestId,
        message.parentRequestId,
        this.createInternalCommandRejection(
          message.command.id,
          "utility.internal_command_limit",
          "Too many internal utility commands are pending."
        )
      );
      return;
    }

    const targetWorker = this.workers.get(message.target);
    if (!targetWorker) {
      sourceWorker.sendInternalCommandResult(
        message.target,
        message.requestId,
        message.parentRequestId,
        this.createInternalCommandRejection(
          message.command.id,
          "utility.internal_command_unknown_target",
          `Unknown internal utility target: ${message.target}`
        )
      );
      return;
    }

    const targetRequestId = createId(`internal_${message.target}`);
    this.pendingInternalCommands.set(message.requestId, {
      source: "agent",
      target: message.target,
      requestId: message.requestId,
      parentRequestId: message.parentRequestId,
      targetRequestId,
      commandId: message.command.id
    });

    const forward = () =>
      targetWorker.requestCommand(
        message.command,
        message.timeoutMs,
        targetRequestId
      );
    const request = this.options.internalCommandHandle
      ? Promise.resolve()
          .then(() =>
            this.options.internalCommandHandle!({
              source,
              target: message.target,
              message
            })
          )
          .then((handled) => handled ?? forward())
      : forward();
    void request
      .then((result) => {
        this.completeInternalCommand(message.requestId, result);
      })
      .catch((error: unknown) => {
        const timedOut = error instanceof UtilityCommandTimeoutError;
        this.completeInternalCommand(
          message.requestId,
          this.createInternalCommandRejection(
            message.command.id,
            timedOut
              ? "utility.internal_command_timeout"
              : "utility.internal_command_failed",
            timedOut
              ? `${message.target} utility internal command timed out.`
              : error instanceof Error
                ? error.message
                : "Internal utility command failed."
          )
        );
      });
  }

  private completeInternalCommand(
    requestId: string,
    result: CommandResult
  ): void {
    const pending = this.pendingInternalCommands.get(requestId);
    if (!pending) {
      return;
    }
    this.pendingInternalCommands.delete(requestId);
    const correlatedResult =
      result.requestId === pending.commandId
        ? result
        : this.createInternalCommandRejection(
            pending.commandId,
            "utility.internal_command_invalid_result",
            "Internal utility result did not match the requested command."
          );
    this.workers
      .get(pending.source)
      ?.sendInternalCommandResult(
        pending.target,
        pending.requestId,
        pending.parentRequestId,
        correlatedResult
      );
  }

  private handleWorkerExit(worker: UtilityWorkerName, reason: string): void {
    for (const pending of [...this.pendingInternalCommands.values()]) {
      if (pending.source === worker) {
        this.pendingInternalCommands.delete(pending.requestId);
        this.workers
          .get(pending.target)
          ?.cancelCommandRequest(
            pending.targetRequestId,
            new Error(`Internal command source exited: ${reason}`)
          );
        continue;
      }
      if (pending.target === worker) {
        this.pendingInternalCommands.delete(pending.requestId);
        this.workers
          .get(pending.source)
          ?.sendInternalCommandResult(
            pending.target,
            pending.requestId,
            pending.parentRequestId,
            this.createInternalCommandRejection(
              pending.commandId,
              "utility.internal_command_target_exited",
              `${worker} utility exited before completing the internal command.`
            )
          );
      }
    }
  }

  private cancelPendingInternalCommands(code: string, message: string): void {
    for (const pending of [...this.pendingInternalCommands.values()]) {
      this.pendingInternalCommands.delete(pending.requestId);
      this.workers
        .get(pending.target)
        ?.cancelCommandRequest(pending.targetRequestId, new Error(message));
      this.workers
        .get(pending.source)
        ?.sendInternalCommandResult(
          pending.target,
          pending.requestId,
          pending.parentRequestId,
          this.createInternalCommandRejection(pending.commandId, code, message)
        );
    }
  }

  private createInternalCommandRejection(
    commandId: string,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ): CommandResult {
    return rejectedResult(commandId, code, message, details);
  }

  private authorizeInternalCommand(
    context: UtilityInternalCommandAuthorizationContext
  ): {
    authorized: boolean;
    code?: string;
    message?: string;
  } {
    const authorize = this.options.internalCommandAuthorize;
    if (!authorize) {
      return { authorized: true };
    }
    try {
      const decision = authorize(context);
      if (typeof decision === "boolean") {
        return { authorized: decision };
      }
      return decision;
    } catch (error: unknown) {
      return {
        authorized: false,
        code: "authorizer_exception",
        message:
          error instanceof Error
            ? error.message
            : "The internal command authorizer failed."
      };
    }
  }

  private handleUnexpectedExit(
    worker: UtilityWorkerName,
    reason: string
  ): void {
    this.restartReasons.set(worker, reason);
    if (this.shuttingDown) return;
    this.options.onUnexpectedExit(worker, reason);
    if (this.restartTimers.has(worker)) {
      return;
    }
    const timer = setTimeout(() => {
      this.restartTimers.delete(worker);
      if (!this.shuttingDown) {
        this.workers.get(worker)?.start();
      }
    }, 250);
    timer.unref();
    this.restartTimers.set(worker, timer);
  }

  private handleWorkerReady(worker: UtilityWorkerName): void {
    const reason = this.restartReasons.get(worker);
    if (!reason) {
      return;
    }
    this.restartReasons.delete(worker);
    this.options.onWorkerRestarted(worker, reason);
  }
}

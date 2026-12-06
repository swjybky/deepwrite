import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type {
  ExternalRelayOverview,
  ExternalRelaySettingsIntent
} from "@deepwrite/contracts";
import type { ExternalControl } from "../../extras/external-control";
import { ExternalControlError } from "../../extras/external-control/errors";
import {
  readPrivateJson,
  removePrivateStateFile,
  writePrivateJson
} from "../../extras/external-control/control-state-file";
import { createRemoteToolExecutor } from "../../extras/external-relay/handler/executor";
import type { RemoteCallContext } from "../../extras/external-relay/handler/types";
import {
  adoptConnector,
  type PrivateChannel,
  type RestartPermit
} from "../../extras/external-relay/handoff";
import {
  deferred,
  type ToMain,
  type ToConnector,
  type RequestToMain
} from "../../extras/external-relay/ipc";
import type { TunnelState } from "../../extras/external-relay/tunnel/connector";
import {
  pairDevice,
  readConfig,
  relayOrigin,
  requestTicket,
  seal,
  unseal,
  writeConfig,
  type RelayConfig
} from "./binding";

type Overview = ExternalRelayOverview;
type Options = {
  directory: string;
  version: string;
  allowLoopback: boolean;
  externalControl: ExternalControl;
  changed(state: Overview): void;
  rendererReady(): boolean;
  show(): void;
};
const statusMap = {
  connecting: "connecting",
  online: "online",
  retrying: "backoff",
  draining: "draining",
  unpaired: "unauthorized",
  conflict: "conflict",
  incompatible: "incompatible",
  stopped: "disconnected"
} as const;
const denied = () =>
  new ExternalControlError(
    "external.unauthorized",
    "Remote authorization is no longer active."
  );
interface Peer {
  channel: PrivateChannel;
  closed: Promise<void>;
  finish(): void;
}
const encryptedRecord = z.object({ ciphertext: z.string() });
export function createRelayService(options: Options) {
  const configPath = join(options.directory, "settings.json");
  const handoffPath = join(options.directory, "restart.json");
  let config: RelayConfig = { enabled: false };
  let suspendedStop = Promise.resolve();
  let locked = false,
    closing = false,
    paused = false;
  let state: TunnelState = { status: "stopped" };
  let leaseUntil = 0;
  let processRetry: NodeJS.Timeout | undefined;
  let crashBackoff = 1000;
  let peer: Peer | undefined;
  let restart:
    { permit: RestartPermit; prepared(endpoint: string): void } | undefined;
  const pending = new Map<
    string,
    { controller: AbortController; context?: RemoteCallContext }
  >();
  const deliveries = new Map<
    string,
    { context: RemoteCallContext; tool: string; timer: NodeJS.Timeout }
  >();
  const approvals = new Map<
    string,
    { entry: Overview["approvals"][number]; resolve(allow: boolean): void }
  >();
  const closedGrants = new Map<string, () => void>();
  const revoked = new Map<string, number>();
  const localRevoking = new Set<string>();
  const activity: Overview["activity"] = [];
  let revision = 0;
  let serial = Promise.resolve();
  let startup: Promise<void> | undefined;
  function active(ctx: RemoteCallContext) {
    const expiry = Date.parse(ctx.auth.expiresAt);
    if (
      !config.enabled ||
      paused ||
      locked ||
      closing ||
      state.status !== "online" ||
      !peer ||
      (restart && restart.permit.traceId !== ctx.traceId) ||
      ctx.epoch !== state.epoch ||
      ctx.auth.deviceId !== config.binding?.deviceId ||
      ctx.auth.scope !== "mcp:tools" ||
      !Number.isFinite(expiry) ||
      !(Math.min(expiry, ctx.deadline) > Date.now()) ||
      performance.now() >= leaseUntil ||
      localRevoking.has(ctx.auth.grantId) ||
      ctx.auth.grantVersion <= (revoked.get(ctx.auth.grantId) ?? 0)
    )
      throw denied();
  }
  function abortWhere(match: (context: RemoteCallContext) => boolean) {
    for (const p of pending.values())
      if (p.context && match(p.context)) p.controller.abort();
  }
  function publish() {
    const current = ++revision;
    void overview()
      .then((value) => {
        if (current === revision) options.changed(value);
      })
      .catch(() => undefined);
  }
  const executor = createRemoteToolExecutor({
    directory: options.directory,
    externalControl: options.externalControl,
    check: active,
    serviceId: () => config.binding?.origin ?? "",
    async confirm(intent, signal) {
      active(intent.context);
      if (signal.aborted || approvals.size >= 12) return false;
      const nonce = randomUUID();
      const entry: Overview["approvals"][number] = {
        nonce,
        kind: intent.kind,
        subjectId: intent.context.auth.subjectId,
        grantId: intent.context.auth.grantId,
        tool: intent.tool,
        ...(intent.kind === "operation"
          ? {
              force: intent.force,
              permanentDelete:
                intent.tool === "manage_catalog_structure" &&
                intent.targets.confirmDelete === "true" &&
                ["plot", "character"].includes(intent.targets.domain ?? ""),
              sharedStructure:
                intent.targets.scope === "all short and script works",
              target: JSON.stringify({
                ...intent.targets,
                ...(intent.action ? { action: intent.action } : {}),
                ...(intent.force ? { force: true } : {})
              }).slice(0, 4096)
            }
          : {}),
        expiresAt: new Date(
          Math.min(
            Date.now() + 40_000,
            intent.context.deadline,
            Date.parse(intent.context.auth.expiresAt)
          )
        ).toISOString(),
        grantExpiresAt: intent.context.auth.expiresAt
      };
      return new Promise<boolean>((resolve) => {
        const settle = (allow: boolean) => {
          clearTimeout(timer);
          approvals.delete(nonce);
          signal.removeEventListener("abort", abort);
          resolve(allow);
          publish();
        };
        const abort = () => settle(false);
        const timer = setTimeout(
          abort,
          Math.max(1, Date.parse(entry.expiresAt) - Date.now())
        );
        approvals.set(nonce, { entry, resolve: settle });
        signal.addEventListener("abort", abort, { once: true });
        publish();
        options.show();
      });
    },
    onActivity(entry) {
      activity.unshift(entry);
      activity.splice(50);
      publish();
    },
    async beforeRestart(ctx, _args, signal) {
      active(ctx);
      if (restart || !peer) throw denied();
      const permit: RestartPermit = {
        secret: randomBytes(32).toString("hex"),
        deviceId: ctx.auth.deviceId,
        traceId: ctx.traceId,
        grantId: ctx.auth.grantId,
        grantVersion: ctx.auth.grantVersion,
        epoch: ctx.epoch,
        deadline: Math.min(
          ctx.deadline,
          Date.parse(ctx.auth.expiresAt),
          Date.now() + 120_000
        ),
        previousPid: process.pid
      };
      const { promise, resolve } = deferred<string>();
      restart = { permit, prepared: resolve };
      abortWhere((context) => context.traceId !== ctx.traceId);
      try {
        transmit(peer, { kind: "prepare", permit });
        const endpoint = await bounded(promise, 2000);
        active(ctx);
        signal.throwIfAborted();
        await writePrivateJson(handoffPath, {
          ciphertext: seal(
            JSON.stringify({ permit, endpoint, origin: config.binding?.origin })
          )
        });
        active(ctx);
        signal.throwIfAborted();
      } catch (e) {
        cancelRestart();
        throw e;
      }
    }
  });
  async function overview(): Promise<Overview> {
    const binding = config.binding;
    const [clients, runs] = await Promise.all([
      config.enabled ? executor.list() : [],
      executor.runs()
    ]);
    return {
      enabled: config.enabled,
      paired: !!binding,
      status: !config.enabled
        ? "disabled"
        : !binding
          ? "unpaired"
          : statusMap[state.status],
      serviceUrl: binding?.origin ?? "",
      deviceId: binding?.deviceId ?? "",
      ...(binding ? { deviceName: hostname(), keySuffix: binding.suffix } : {}),
      ...(state.keyExpiresAt ? { keyExpiresAt: state.keyExpiresAt } : {}),
      ...(state.lastHeartbeatAt
        ? { heartbeatAt: new Date(state.lastHeartbeatAt).toISOString() }
        : {}),
      ...(state.retryAt
        ? { retryAt: new Date(state.retryAt).toISOString() }
        : {}),
      approvals: Array.from(approvals.values(), (a) => a.entry),
      clients: clients.map(({ grantId, subjectId }) => ({
        grantId,
        subjectId
      })),
      activity: [...activity],
      runs
    };
  }
  function transmit(target: Peer, message: ToConnector) {
    target.channel.send(message);
  }
  function cancelRestart() {
    if (!restart) return;
    restart = undefined;
    if (peer) transmit(peer, { kind: "cancelRestart" });
    void removePrivateStateFile(handoffPath).catch(() => undefined);
  }
  function closeDelivery(traceId: string, unknown: boolean) {
    const entry = deliveries.get(traceId);
    if (!entry) return;
    clearTimeout(entry.timer);
    deliveries.delete(traceId);
    if (unknown)
      void executor
        .transportLost(entry.context, entry.tool)
        .catch(() => undefined);
  }
  function loseDeliveries() {
    for (const traceId of deliveries.keys()) closeDelivery(traceId, true);
  }
  async function dispatch(request: RequestToMain, controller: AbortController) {
    if (request.kind === "ticket") {
      if (!config.enabled || paused || locked || closing || !config.binding)
        throw denied();
      return requestTicket(config.binding, controller.signal);
    }
    if (request.kind === "revoke") {
      const f = request.frame;
      if (f.epoch !== state.epoch) throw denied();
      if (f.grantId) {
        const id = f.grantId;
        revoked.set(id, Math.max(revoked.get(id) ?? 0, f.version));
        abortWhere(
          (c) => c.auth.grantId === id && c.auth.grantVersion <= f.version
        );
        if (
          restart?.permit.grantId === id &&
          restart.permit.grantVersion <= f.version
        )
          cancelRestart();
        await executor.revoke(id, f.version);
      } else {
        abortWhere(() => true);
        cancelRestart();
        await executor.forget();
      }
      publish();
      return;
    }
    active(request.context);
    const deadline = AbortSignal.timeout(
      Math.max(
        1,
        Math.min(120_000, Math.ceil(request.context.deadline - Date.now()))
      )
    );
    const signal = AbortSignal.any([controller.signal, deadline]);
    if (request.kind === "authorize")
      return executor.authorize(request.context, signal);
    const traceId = request.context.traceId;
    deliveries.set(traceId, {
      context: request.context,
      tool: request.tool,
      timer: setTimeout(
        () => closeDelivery(traceId, true),
        Math.max(1, Math.min(120000, request.context.deadline - Date.now()))
      )
    });
    try {
      return await executor.invoke(
        request.context,
        request.tool,
        request.args,
        signal
      );
    } catch (e) {
      if (restart?.permit.traceId === request.context.traceId) cancelRestart();
      throw e;
    }
  }
  function receive(source: Peer, message: ToMain) {
    if (source !== peer) return;
    switch (message.kind) {
      case "state": {
        if (state.epoch && state.epoch !== message.state.epoch) {
          abortWhere(() => true);
          revoked.clear();
          cancelRestart();
        }
        state = message.state;
        if (state.status === "online") crashBackoff = 1000;
        leaseUntil =
          performance.now() +
          Math.max(0, (state.leaseExpiresAt ?? 0) - Date.now());
        publish();
        break;
      }
      case "streamClosed":
        closeDelivery(message.traceId, message.outcome === "unknown");
        break;
      case "cancel":
        pending.get(message.id)?.controller.abort();
        break;
      case "prepared":
        if (restart?.permit.traceId === message.traceId)
          restart.prepared(message.endpoint);
        break;
      case "closedGrant":
        closedGrants.get(message.id)?.();
        break;
      case "request": {
        const { id, request } = message;
        const controller = new AbortController();
        pending.set(id, {
          controller,
          ...("context" in request ? { context: request.context } : {})
        });
        const reply = (msg: ToConnector) => {
          if (peer === source) transmit(source, msg);
        };
        void dispatch(request, controller)
          .then(
            (value) => reply({ kind: "reply", id, value }),
            (e) => {
              const error =
                e instanceof ExternalControlError
                  ? { code: e.code, message: e.message }
                  : {
                      code: "external.not_ready" as const,
                      message:
                        e instanceof Error && e.message === "invalid_device_key"
                          ? "invalid_device_key"
                          : "Remote request unavailable."
                    };
              reply({ kind: "reply", id, error });
            }
          )
          .catch(() => undefined)
          .finally(() => {
            pending.delete(id);
            publish();
          });
        break;
      }
    }
  }
  function createPeer(channel: PrivateChannel) {
    const d = deferred<void>();
    const source: Peer = {
      channel,
      closed: d.promise,
      finish() {
        d.resolve();
        if (peer !== source) return;
        peer = undefined;
        cancelRestart();
        state = { status: "stopped" };
        leaseUntil = 0;
        loseDeliveries();
        abortWhere(() => true);
        revoked.clear();
        if (
          config.enabled &&
          config.binding &&
          !closing &&
          !paused &&
          !locked
        ) {
          const wait = Math.floor(Math.random() * crashBackoff);
          crashBackoff = Math.min(crashBackoff * 2, 60_000);
          state = { status: "retrying", retryAt: Date.now() + wait };
          processRetry = setTimeout(() => {
            processRetry = undefined;
            launch();
          }, wait);
        }
        publish();
      }
    };
    peer = source;
    return source;
  }
  function launch() {
    if (
      peer ||
      locked ||
      paused ||
      closing ||
      !config.enabled ||
      !config.binding
    )
      return;
    const origin = relayOrigin(config.binding.origin, options.allowLoopback);
    const entry = fileURLToPath(
      new URL("./extras/external-relay/connector-entry.js", import.meta.url)
    );
    const child = fork(entry, [], {
      execPath: process.execPath,
      execArgv: [],
      detached: true,
      serialization: "advanced",
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        ...(process.env.SystemRoot
          ? { SystemRoot: process.env.SystemRoot }
          : {}),
        ...(options.allowLoopback && process.env.NODE_EXTRA_CA_CERTS
          ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS }
          : {})
      },
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    const source = createPeer({
      send: (value) => {
        if (child.connected) child.send(value as ToConnector, () => {});
      },
      close: () => {
        if (child.connected) child.disconnect();
      }
    });
    child.once("exit", source.finish);
    child.once("error", source.finish);
    child.on("message", (msg: ToMain) => receive(source, msg));
    child.unref();
    state = { status: "connecting" };
    transmit(source, {
      kind: "start",
      origin,
      deviceId: config.binding.deviceId,
      desktopVersion: options.version
    });
    publish();
  }
  async function stop(graceMs = 0) {
    clearTimeout(processRetry);
    processRetry = undefined;
    cancelRestart();
    loseDeliveries();
    const source = peer;
    abortWhere(() => true);
    for (const p of approvals.values()) p.resolve(false);
    state = { status: "stopped" };
    leaseUntil = 0;
    revoked.clear();
    peer = undefined;
    if (source) {
      try {
        transmit(source, { kind: "stop", graceMs });
        await bounded(source.closed, graceMs + 1500);
      } catch {
        /* Closing private IPC also stops the connector. */
      }
      source.channel.close();
    }
    publish();
  }
  async function initialize() {
    config = await readConfig(configPath);
    activity.push(...(await executor.recentActivity()));
    const record = await readPrivateJson(handoffPath, encryptedRecord);
    if (record) {
      await removePrivateStateFile(handoffPath);
      if (config.enabled && config.binding && !locked && !closing)
        try {
          const { permit, endpoint, origin } = JSON.parse(
            unseal(record.ciphertext)
          ) as { permit: RestartPermit; endpoint: string; origin: string };
          if (
            permit.deviceId !== config.binding.deviceId ||
            origin !== config.binding.origin
          )
            throw denied();
          let source: Peer | undefined;
          await adoptConnector(permit, endpoint, {
            attach(channel) {
              source = createPeer(channel);
            },
            receive(raw) {
              if (source) receive(source, raw as ToMain);
            },
            disconnected() {
              source?.finish();
            }
          });
          if (!source) throw denied();
          while (
            peer === source &&
            !options.rendererReady() &&
            Date.now() + 250 < permit.deadline
          )
            await delay(100);
          if (peer === source)
            transmit(source, {
              kind: "successor",
              traceId: permit.traceId,
              pid: process.pid,
              rendererReady: options.rendererReady(),
              appVersion: options.version
            });
        } catch {
          /* An expired handoff cannot establish the outcome of the old call. */
        }
    }
    launch();
  }
  const start = () => (startup ??= initialize());
  async function apply(intent: ExternalRelaySettingsIntent) {
    switch (intent.action) {
      case "overview":
        break;
      case "enable": {
        if (!intent.enabled) {
          paused = true;
          await stop();
          await executor.forget();
        }
        const next = { ...config, enabled: intent.enabled };
        await writeConfig(configPath, next);
        config = next;
        paused = false;
        launch();
        break;
      }
      case "pair": {
        if (!config.enabled) throw denied();
        const binding = await pairDevice(
          intent.serviceUrl,
          intent.deviceId,
          intent.credential,
          options.allowLoopback
        );
        paused = true;
        await stop();
        await executor.forget();
        const next = { enabled: true, binding };
        await writeConfig(configPath, next);
        config = next;
        paused = false;
        launch();
        break;
      }
      case "disconnect":
        paused = true;
        await stop();
        break;
      case "reconnect":
        paused = true;
        await stop();
        paused = false;
        launch();
        break;
      case "forget":
        paused = true;
        await stop();
        await executor.forget();
        await writeConfig(configPath, { enabled: false });
        config = { enabled: false };
        break;
      case "decide":
        approvals
          .get(intent.nonce)
          ?.resolve(intent.allow && !locked && !closing);
        break;
      case "revoke": {
        localRevoking.add(intent.grantId);
        if (restart?.permit.grantId === intent.grantId) cancelRestart();
        try {
          abortWhere((c) => c.auth.grantId === intent.grantId);
          await executor.forget(intent.grantId);
          if (peer) {
            const id = randomUUID(),
              d = deferred<void>();
            closedGrants.set(id, d.resolve);
            try {
              transmit(peer, {
                kind: "closeGrant",
                grantId: intent.grantId,
                id
              });
              await bounded(d.promise, 2000);
            } catch {
              await stop();
              launch();
            } finally {
              closedGrants.delete(id);
            }
          }
        } finally {
          localRevoking.delete(intent.grantId);
        }
        break;
      }
      case "transferRun":
        await executor.transferRun(intent.runId, intent.grantId);
        break;
      case "stopRun":
        await executor.stopRun(intent.runId);
        break;
    }
  }
  return {
    start,
    async settings(intent: ExternalRelaySettingsIntent) {
      await start();
      const step = serial.then(() => apply(intent));
      serial = step.catch(() => undefined);
      await step;
      publish();
      return overview();
    },
    cancelRestart,
    suspend() {
      if (locked) return;
      locked = true;
      suspendedStop = stop().catch(() => undefined);
    },
    resume() {
      locked = false;
      void suspendedStop.then(launch);
    },
    async shutdown(controlled: boolean) {
      closing = true;
      if (
        controlled &&
        peer &&
        restart &&
        Date.now() < restart.permit.deadline
      ) {
        transmit(peer, { kind: "detach", traceId: restart.permit.traceId });
        peer.channel.close();
        peer = undefined;
        return;
      }
      await stop(600);
    }
  };
}
async function bounded<T>(promise: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

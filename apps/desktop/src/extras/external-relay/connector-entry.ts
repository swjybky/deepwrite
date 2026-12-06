import { randomUUID } from "node:crypto";
import { ExternalControlError } from "../external-control/errors";
import { createRemoteMcpHandler } from "./handler";
import {
  listenForSuccessor,
  type PrivateChannel,
  type RestartPermit
} from "./handoff";
import {
  deferred,
  type RequestToMain,
  type ToConnector,
  type ToMain
} from "./ipc";
import { startRelayConnector, type TunnelState } from "./tunnel/connector";

let peer: PrivateChannel | undefined = {
  send: (value) => process.send?.(value as ToMain),
  close: () => {
    if (process.connected) process.disconnect?.();
  }
};
const pending = new Map<
  string,
  { resolve(value: unknown): void; reject(error: Error): void }
>();
let connector: ReturnType<typeof startRelayConnector> | undefined;
let handler: ReturnType<typeof createRemoteMcpHandler> | undefined;
let state: TunnelState = { status: "connecting" };
interface PendingHandoff {
  permit: RestartPermit;
  listener?: Awaited<ReturnType<typeof listenForSuccessor>>;
  detached: boolean;
  timer: NodeJS.Timeout;
  ready: Promise<ToConnector & { kind: "successor" }>;
  complete(v: ToConnector & { kind: "successor" }): void;
  fail(e: Error): void;
}
let handoff: PendingHandoff | undefined;
const unavailable = () =>
  new ExternalControlError(
    "external.app_unavailable",
    "Desktop connection unavailable."
  );
function send(message: ToMain) {
  if (!peer) throw unavailable();
  peer.send(message);
}
function request(
  request: RequestToMain,
  signal: AbortSignal
): Promise<unknown> {
  signal.throwIfAborted();
  if (!peer) return Promise.reject(unavailable());
  const id = randomUUID();
  const cancel = () => {
    pending.get(id)?.reject(unavailable());
    if (peer) send({ kind: "cancel", id });
  };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    signal.addEventListener("abort", cancel, { once: true });
    send({ kind: "request", id, request });
  }).finally(() => {
    pending.delete(id);
    signal.removeEventListener("abort", cancel);
  });
}
function discardPermit() {
  const current = handoff;
  handoff = undefined;
  if (current) {
    clearTimeout(current.timer);
    current.listener?.close();
    current.fail(unavailable());
  }
}
async function stop(graceMs = 0) {
  discardPermit();
  for (const p of pending.values()) p.reject(unavailable());
  try {
    await connector?.stop(graceMs);
  } finally {
    process.exit(0);
  }
}
function disconnected() {
  peer = undefined;
  for (const p of pending.values()) p.reject(unavailable());
  if (!handoff?.detached) void stop();
}
async function receive(message: ToConnector) {
  switch (message.kind) {
    case "start": {
      if (connector) return;
      const mcp = createRemoteMcpHandler({
        version: message.desktopVersion,
        async authorize(context, signal) {
          await request({ kind: "authorize", context }, signal);
        },
        async invoke(context, tool, args, signal) {
          const value = await request(
            { kind: "invoke", context, tool, args },
            signal
          );
          if (
            tool !== "restart_app" ||
            args.waitForReady === false ||
            !handoff ||
            handoff.permit.traceId !== context.traceId
          )
            return value;
          const { pid, rendererReady, appVersion } = await handoff.ready;
          return {
            ...(typeof value === "object" ? value : {}),
            restarted: true,
            restarting: false,
            pid,
            rendererReady,
            appVersion
          };
        }
      });
      handler = mcp;
      connector = startRelayConnector({
        ...message,
        async getTicket(signal) {
          const t = await request({ kind: "ticket" }, signal);
          if (typeof t !== "string") throw unavailable();
          return t;
        },
        async handle(req, ctx) {
          if (handoff) return new Response(null, { status: 503 });
          return mcp.handle(req, {
            auth: ctx.auth,
            epoch: ctx.epoch,
            traceId: ctx.traceId,
            deadline: ctx.deadline
          });
        },
        onStreamClosed(ctx, outcome) {
          if (peer)
            send({ kind: "streamClosed", traceId: ctx.traceId, outcome });
        },
        onState(next) {
          state = next;
          if (peer) send({ kind: "state", state });
        },
        onEpochEnd(epoch) {
          void mcp.closeEpoch(epoch);
          if (handoff?.permit.epoch === epoch) void stop();
        },
        async onRevoke(frame) {
          if (handoff && !peer) {
            void stop();
            throw unavailable();
          }
          if (frame.grantId)
            await mcp.revoke(frame.epoch, frame.grantId, frame.version);
          await request({ kind: "revoke", frame }, AbortSignal.timeout(4000));
        }
      });
      break;
    }
    case "reply": {
      const p = pending.get(message.id);
      if (message.error)
        p?.reject(
          new ExternalControlError(message.error.code, message.error.message)
        );
      else p?.resolve(message.value);
      break;
    }
    case "closeGrant": {
      if (state.epoch)
        await handler?.revoke(
          state.epoch,
          message.grantId,
          Number.MAX_SAFE_INTEGER
        );
      send({ kind: "closedGrant", id: message.id });
      break;
    }
    case "prepare": {
      if (
        handoff ||
        !peer ||
        !state.epoch ||
        message.permit.epoch !== state.epoch ||
        Date.now() >= message.permit.deadline
      )
        throw unavailable();
      const permit = message.permit;
      const ready = deferred<ToConnector & { kind: "successor" }>();
      void ready.promise.catch(() => undefined);
      const current: PendingHandoff = {
        permit,
        detached: false,
        ready: ready.promise,
        complete: ready.resolve,
        fail: ready.reject,
        timer: setTimeout(
          () => {
            if (current.detached) void stop();
            else discardPermit();
          },
          Math.max(1, permit.deadline - Date.now())
        )
      };
      handoff = current;
      const listener = await listenForSuccessor(permit, {
        attach(channel) {
          if (!current.detached || handoff !== current) {
            channel.close();
            return;
          }
          peer = channel;
          send({ kind: "state", state });
        },
        receive(value) {
          void receive(value as ToConnector).catch(() => stop());
        },
        disconnected
      });
      if (handoff !== current) {
        listener.close();
        return;
      }
      current.listener = listener;
      send({
        kind: "prepared",
        traceId: permit.traceId,
        endpoint: listener.endpoint
      });
      break;
    }
    case "detach":
      if (handoff?.permit.traceId === message.traceId && handoff.listener)
        handoff.detached = true;
      break;
    case "successor":
      if (
        !handoff?.detached ||
        handoff.permit.traceId !== message.traceId ||
        message.pid === handoff.permit.previousPid ||
        Date.now() >= handoff.permit.deadline
      )
        throw unavailable();
      handoff.complete(message);
      discardPermit();
      break;
    case "cancelRestart":
      discardPermit();
      break;
    case "stop":
      await stop(message.graceMs);
      break;
  }
}
process.on("message", (message: ToConnector) => {
  void receive(message).catch(() => stop());
});
process.once("disconnect", disconnected);
process.on("error", () => void stop());

import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { startRelayConnector, type ConnectorOptions } from "./connector";
import {
  decodeFrame,
  encodeFrame,
  SUBPROTOCOL,
  type HeaderOf,
  type TunnelHeader
} from "./frame";

const deviceId = "2294c973-438e-4b19-84f5-eb4e05e95151";
const epoch = "epoch-A";
function request(streamId = "request-A"): HeaderOf<"OPEN"> {
  return {
    v: 1,
    type: "OPEN",
    epoch,
    streamId,
    method: "POST",
    traceId: "trace",
    timeoutMs: 10000,
    headers: { "content-type": "application/json" },
    auth: {
      tenantId: "tenant",
      deviceId,
      subjectId: "subject",
      grantId: "grant",
      grantVersion: 1,
      scope: "mcp:tools",
      expiresAt: new Date(Date.now() + 60000).toISOString()
    }
  };
}
function registered(
  routeEpoch: string,
  windowBytes: number
): HeaderOf<"REGISTERED"> {
  return {
    v: 1,
    type: "REGISTERED",
    epoch: routeEpoch,
    serverTime: new Date().toISOString(),
    keyExpiresAt: new Date(Date.now() + 120000).toISOString(),
    keyVersion: 1,
    heartbeatMs: 15000,
    leaseMs: 45000,
    windowBytes,
    maxStreams: 16
  };
}
async function accept(
  server: WebSocketServer,
  routeEpoch: string,
  windowBytes: number
) {
  const [ws, upgrade] = (await once(server, "connection")) as [
    WebSocket,
    { headers: Record<string, string> }
  ];
  expect(ws.protocol).toBe(SUBPROTOCOL);
  expect(upgrade.headers.authorization).toMatch(/^Bearer test-ticket/);
  expect(ws.extensions).toBe("");
  const frames: ReturnType<typeof decodeFrame>[] = [];
  let wake: (() => void) | undefined;
  ws.on("message", (data) => {
    if (!Buffer.isBuffer(data)) throw Error("Expected binary frame");
    frames.push(decodeFrame(data));
    wake?.();
  });
  const next = async () => {
    while (!frames.length)
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    return frames.shift()!;
  };
  const send = (frame: TunnelHeader, body?: Uint8Array) =>
    ws.send(encodeFrame(frame, body));
  expect((await next()).header.type).toBe("REGISTER");
  send(registered(routeEpoch, windowBytes));
  return { ws, next, send };
}

type Relay = Awaited<ReturnType<typeof accept>>;
async function withRelay(
  options: Partial<ConnectorOptions>,
  go: (
    relay: Relay & {
      reconnect(epoch: string): Promise<Relay>;
      stop(grace?: number): Promise<void>;
    }
  ) => Promise<void>,
  windowBytes = 8
) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing local test address");
  const accepted = accept(server, epoch, windowBytes);
  const connector = startRelayConnector({
    origin: "http://127.0.0.1:" + address.port,
    deviceId,
    desktopVersion: "test",
    getTicket: async () => "test-ticket",
    onState() {},
    onEpochEnd() {},
    async onRevoke() {},
    async handle() {
      return new Response(null);
    },
    ...options
  });
  try {
    await go({
      ...(await accepted),
      reconnect: (epoch) => accept(server, epoch, windowBytes),
      stop: connector.stop
    });
  } finally {
    await connector.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it("stages a split UTF-8 request until END and responds within the byte window while control frames pass", async () => {
  const onStreamClosed = vi.fn();
  const response = Buffer.from("作品：中文\n\n");
  const handle = vi.fn(async (req: Request) => {
    expect(await req.text()).toBe("中文");
    return new Response(response, {
      headers: { "content-type": "text/event-stream" }
    });
  });
  await withRelay({ handle, onStreamClosed }, async ({ send, next }) => {
    const { streamId } = request();
    const common = { v: 1 as const, epoch, streamId };
    const input = Buffer.from("中文");
    send(request());
    send({ ...common, type: "DATA", seq: 0 }, input.subarray(0, 2));
    expect((await next()).header).toMatchObject({
      type: "WINDOW",
      creditBytes: 2
    });
    send({ ...common, type: "DATA", seq: 1 }, input.subarray(2));
    expect((await next()).header).toMatchObject({
      type: "WINDOW",
      creditBytes: 4
    });
    expect(handle).not.toHaveBeenCalled();
    send({ ...common, type: "END", nextSeq: 2 });
    expect((await next()).header).toMatchObject({ type: "HEAD", status: 200 });
    const first = await next();
    expect(first.body).toEqual(response.subarray(0, 8));
    send({ v: 1, type: "PING", epoch, nonce: "heartbeat" });
    expect((await next()).header).toMatchObject({
      type: "PONG",
      nonce: "heartbeat"
    });
    const parts = [first.body];
    while (Buffer.concat(parts).length < response.length) {
      send({
        ...common,
        type: "WINDOW",
        direction: "response",
        creditBytes: parts.at(-1)!.length
      });
      parts.push((await next()).body);
    }
    expect((await next()).header).toMatchObject({
      type: "END",
      nextSeq: parts.length
    });
    expect(Buffer.concat(parts)).toEqual(response);
    expect(onStreamClosed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ epoch, streamId, traceId: "trace" }),
      "returned"
    );
  });
});

it("revocation aborts admitted work, fences older OPENs and acknowledges only after Main releases its gate", async () => {
  let unblock: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const onRevoke = vi.fn(async () => blocked);
  let signal: AbortSignal | undefined;
  const handle = vi.fn(async (req: Request) => {
    signal = req.signal;
    await new Promise<void>((resolve) =>
      req.signal.addEventListener("abort", () => resolve(), { once: true })
    );
    return new Response(null);
  });
  await withRelay({ handle, onRevoke }, async ({ send, next }) => {
    const open = request();
    send(open);
    send({ v: 1, type: "END", nextSeq: 0, epoch, streamId: open.streamId });
    send({ v: 1, type: "PING", epoch, nonce: "dispatched" });
    expect((await next()).header.type).toBe("PONG");
    expect(handle).toHaveBeenCalledTimes(1);
    send({
      v: 1,
      type: "REVOKE",
      epoch,
      grantId: "grant",
      version: 1,
      reason: "rotate",
      traceId: "rev"
    });
    send(request("late"));
    expect((await next()).header).toMatchObject({
      type: "RESET",
      code: "REVOKED",
      phase: "not_dispatched",
      streamId: "late"
    });
    expect(onRevoke).toHaveBeenCalledTimes(1);
    expect(signal?.aborted).toBe(true);
    unblock();
    expect((await next()).header).toMatchObject({
      type: "REVOKED",
      epoch,
      version: 1,
      targetId: "grant",
      traceId: "rev"
    });
  });
});

it("detaches a vanished HTTP writer without cancelling its admitted call and fences a foreign epoch", async () => {
  let complete: () => void = () => {};
  let signal: AbortSignal | undefined;
  const handle = vi.fn(async (req: Request) => {
    signal = req.signal;
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
    return Response.json({});
  });
  const onEpochEnd = vi.fn();
  const onStreamClosed = vi.fn();
  await withRelay(
    { handle, onEpochEnd, onStreamClosed },
    async ({ ws, send, next }) => {
      const open = request();
      send(open);
      send({ v: 1, type: "END", epoch, streamId: open.streamId, nextSeq: 0 });
      send({
        v: 1,
        type: "RESET",
        epoch,
        streamId: open.streamId,
        traceId: open.traceId,
        phase: "outcome_unknown",
        code: "CLIENT_GONE"
      });
      send({ v: 1, type: "PING", epoch, nonce: "detached" });
      expect((await next()).header.type).toBe("PONG");
      expect(signal?.aborted).toBe(false);
      expect(onStreamClosed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ epoch, streamId: open.streamId }),
        "unknown"
      );
      complete();
      await delay(0);
      send({ v: 1, type: "PING", epoch, nonce: "no-writer" });
      expect((await next()).header).toMatchObject({
        type: "PONG",
        nonce: "no-writer"
      });
      const closed = once(ws, "close");
      send({ ...request("old"), epoch: "previous" });
      await closed;
      expect(onEpochEnd).toHaveBeenCalledWith(epoch);
      expect(onStreamClosed).toHaveBeenCalledTimes(1);
      expect(handle).toHaveBeenCalledTimes(1);
    }
  );
});

it("reconnects with a new ticket without replaying the call whose reply was lost", async () => {
  const getTicket = vi.fn(
    async () => "test-ticket-" + getTicket.mock.calls.length
  );
  let calls = 0;
  const onEpochEnd = vi.fn();
  const onStreamClosed = vi.fn();
  const handle = vi.fn(async () => {
    calls++;
    return new Response(Buffer.alloc(64, 1));
  });
  await withRelay(
    { getTicket, onEpochEnd, handle, onStreamClosed },
    async ({ send, next, ws, reconnect }) => {
      send(request());
      send({
        v: 1,
        type: "END",
        epoch,
        streamId: request().streamId,
        nextSeq: 0
      });
      expect((await next()).header.type).toBe("HEAD");
      expect((await next()).header.type).toBe("DATA");
      const resumed = reconnect("epoch-B");
      ws.terminate();
      const fresh = await resumed;
      fresh.send({ v: 1, type: "PING", epoch: "epoch-B", nonce: "fresh" });
      expect((await fresh.next()).header).toMatchObject({
        type: "PONG",
        epoch: "epoch-B",
        nonce: "fresh"
      });
      expect(getTicket).toHaveBeenCalledTimes(2);
      expect(onEpochEnd).toHaveBeenCalledExactlyOnceWith(epoch);
      expect(onStreamClosed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          epoch,
          streamId: request().streamId,
          traceId: "trace"
        }),
        "unknown"
      );
      expect(calls).toBe(1);
      fresh.send({ ...request("second"), epoch: "epoch-B" });
      const closed = once(fresh.ws, "close");
      fresh.send({ v: 1, type: "END", epoch, streamId: "second", nextSeq: 0 });
      await closed;
      expect(calls).toBe(1);
      expect(onStreamClosed).toHaveBeenCalledTimes(1);
    }
  );
});

it("keeps retrying after a conflict and only reports another computer once an old lease must be over", async () => {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const states: string[] = [];
  const now = Date.now;
  const clock = vi.spyOn(Date, "now");
  const jitter = vi.spyOn(Math, "random").mockReturnValue(0);
  let attempts = 0;
  server.on("connection", (ws) => {
    const attempt = ++attempts;
    // The second refusal arrives after any lease from before the first is over.
    if (attempt === 2) clock.mockImplementation(() => now() + 46_000);
    if (attempt === 3) clock.mockImplementation(now);
    ws.once("message", () =>
      ws.send(
        encodeFrame(
          attempt < 3
            ? { v: 1, type: "GOAWAY", reason: "conflict" }
            : registered("epoch-after-conflict", 8)
        )
      )
    );
  });
  const connector = startRelayConnector({
    origin: "http://127.0.0.1:" + port,
    deviceId,
    desktopVersion: "test",
    getTicket: async () => "test-ticket",
    onState: ({ status }) => states.push(status),
    onEpochEnd() {},
    async onRevoke() {},
    handle: async () => new Response(null)
  });
  try {
    await vi.waitFor(() => expect(states.at(-1)).toBe("online"));
    expect(states).toEqual([
      "connecting",
      "retrying",
      "connecting",
      "conflict",
      "connecting",
      "online"
    ]);
  } finally {
    clock.mockRestore();
    jitter.mockRestore();
    await connector.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("returns pooled byte budget and a grant slot after resetting a slow reader", async () => {
  const large = new Uint8Array(24 << 20);
  const handle = vi.fn(async () => new Response(large));
  await withRelay({ handle }, async ({ send, next, stop }) => {
    const start = (id: string) => {
      send(request(id));
      send({ v: 1, type: "END", epoch, streamId: id, nextSeq: 0 });
    };
    start("slow");
    expect((await next()).header).toMatchObject({
      type: "HEAD",
      streamId: "slow"
    });
    expect((await next()).body.byteLength).toBe(8);
    start("over-budget");
    expect((await next()).header.type).toBe("HEAD");
    expect((await next()).header).toMatchObject({
      type: "RESET",
      streamId: "over-budget",
      code: "OVER_CAPACITY"
    });
    send({
      v: 1,
      type: "RESET",
      epoch,
      streamId: "slow",
      traceId: "trace",
      code: "TIMEOUT",
      phase: "outcome_unknown"
    });
    start("recovered");
    expect((await next()).header).toMatchObject({
      type: "HEAD",
      streamId: "recovered"
    });
    expect((await next()).body.byteLength).toBe(8);
    const stopping = stop(25);
    expect((await next()).header).toMatchObject({ type: "DRAIN", graceMs: 25 });
    await stopping;
    expect(handle).toHaveBeenCalledTimes(3);
  });
});

it("limits ordinary calls and checks the reserved slot's parsed RPC before dispatch", async () => {
  const onStreamClosed = vi.fn();
  const handle = vi.fn(async () => new Response(null, { status: 202 }));
  await withRelay(
    { handle, onStreamClosed },
    async ({ send, next }) => {
      for (let i = 0; i < 4; i++) send(request("partial-" + i));
      send(request("fifth"));
      expect((await next()).header).toMatchObject({
        type: "RESET",
        streamId: "fifth",
        code: "OVER_CAPACITY"
      });
      for (const [name, expected] of [
        ["stop_agent", 429],
        ["stop_agent_run", 202]
      ] as const) {
        const open = { ...request(name), reserved: true };
        send(open);
        const body = Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: { runId: "abc" } }
          })
        );
        send({ v: 1, type: "DATA", epoch, streamId: name, seq: 0 }, body);
        expect((await next()).header).toMatchObject({
          type: "WINDOW",
          streamId: name
        });
        send({ v: 1, type: "END", epoch, streamId: name, nextSeq: 1 });
        expect((await next()).header).toMatchObject({
          type: "HEAD",
          status: expected,
          streamId: name
        });
        expect((await next()).header).toMatchObject({
          type: "END",
          streamId: name
        });
      }
      expect(handle).toHaveBeenCalledTimes(1);
      expect(onStreamClosed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ streamId: "stop_agent_run" }),
        "returned"
      );
    },
    262144
  );
});

it("ends the epoch and cancels admitted work if a renewed lease lapses", async () => {
  let began!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    began = resolve;
  });
  let signal: AbortSignal | undefined;
  const onEpochEnd = vi.fn();
  await withRelay(
    {
      onEpochEnd,
      async handle(req) {
        signal = req.signal;
        began();
        await once(req.signal, "abort");
        return new Response(null);
      }
    },
    async ({ send, ws }) => {
      const open = request();
      send(open);
      send({ v: 1, type: "END", epoch, streamId: open.streamId, nextSeq: 0 });
      await dispatched;
      const closed = once(ws, "close");
      send({
        v: 1,
        type: "LEASE",
        epoch,
        leaseMs: 40,
        keyVersion: 1,
        serverTime: new Date().toISOString()
      });
      await closed;
      expect(signal?.aborted).toBe(true);
      expect(onEpochEnd).toHaveBeenCalledWith(epoch);
    }
  );
});

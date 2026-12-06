import {
  FrameSequence,
  invalid,
  MAX_DATA,
  MAX_REQUEST,
  MAX_RESPONSE,
  RESPONSE_HEADERS,
  type HeaderOf,
  type TunnelIdentity
} from "./frame";
import type { TunnelWriter } from "./writer";

export interface TunnelContext {
  epoch: string;
  streamId: string;
  traceId: string;
  auth: TunnelIdentity;
  reserved: boolean;
  deadline: number;
  deadlineAt: number;
  assertActive(): void;
}

export type StreamOutcome = "returned" | "unknown";

interface StreamPorts {
  writer: TunnelWriter;
  handle(request: Request, context: TunnelContext): Promise<Response>;
  active(): boolean;
  reserve(bytes: number): boolean;
  done(): void;
  onStreamClosed?:
    ((context: TunnelContext, outcome: StreamOutcome) => void) | undefined;
}
function isReservedOperation(bytes: Buffer[]) {
  try {
    const rpc = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(bytes))
    );
    if (rpc.jsonrpc !== "2.0") return false;
    if (rpc.method === "notifications/cancelled")
      return (
        !("id" in rpc) &&
        ["string", "number"].includes(typeof rpc.params?.requestId)
      );
    return rpc.method === "tools/call" && rpc.params?.name === "stop_agent_run";
  } catch {
    return false;
  }
}

export class TunnelStream {
  private readonly requestSequence = new FrameSequence("request");
  private readonly responseSequence = new FrameSequence("response");
  private responseCredit: number;
  private requestCredit: number;
  private pendingCredit = 0;
  private creditWrite = false;
  private buffers: Buffer[] = [];
  private bytes = 0;
  private allocated = 0;
  private controller = new AbortController();
  private timer: NodeJS.Timeout;
  private wake: (() => void) | undefined;
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  private detached = false;
  private ended = false;
  private dispatched = false;
  private outcomeReported = false;
  private readonly until: number;
  private readonly grantEnds: number;
  private readonly common;
  readonly context: TunnelContext;

  constructor(
    readonly open: HeaderOf<"OPEN">,
    private readonly window: number,
    serverNow: number,
    private readonly ports: StreamPorts
  ) {
    this.responseCredit = window;
    this.requestCredit = window;
    this.common = { v: 1 as const, epoch: open.epoch, streamId: open.streamId };
    const ttl = Math.min(
      120000,
      open.timeoutMs,
      Date.parse(open.auth.expiresAt) - Math.max(serverNow, Date.now())
    );
    this.until = performance.now() + ttl;
    this.grantEnds = Date.parse(open.auth.expiresAt);
    const deadline = Date.now() + ttl;
    this.context = {
      epoch: open.epoch,
      streamId: open.streamId,
      traceId: open.traceId,
      auth: open.auth,
      reserved: !!open.reserved,
      deadline,
      deadlineAt: deadline,
      assertActive: () => this.check()
    };
    this.timer = setTimeout(() => this.reset("TIMEOUT"), Math.max(0, ttl));
  }

  private check() {
    if (
      this.ended ||
      !this.ports.active() ||
      performance.now() >= this.until ||
      Date.now() >= this.grantEnds
    )
      throw new Error("REVOKED");
  }

  receive(frame: HeaderOf<"DATA" | "END" | "RESET" | "WINDOW">, body: Buffer) {
    if (frame.type === "RESET") {
      if (frame.code === "CLIENT_GONE" && this.dispatched) {
        this.detached = true;
        this.reportOutcome("unknown");
        this.wake?.();
      } else this.finish(true);
      return;
    }
    this.check();
    if (frame.type === "WINDOW") {
      if (
        frame.direction !== "response" ||
        this.responseCredit + frame.creditBytes > this.window
      )
        invalid();
      this.responseCredit += frame.creditBytes;
      this.wake?.();
      return;
    }
    this.requestSequence.accept(frame);
    if (frame.type === "DATA") {
      if (this.open.method !== "POST" || body.length > this.requestCredit)
        invalid();
      if (this.bytes + body.length > (this.open.reserved ? 8192 : MAX_REQUEST))
        return this.reset("OVER_CAPACITY");
      this.requestCredit -= body.length;
      // Coalesce very small DATA frames to bound JS object overhead for partial requests.
      let offset = 0;
      while (offset < body.length) {
        if (this.bytes === this.allocated) {
          const size = this.open.reserved ? 8192 : MAX_DATA;
          if (!this.ports.reserve(size)) return this.reset("OVER_CAPACITY");
          this.buffers.push(Buffer.allocUnsafe(size));
          this.allocated += size;
        }
        const last = this.buffers.at(-1)!;
        const count = Math.min(
          this.allocated - this.bytes,
          body.length - offset
        );
        body.copy(
          last,
          last.length - (this.allocated - this.bytes),
          offset,
          offset + count
        );
        this.bytes += count;
        offset += count;
      }
      this.pendingCredit += body.length;
      this.returnCredit();
    } else {
      void this.respond().catch(() => this.reset("INVALID_FRAME"));
    }
  }

  private returnCredit() {
    if (this.creditWrite || this.ended || !this.pendingCredit) return;
    const amount = this.pendingCredit;
    this.pendingCredit = 0;
    this.creditWrite = true;
    void this.ports.writer
      .send(
        {
          ...this.common,
          type: "WINDOW",
          direction: "request",
          creditBytes: amount
        },
        undefined,
        () => {
          this.check();
          this.requestCredit += amount;
        }
      )
      .then(
        () => {
          this.creditWrite = false;
          this.returnCredit();
        },
        () => this.finish(true)
      );
  }

  private async respond() {
    this.check();
    const blocks = this.buffers;
    const last = blocks.at(-1);
    if (last)
      blocks[blocks.length - 1] = last.subarray(
        0,
        last.length - (this.allocated - this.bytes)
      );
    this.buffers = [];
    let response: Response;
    if (
      this.open.reserved &&
      (this.open.method !== "POST" || !isReservedOperation(blocks))
    ) {
      response = new Response(null, { status: 429 });
    } else {
      let index = 0;
      const init = {
        method: this.open.method,
        headers: this.open.headers ?? {},
        signal: this.controller.signal,
        duplex: "half",
        body:
          this.open.method === "POST"
            ? new ReadableStream<Uint8Array>({
                pull(controller) {
                  const block = blocks[index++];
                  if (block) controller.enqueue(block);
                  else controller.close();
                }
              })
            : null
      };
      const request = new Request(
        "https://deepwrite.invalid/v1/devices/" +
          this.open.auth.deviceId +
          "/mcp",
        init
      );
      this.dispatched = true;
      response = await this.ports.handle(request, this.context);
    }
    // A late result from a revoked operation must never write a header or body.
    if (this.ended) {
      await response.body?.cancel();
      return;
    }
    this.check();
    const headers: Record<string, string> = {};
    for (const name of RESPONSE_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    const head = {
      ...this.common,
      type: "HEAD" as const,
      status: response.status,
      headers
    };
    this.responseSequence.accept(head);
    if (!this.detached) await this.send(head);
    this.reader = response.body?.getReader();
    let output = 0;
    if (this.reader) {
      for (;;) {
        this.check();
        const { value, done } = await this.reader.read();
        if (done) break;
        output += value.byteLength;
        if (output > MAX_RESPONSE) return this.reset("OVER_CAPACITY");
        if (!this.ports.reserve(value.length))
          return this.reset("OVER_CAPACITY");
        try {
          await this.writeChunk(value);
        } finally {
          this.ports.reserve(-value.length);
        }
      }
    }
    const end = {
      ...this.common,
      type: "END" as const,
      nextSeq: this.responseSequence.next
    };
    this.responseSequence.accept(end);
    if (!this.detached) await this.send(end);
    this.finish(false);
  }

  private async writeChunk(value: Uint8Array) {
    let offset = 0;
    while (offset < value.length && !this.detached) {
      this.check();
      if (!this.responseCredit) {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        this.wake = undefined;
        continue;
      }
      const n = Math.min(this.responseCredit, MAX_DATA, value.length - offset);
      this.responseCredit -= n;
      const data = {
        ...this.common,
        type: "DATA" as const,
        seq: this.responseSequence.next
      };
      this.responseSequence.accept(data);
      await this.send(data, value.subarray(offset, offset + n));
      offset += n;
    }
  }

  private async send(
    frame: HeaderOf<"DATA" | "HEAD" | "END">,
    body?: Uint8Array
  ) {
    try {
      await this.ports.writer.send(frame, body, () => {
        this.check();
        if (this.detached) throw Error("CLIENT_GONE");
      });
    } catch (error) {
      if (!this.detached) throw error;
    }
  }

  reset(code: HeaderOf<"RESET">["code"]) {
    if (!this.ended && !this.detached) {
      void this.ports.writer
        .send({
          ...this.common,
          type: "RESET",
          traceId: this.open.traceId,
          code,
          phase: this.dispatched ? "outcome_unknown" : "not_dispatched"
        })
        .catch(() => {});
    }
    this.finish(true);
  }

  private reportOutcome(outcome: StreamOutcome) {
    if (!this.dispatched || this.outcomeReported) return;
    this.outcomeReported = true;
    this.ports.onStreamClosed?.(this.context, outcome);
  }

  finish(cancel: boolean) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    if (cancel) {
      this.controller.abort();
      void this.reader?.cancel().catch(() => {});
    }
    this.wake?.();
    this.buffers = [];
    this.ports.reserve(-this.allocated);
    this.ports.done();
    this.reportOutcome(cancel || this.detached ? "unknown" : "returned");
  }
}

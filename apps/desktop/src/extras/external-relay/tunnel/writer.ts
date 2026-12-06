import type WebSocket from "ws";
import { encodeFrame, type TunnelHeader } from "./frame";

interface PendingFrame {
  bytes: Buffer;
  check?: (() => void) | undefined;
  resolve(): void;
  reject(reason: Error): void;
}

// One blocked socket write cannot absorb a second stream's window or the control queue.
export class TunnelWriter {
  private control: PendingFrame[] = [];
  private data: PendingFrame[] = [];
  private writing = false;
  private closed = false;

  constructor(private readonly ws: WebSocket) {}

  send(
    header: TunnelHeader,
    body?: Uint8Array,
    check?: () => void
  ): Promise<void> {
    const control = !["HEAD", "DATA", "END"].includes(header.type);
    const queue = control ? this.control : this.data;
    if (this.closed || queue.length >= (control ? 128 : 17)) {
      this.ws.terminate();
      return Promise.reject(new Error("TUNNEL_LOST"));
    }
    const bytes = encodeFrame(header, body);
    return new Promise((resolve, reject) => {
      queue.push({ bytes, check, resolve, reject });
      this.pump();
    });
  }

  close() {
    this.closed = true;
    for (const item of [...this.control, ...this.data])
      item.reject(new Error("TUNNEL_LOST"));
    this.control = [];
    this.data = [];
  }

  private pump() {
    if (this.writing || this.closed) return;
    const item = this.control.shift() ?? this.data.shift();
    if (!item) return;
    try {
      item.check?.();
    } catch {
      item.reject(new Error("REVOKED"));
      this.pump();
      return;
    }
    this.writing = true;
    const timeout = setTimeout(() => this.ws.terminate(), 3000);
    this.ws.send(item.bytes, { binary: true, compress: false }, (error) => {
      clearTimeout(timeout);
      this.writing = false;
      if (error) {
        item.reject(error);
        this.ws.terminate();
      } else item.resolve();
      this.pump();
    });
  }
}

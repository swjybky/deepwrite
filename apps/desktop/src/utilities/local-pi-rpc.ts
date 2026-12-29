import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { piCommand } from "../extras/local-pi-program";
import { record } from "./antigravity-permission";
import type { LocalSdkContext } from "./local-agent-sdk";

type Packet = Record<string, unknown>;
type Pending = {
  type: string;
  resolve: (data: Packet) => void;
  reject: (error: Error) => void;
};
export class PiRequestRejected extends Error {}
export class PiRpcTimeout extends Error {}

// Pi uses LF only. A CR or Unicode paragraph separator can be part of prose.
export function piFrames(receive: (frame: Packet) => void) {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  return (chunk: Buffer) => {
    const lines = decoder.write(chunk).split("\n");
    lines[0] = rest + lines[0];
    rest = lines.pop()!;
    const limit = 32 * 1024 * 1024;
    if (rest.length > limit) throw new Error("Pi frame too large.");
    for (const line of lines) {
      if (line.length > limit) throw new Error("Pi frame too large.");
      if (!line.trim()) continue;
      const frame = record(JSON.parse(line));
      if (typeof frame.type !== "string") throw new Error("Invalid Pi frame.");
      receive(frame);
    }
  };
}

export interface PiRpc {
  request(type: string, data?: Packet): Promise<Packet>;
  prompt(message: string, event: (frame: Packet) => void): Promise<void>;
}

export async function withPiRpc<T>(
  ctx: LocalSdkContext,
  flags: string[],
  execute: (rpc: PiRpc) => Promise<T>
): Promise<T> {
  ctx.signal.throwIfAborted();
  const { command, args } = piCommand(ctx.executable, [
    "--mode",
    "rpc",
    "--no-session",
    "--offline",
    "--no-extensions",
    "--no-skills",
    "--no-context-files",
    "--no-prompt-templates",
    "--no-themes",
    ...flags
  ]);
  const child = spawn(command, args, {
    cwd: ctx.cwd,
    env: ctx.env,
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"]
  });
  let sequence = 0;
  let failure: Error | undefined;
  let turn:
    | {
        event: (frame: Packet) => void;
        resolve: () => void;
        reject: (error: Error) => void;
      }
    | undefined;
  const pending = new Map<string, Pending>();
  const send = (packet: Packet) => {
    if (child.stdin.writable) child.stdin.write(JSON.stringify(packet) + "\n");
  };
  function fail(cause?: unknown) {
    if (failure) return;
    failure =
      cause instanceof PiRpcTimeout ? cause : new Error("Pi RPC interrupted.");
    for (const item of pending.values()) item.reject(failure);
    pending.clear();
    turn?.reject(failure);
    turn = undefined;
  }
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      fail();
      resolve();
    });
  });
  const read = piFrames((frame) => {
    if (failure) return;
    if (frame.type === "response") {
      if (typeof frame.id !== "string") return;
      const item = pending.get(frame.id);
      if (!item) return;
      pending.delete(frame.id);
      if (frame.command !== item.type || typeof frame.success !== "boolean") {
        item.reject(new Error("Invalid Pi response."));
        fail();
      } else if (frame.success) item.resolve(record(frame.data));
      else item.reject(new PiRequestRejected("Pi rejected the request."));
    } else if (frame.type === "extension_ui_request") {
      if (
        ["confirm", "input", "editor", "select"].includes(String(frame.method))
      )
        send({ type: "extension_ui_response", id: frame.id, cancelled: true });
    } else if (frame.type === "extension_error") {
      fail();
    } else if (turn) {
      turn.event(frame);
      if (frame.type === "agent_settled") {
        if (frame.aborted) turn.reject(new Error("Pi aborted."));
        else turn.resolve();
        turn = undefined;
      }
    }
  });
  child.on("error", fail);
  // A descendant can keep a pipe open after the RPC peer has already exited.
  child.once("exit", fail);
  child.stdout.once("end", fail);
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  child.stdout.on("data", (chunk: Buffer) => {
    try {
      read(chunk);
    } catch {
      fail();
    }
  });
  ctx.signal.addEventListener("abort", fail, { once: true });
  async function request(type: string, data?: Packet) {
    if (failure) throw failure;
    ctx.signal.throwIfAborted();
    const id = String(++sequence);
    const timeout = setTimeout(
      () => fail(new PiRpcTimeout("Pi RPC timed out.")),
      25_000
    );
    try {
      return await new Promise<Packet>((resolve, reject) => {
        pending.set(id, { type, resolve, reject });
        send({ ...data, id, type });
      });
    } finally {
      clearTimeout(timeout);
    }
  }
  try {
    return await execute({
      request,
      async prompt(message, event) {
        if (turn || failure) throw new Error("Pi is not ready.");
        // Events can arrive in the same chunk as the prompt acknowledgement.
        const settled = new Promise<void>((resolve, reject) => {
          turn = { event, resolve, reject };
        });
        await Promise.all([request("prompt", { message }), settled]);
      }
    });
  } finally {
    ctx.signal.removeEventListener("abort", fail);
    if (turn || ctx.signal.aborted || failure) {
      send({ type: "clear_queue" });
      send({ type: "abort" });
    }
    child.stdin.end();
    const kill = setTimeout(() => {
      if (!child.pid) return;
      if (process.platform === "win32") {
        if (child.exitCode !== null || child.signalCode) {
          child.stdout.destroy();
          return;
        }
        const taskkill = join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "taskkill.exe"
        );
        execFile(
          taskkill,
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 3000 },
          (error) => {
            if (error) child.kill("SIGKILL");
          }
        );
      } else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    }, 1000);
    await closed;
    clearTimeout(kill);
  }
}

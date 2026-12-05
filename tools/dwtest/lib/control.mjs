import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { CliError } from "./output.mjs";
import { waitUntil } from "./processes.mjs";

const PROTOCOL_VERSION = 1;
export const CLIENT_NAME = "deepwrite-dwtest";

function envelope(type, payload) {
  const id = randomUUID();
  return {
    protocolVersion: PROTOCOL_VERSION,
    id,
    type,
    timestamp: new Date().toISOString(),
    context: { correlationId: id },
    payload
  };
}

export async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * The endpoint and token come from the environment's own control.json, so
 * neither the developer's `pnpm dev` nor the installed app is reachable here.
 */
export async function openControl(layout, { timeoutMs = 10_000 } = {}) {
  const state = await readJsonFile(layout.controlState);
  if (state?.status !== "ready") {
    throw new CliError(
      "app.control_unavailable",
      "测试实例的控制接口没就绪。",
      {
        nextSteps: ["运行 pnpm -s dwtest env doctor"],
        details: { controlStatus: state?.status ?? "missing" }
      }
    );
  }
  const socket = connect(state.endpoint);
  const pending = new Map();
  let buffer = "";
  let closedError;
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      pending.get(message.requestId)?.resolve(message);
      pending.delete(message.requestId);
    }
  });
  const failAll = (error) => {
    closedError ??= error;
    for (const waiter of pending.values()) waiter.reject(closedError);
    pending.clear();
  };
  socket.on("error", (error) =>
    failAll(
      new CliError("app.control_unavailable", "连不上测试实例的控制接口。", {
        nextSteps: ["运行 pnpm -s dwtest env doctor"],
        details: { reason: error.code ?? error.message }
      })
    )
  );
  socket.on("close", () =>
    failAll(new CliError("app.control_closed", "测试实例关闭了控制连接。"))
  );

  function request(message, timeout = timeoutMs) {
    if (closedError) return Promise.reject(closedError);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.id);
        reject(
          new CliError("app.control_timeout", "控制接口没有按时回应。", {
            nextSteps: [
              "长任务加大 --timeout",
              "运行 pnpm -s dwtest env doctor"
            ],
            details: { type: message.type, timeoutMs: timeout }
          })
        );
      }, timeout);
      pending.set(message.id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      socket.write(`${JSON.stringify(message)}\n`);
    });
  }

  const hello = await request(
    envelope("externalControl.hello", {
      protocolVersion: PROTOCOL_VERSION,
      token: state.token,
      client: { name: CLIENT_NAME }
    })
  );
  if (hello.status !== "accepted") {
    socket.destroy();
    throw new CliError(
      "app.control_refused",
      `控制接口拒绝连接：${hello.error?.message ?? "未知原因"}`,
      {
        nextSteps: ["运行 pnpm -s dwtest env doctor"],
        details: { code: hello.error?.code }
      }
    );
  }

  return {
    async call(tool, args = {}, options = {}) {
      const result = await request(
        envelope("externalControl.call", { tool, arguments: args }),
        options.timeoutMs
      );
      if (result.status === "accepted") return result.payload;
      throw new CliError(
        "app.tool_rejected",
        `${tool} 被拒绝：${result.error?.message ?? "未知原因"}`,
        { exitCode: 1, details: { tool, code: result.error?.code } }
      );
    },
    close() {
      socket.end();
    }
  };
}

export async function callTool(layout, tool, args, options) {
  const session = await openControl(layout, options);
  try {
    return await session.call(tool, args, options);
  } finally {
    session.close();
  }
}

/** Agent runs finish asynchronously; this waits until none is active. */
export async function waitIdle(layout, timeoutMs) {
  const startedAt = Date.now();
  // A run just sent may not be registered yet; require two idle reads.
  let idleReads = 0;
  const done = await waitUntil(
    async () => {
      const status = await callTool(layout, "get_app_status", {});
      idleReads = status.activeRunCount === 0 ? idleReads + 1 : 0;
      return idleReads >= 2;
    },
    { timeoutMs, intervalMs: 2_000 }
  );
  if (!done) {
    throw new CliError(
      "app.still_running",
      "智能体运行没有在限定时间内结束。",
      {
        exitCode: 1,
        nextSteps: ["加大 --timeout", "截图看对话区是否在等待回答或审批"]
      }
    );
  }
  return { idle: true, waitedMs: Date.now() - startedAt };
}

import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SystemEventEnvelopeSchema,
  type OfficialAgentDirtyFile,
  type OfficialAgentMappingSource
} from "@deepwrite/contracts";
import type {
  AgentRunInput,
  AgentRuntimeEvent,
  PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import {
  committedFixtureIndex,
  createLongWorkspaceNavigationSnapshot,
  documentExecutor,
  fixtureIndex,
  profile,
  workspace
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import { toEventEnvelope } from "./agent-event-envelope";
import {
  mapGatewayError,
  runOfficialAgent,
  type SiteModelSessionIssuer
} from "./official-agent-run";
import {
  ackCloudWriteback,
  discardCloudPaths,
  syncWorkToGateway
} from "./official-agent-sync";
import {
  OfficialAgentAuthError,
  closeOfficialAgentConnections,
  getOfficialAgentClient,
  pingOfficialAgent
} from "./official-agent-ws";

function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function makeSource(
  path: string,
  kind: "fixed" | "material" | "skill",
  content: string
): OfficialAgentMappingSource {
  const buf = Buffer.from(content, "utf8");
  return {
    path,
    kind,
    sha256: sha256Hex(buf),
    size: buf.byteLength,
    content
  };
}

interface TestWsSocket {
  sendJson(frame: Record<string, unknown>): void;
  close(code?: number, reason?: string): void;
  destroy(): void;
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.byteLength;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeBlobBatchFrame(frame: Buffer): {
  header: {
    v: number;
    ch: string;
    id: string;
    op: string;
    encoding: "zstd" | "identity";
    entries: Array<{ sha256: string; byteLength: number }>;
  };
  blobs: Array<{ sha256: string; data: Buffer }>;
} {
  const headerLen = frame.readUInt32BE(0);
  const header = JSON.parse(
    frame.subarray(4, 4 + headerLen).toString("utf8")
  ) as {
    v: number;
    ch: string;
    id: string;
    op: string;
    encoding: "zstd" | "identity";
    entries: Array<{ sha256: string; byteLength: number }>;
  };
  const compressed = frame.subarray(4 + headerLen);
  const body =
    header.encoding === "zstd"
      ? Buffer.from(zstdDecompressSync(compressed))
      : compressed;

  let offset = 0;
  const blobs: Array<{ sha256: string; data: Buffer }> = [];
  for (const entry of header.entries) {
    const slice = Buffer.from(body.subarray(offset, offset + entry.byteLength));
    expect(sha256Hex(slice)).toBe(entry.sha256);
    blobs.push({ sha256: entry.sha256, data: slice });
    offset += entry.byteLength;
  }
  expect(offset).toBe(body.byteLength);
  return { header, blobs };
}

interface MockGatewayServer {
  wsUrl: string;
  blobs: Map<string, Buffer>;
  workTreeHashes: Map<string, string>;
  connectionsCount: number;
  beforeAuthOk?: (reply: () => void) => void;
  tenantId: string;
  receivedFrames: Array<Record<string, unknown>>;
  receivedBlobBatches: number;
  ackWritebackCalls: Array<{
    workId: string;
    entries: Array<{ path: string; sha256: string }>;
  }>;
  discardPathCalls: Array<{ workId: string; paths: string[] }>;
  onRunStart?: (
    ws: TestWsSocket,
    frame: { runId: string; payload: Record<string, unknown> }
  ) => void;
  onRunAttach?: (
    ws: TestWsSocket,
    frame: { runId: string; payload: Record<string, unknown> }
  ) => void;
  onRunCancel?: (ws: TestWsSocket, runId: string) => void;
  onMcpResult?: (
    ws: TestWsSocket,
    frame: { runId: string; callId: string; payload: Record<string, unknown> }
  ) => void;
  close(): Promise<void>;
}

async function startMockGateway(options?: {
  validApiKey?: string;
  heartbeatIntervalMs?: number;
}): Promise<MockGatewayServer> {
  const validApiKey = options?.validApiKey ?? "dwag_live_test_key";
  const heartbeatIntervalMs = options?.heartbeatIntervalMs ?? 15_000;
  const sockets = new Set<Duplex>();

  const state: Omit<MockGatewayServer, "wsUrl" | "close"> = {
    blobs: new Map(),
    workTreeHashes: new Map(),
    connectionsCount: 0,
    tenantId: "tnt_test_01",
    receivedFrames: [],
    receivedBlobBatches: 0,
    ackWritebackCalls: [],
    discardPathCalls: []
  };

  const server: Server = createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const key = req.headers["sec-websocket-key"];
    if (typeof key !== "string") {
      socket.destroy();
      return;
    }
    const accept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        ""
      ].join("\r\n")
    );
    sockets.add(socket);
    state.connectionsCount += 1;

    const ws: TestWsSocket = {
      sendJson(frame) {
        if (!socket.destroyed) {
          socket.write(
            encodeWsFrame(0x1, Buffer.from(JSON.stringify(frame), "utf8"))
          );
        }
      },
      close(code = 1000, reason = "") {
        if (!socket.destroyed) {
          const reasonBytes = Buffer.from(reason, "utf8");
          const buf = Buffer.allocUnsafe(2 + reasonBytes.byteLength);
          buf.writeUInt16BE(code, 0);
          reasonBytes.copy(buf, 2);
          socket.write(encodeWsFrame(0x8, buf));
          socket.end();
        }
      },
      destroy() {
        socket.destroy();
      }
    };

    let authed = false;
    let buffer = head.byteLength > 0 ? Buffer.from(head) : Buffer.alloc(0);

    const handleText = (raw: string) => {
      const frame = JSON.parse(raw) as Record<string, unknown>;
      state.receivedFrames.push(frame);
      const ch = frame.ch;
      const op = frame.op;
      const id = typeof frame.id === "string" ? frame.id : undefined;
      const payload =
        frame.payload && typeof frame.payload === "object"
          ? (frame.payload as Record<string, unknown>)
          : {};

      if (ch === "ctrl" && op === "auth") {
        const credential =
          typeof payload.token === "string"
            ? payload.token
            : typeof payload.apiKey === "string"
              ? payload.apiKey
              : "";
        if (credential === "dwgt_v1.expired.sig") {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "auth.error",
            payload: { code: "token_expired", message: "Ticket expired." }
          });
          return;
        }
        if (
          credential === validApiKey ||
          credential === "dwgt_v1.renewed.sig"
        ) {
          const reply = () => {
            authed = true;
            ws.sendJson({
              v: 1,
              ch: "ctrl",
              ...(id ? { id } : {}),
              op: "auth.ok",
              payload: {
                hostId: "ah_hk01",
                tenantId: state.tenantId,
                keyName: "测试密钥",
                maxConcurrentRuns: 2,
                maxTenantConcurrentRuns: 2,
                maxProjectsPerUser: 5,
                queueTimeoutSeconds: 300,
                quota: { mode: "usd", currency: "USD" },
                heartbeatIntervalMs
              }
            });
          };
          if (state.beforeAuthOk) state.beforeAuthOk(reply);
          else reply();
        } else {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "auth.error",
            payload: {
              code: "invalid_token",
              message: "官方智能体密钥无效、已禁用或已过期。"
            }
          });
        }
        return;
      }

      if (!authed) {
        ws.sendJson({
          v: 1,
          ch: "ctrl",
          ...(id ? { id } : {}),
          op: "auth.error",
          payload: { message: "Authenticate first." }
        });
        return;
      }

      if (ch === "ctrl") {
        if (op === "ping") {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "pong",
            payload: { ts: Date.now() }
          });
        } else if (op === "catalog") {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "catalog.ok",
            payload: {
              models: [
                {
                  id: "gemini-4-neon",
                  name: "Gemini 4 Neon",
                  thoughtLevels: [
                    { id: "low", name: "Low" },
                    { id: "high", name: "High" }
                  ],
                  defaultThoughtLevel: "high"
                }
              ]
            }
          });
        } else if (op === "quota") {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "quota.ok",
            payload: {
              quota: {
                mode: "tokens",
                unlimited: false,
                limit: 1_000_000,
                used: 12_400,
                remaining: 987_600
              }
            }
          });
        }
        return;
      }

      if (ch === "sync" && id) {
        const workId = String(payload.workId ?? "");
        if (op === "plan") {
          const treeHash = String(payload.treeHash ?? "");
          const files = Array.isArray(payload.files)
            ? (payload.files as Array<{ sha256: string }>)
            : [];
          if (state.workTreeHashes.get(workId) === treeHash) {
            ws.sendJson({
              v: 1,
              ch: "sync",
              id,
              op: "plan.result",
              payload: {
                workId,
                status: "up_to_date",
                missingHashes: [],
                dirtyPaths: []
              }
            });
            return;
          }
          const missingHashes = [
            ...new Set(
              files
                .map((item) => item.sha256)
                .filter((hash) => !state.blobs.has(hash))
            )
          ];
          ws.sendJson({
            v: 1,
            ch: "sync",
            id,
            op: "plan.result",
            payload: {
              workId,
              status:
                missingHashes.length > 0 ? "needs_blobs" : "ready_to_commit",
              missingHashes,
              dirtyPaths: []
            }
          });
        } else if (op === "commit") {
          const treeHash = String(payload.treeHash ?? "");
          state.workTreeHashes.set(workId, treeHash);
          ws.sendJson({
            v: 1,
            ch: "sync",
            id,
            op: "commit.ok",
            payload: { workId, treeHash, dirtyPaths: [] }
          });
        } else if (op === "ackWriteback") {
          const entries = Array.isArray(payload.entries)
            ? (payload.entries as Array<{ path: string; sha256: string }>)
            : [];
          state.ackWritebackCalls.push({ workId, entries });
          ws.sendJson({
            v: 1,
            ch: "sync",
            id,
            op: "ackWriteback.ok",
            payload: { workId }
          });
        } else if (op === "discardPaths") {
          const paths = Array.isArray(payload.paths)
            ? (payload.paths as string[])
            : [];
          state.discardPathCalls.push({ workId, paths });
          ws.sendJson({
            v: 1,
            ch: "sync",
            id,
            op: "discardPaths.ok",
            payload: { workId }
          });
        }
        return;
      }

      if (ch === "run" && typeof frame.runId === "string") {
        if (op === "start") {
          state.onRunStart?.(ws, { runId: frame.runId, payload });
        } else if (op === "attach") {
          state.onRunAttach?.(ws, { runId: frame.runId, payload });
        } else if (op === "cancel") {
          state.onRunCancel?.(ws, frame.runId);
        }
        return;
      }

      if (
        ch === "mcp" &&
        op === "result" &&
        typeof frame.runId === "string" &&
        typeof frame.callId === "string"
      ) {
        state.onMcpResult?.(ws, {
          runId: frame.runId,
          callId: frame.callId,
          payload
        });
      }
    };

    const handleBinary = (raw: Buffer) => {
      if (!authed) {
        ws.close(4001, "Unauthenticated binary frame");
        return;
      }
      const { header, blobs } = decodeBlobBatchFrame(raw);
      state.receivedBlobBatches += 1;
      for (const blob of blobs) {
        state.blobs.set(blob.sha256, blob.data);
      }
      ws.sendJson({
        v: 1,
        ch: "sync",
        id: header.id,
        op: "putBlobs.ok",
        payload: { stored: blobs.length, count: blobs.length }
      });
    };

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.byteLength >= 2) {
        const b0 = buffer[0]!;
        const b1 = buffer[1]!;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buffer.byteLength < offset + 2) return;
          payloadLen = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (payloadLen === 127) {
          if (buffer.byteLength < offset + 8) return;
          payloadLen = Number(buffer.readBigUInt64BE(offset));
          offset += 8;
        }
        const maskLen = masked ? 4 : 0;
        if (buffer.byteLength < offset + maskLen + payloadLen) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const payload = Buffer.from(
          buffer.subarray(offset, offset + payloadLen)
        );
        buffer = buffer.subarray(offset + payloadLen);
        if (mask) {
          for (let i = 0; i < payload.byteLength; i++) {
            payload[i] = payload[i]! ^ mask[i % 4]!;
          }
        }
        if (opcode === 0x1) {
          handleText(payload.toString("utf8"));
        } else if (opcode === 0x2) {
          handleBinary(payload);
        } else if (opcode === 0x8) {
          ws.close();
          return;
        } else if (opcode === 0x9) {
          socket.write(encodeWsFrame(0xa, payload));
        }
      }
    });

    socket.on("close", () => {
      sockets.delete(socket);
    });
    socket.on("error", () => {
      sockets.delete(socket);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind mock gateway server.");
  }

  return Object.assign(state, {
    wsUrl: `ws://127.0.0.1:${address.port}/v1/ws`,
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

function createRunFixture(wsUrl: string, apiKey: string) {
  const longWorkspace = {
    ...workspace("long", "draft", "chapter_one"),
    agentsMd: "Official cloud agent instructions"
  };
  const index = fixtureIndex();
  const body = index.chapters[0]!.body;
  const original = "The lantern was dark.";
  const longCommandExecutor = documentExecutor(index, { [body.id]: original });

  const sources: OfficialAgentMappingSource[] = [
    makeSource("AGENTS.md", "fixed", "# Work Rules\nKeep tone steady.\n"),
    makeSource(
      "materials/world-f1e2/intro-3a4b.md",
      "material",
      "# Setting\nThe lantern tower overlooks the bay.\n"
    ),
    // Duplicate content to exercise hash deduplication during blob batch upload.
    makeSource(
      ".agents/skills/style-a1b2/SKILL.md",
      "skill",
      "# Work Rules\nKeep tone steady.\n"
    )
  ];
  const treeHash = sha256Hex(
    sources.map((s) => `${s.path}:${s.sha256}`).join("\n")
  );

  const input: AgentRunInput = {
    runId: "run_official_01",
    sessionId: "sess_official_01",
    prompt: "Light the lantern in chapter one.",
    promptLocale: "en-US",
    workspaceContext: { longWorkspace },
    longAgentProfile: profile("long"),
    longCommandExecutor,
    conversationHistory: [
      {
        role: "user",
        content: "Earlier question",
        createdAt: "2026-12-02T00:00:00.000Z"
      },
      {
        role: "assistant",
        content: "Earlier answer",
        createdAt: "2026-12-02T00:00:01.000Z"
      }
    ]
  };

  const launch = {
    provider: "official-agent" as const,
    workId: longWorkspace.bookId,
    hostId: "ah_hk01",
    hostName: "香港节点 01",
    wsUrl,
    token: apiKey,
    scope: { credentialGeneration: "test-generation", tenantId: "tnt_test_01" },
    tokenExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    queueTimeoutSeconds: 300,
    treeHash,
    sources
  };

  const selection = {
    provider: "official-agent" as const,
    model: "gemini-4-neon",
    thoughtLevel: "high"
  };

  const broker = {
    waitForUserInput: vi.fn<PiAgentRuntimeAdapter["waitForUserInput"]>(
      async () => ({
        sessionId: "sess_official_01",
        runId: "run_official_01",
        requestId: "req",
        answers: []
      })
    )
  };

  return { input, launch, selection, broker, original, sources, treeHash };
}

describe("official-agent utility layer", () => {
  let gateway: MockGatewayServer;

  beforeEach(async () => {
    gateway = await startMockGateway();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await closeOfficialAgentConnections();
    await gateway.close();
  });

  it.each(["direct", "reconnect"] as const)(
    "cancels the cloud run at the mandatory review deadline with %s acknowledgement",
    async (connection) => {
      const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
      const index = committedFixtureIndex();
      f.input.workspaceContext!.longWorkspace!.navigation =
        createLongWorkspaceNavigationSnapshot(index);
      f.input.longCommandExecutor = documentExecutor(index);
      f.input.writeApprovalMode = "auto-approve";
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        timeout(ms === 150_000 ? 30 : ms)
      );
      f.broker.waitForUserInput.mockImplementationOnce(
        (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal!.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              {
                once: true
              }
            );
          })
      );
      const cancellations: string[] = [];
      const mcpResults: string[] = [];
      gateway.onRunStart = (ws, { runId }) => {
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          seq: 1,
          op: "started",
          payload: {}
        });
        ws.sendJson({
          v: 1,
          ch: "mcp",
          runId,
          callId: "mcp_delete",
          op: "call",
          payload: {
            toolCallId: "tool_delete",
            name: "delete",
            arguments: { id: "commit_one" }
          }
        });
      };
      gateway.onMcpResult = (ws, { runId, callId }) => {
        mcpResults.push(callId);
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          seq: 2,
          op: "finished",
          payload: { stopReason: "end_turn" }
        });
      };
      gateway.onRunCancel = (ws, runId) => {
        cancellations.push(runId);
        if (connection === "reconnect" && cancellations.length === 1) {
          ws.destroy();
          return;
        }
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          seq: 2,
          op: "cancelled",
          payload: {}
        });
      };
      const events: AgentRuntimeEvent[] = [];
      for await (const event of runOfficialAgent(
        f.input,
        f.selection,
        f.launch,
        { ...f.selection, mode: "provider" },
        f.broker
      ))
        events.push(event);

      expect(
        events.some(
          (event) => event.type === "long.ledger_commit_delete_proposal"
        )
      ).toBe(true);
      expect(
        events.some((event) => event.type === "agent.user_input_requested")
      ).toBe(true);
      expect(cancellations).toEqual(
        Array.from(
          { length: connection === "reconnect" ? 2 : 1 },
          () => f.input.runId
        )
      );
      expect(mcpResults).toEqual([]);
      expect(events.at(-1)).toMatchObject({
        type: "agent.error",
        payload: { code: "official_agent.approval" }
      });
    }
  );

  it.each(["grace", "user stop", "user stop before deadline"] as const)(
    "releases local approval after %s without a cancellation receipt and keeps retrying safely",
    async (release) => {
      const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
      const index = committedFixtureIndex();
      f.input.workspaceContext!.longWorkspace!.navigation =
        createLongWorkspaceNavigationSnapshot(index);
      const executor = documentExecutor(index);
      f.input.longCommandExecutor = executor;
      f.input.writeApprovalMode = "auto-approve";
      const abort = new AbortController();
      f.input.signal = abort.signal;
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        timeout(
          ms === 150_000
            ? release === "user stop before deadline"
              ? 10_000
              : 30
            : ms
        )
      );
      f.broker.waitForUserInput.mockImplementationOnce(
        (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal!.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              {
                once: true
              }
            );
          })
      );
      let currentSocket: TestWsSocket | undefined;
      const cancellations: string[] = [];
      const mcpResults: string[] = [];
      let starts = 0;
      gateway.onRunStart = (ws, { runId }) => {
        starts += 1;
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          seq: 1,
          op: "started",
          payload: {}
        });
        ws.sendJson({
          v: 1,
          ch: "mcp",
          runId,
          callId: "initial-delete",
          op: "call",
          payload: {
            toolCallId: "tool-delete",
            name: "delete",
            arguments: { id: "commit_one" }
          }
        });
      };
      gateway.onMcpResult = (_ws, { callId }) => mcpResults.push(callId);
      gateway.onRunCancel = (ws, runId) => {
        currentSocket = ws;
        cancellations.push(runId);
        if (release === "user stop" && cancellations.length === 1)
          abort.abort();
      };
      const events: AgentRuntimeEvent[] = [];
      const completion = (async () => {
        for await (const event of runOfficialAgent(
          f.input,
          f.selection,
          f.launch,
          { ...f.selection, mode: "provider" },
          f.broker
        )) {
          events.push(event);
          if (
            release === "user stop before deadline" &&
            event.type === "agent.user_input_requested"
          )
            abort.abort();
        }
      })();
      await vi.waitFor(() => expect(cancellations).toHaveLength(1));
      const released = await Promise.race([
        completion.then(() => true),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), 3_500))
      ]);
      if (!released) {
        currentSocket!.sendJson({
          v: 1,
          ch: "run",
          runId: f.input.runId,
          seq: 2,
          op: "cancelled",
          payload: {}
        });
        await completion;
      }
      expect(released).toBe(true);
      expect(events.at(-1)).toMatchObject({
        type: "agent.error",
        payload: {
          code: "official_agent.approval_unconfirmed",
          message: expect.stringContaining("not yet confirmed")
        }
      });
      expect(
        events.some(
          (event) => event.type === "long.ledger_commit_delete_proposal"
        )
      ).toBe(true);

      const client = getOfficialAgentClient({
        hostId: f.launch.hostId,
        wsUrl: f.launch.wsUrl,
        token: f.launch.token,
        tokenExpiresAt: f.launch.tokenExpiresAt,
        scope: f.launch.scope
      });
      expect(client.hasPendingCancellationForWork(f.launch.workId)).toBe(true);
      const nextEvents: AgentRuntimeEvent[] = [];
      for await (const event of runOfficialAgent(
        { ...f.input, runId: "next-run", signal: new AbortController().signal },
        f.selection,
        f.launch,
        { ...f.selection, mode: "provider" },
        f.broker
      ))
        nextEvents.push(event);
      expect(nextEvents.at(-1)).toMatchObject({
        type: "agent.error",
        payload: { code: "official_agent.cancel_pending" }
      });
      expect(starts).toBe(1);

      const commandCount = executor.mock.calls.length;
      currentSocket!.sendJson({
        v: 1,
        ch: "mcp",
        runId: f.input.runId,
        callId: "late-delete",
        op: "call",
        payload: {
          toolCallId: "late-tool",
          name: "delete",
          arguments: { id: "commit_one" }
        }
      });
      currentSocket!.sendJson({
        v: 1,
        ch: "acp",
        runId: f.input.runId,
        seq: 2,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "late" }
            }
          }
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(mcpResults).toEqual([]);
      expect(executor).toHaveBeenCalledTimes(commandCount);
      expect(events.some((event) => event.type === "agent.delta")).toBe(false);

      currentSocket!.destroy();
      await vi.waitFor(
        () => expect(cancellations.length).toBeGreaterThanOrEqual(2),
        { timeout: 4_000 }
      );
      currentSocket!.sendJson({
        v: 1,
        ch: "run",
        runId: f.input.runId,
        seq: 3,
        op: "cancelled",
        payload: {}
      });
      await vi.waitFor(() =>
        expect(client.hasPendingCancellationForWork(f.launch.workId)).toBe(
          false
        )
      );
    }
  );

  it("authenticates with dwgt_v1 ticket, pings RTT, silently renews on token_expired, and rejects invalid tickets", async () => {
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await expect(
      pingOfficialAgent({
        hostId: "ah_hk01",
        wsUrl: gateway.wsUrl,
        token: "dwgt_v1.wrong.sig",
        tokenExpiresAt: expiresAt
      })
    ).rejects.toBeInstanceOf(OfficialAgentAuthError);
    expect(gateway.connectionsCount).toBe(1);

    // Expired ticket triggers silent refresh callback and succeeds transparently
    const refreshToken = vi.fn(async () => ({
      wsUrl: gateway.wsUrl,
      token: "dwgt_v1.renewed.sig",
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString()
    }));
    const ping = await pingOfficialAgent({
      hostId: "ah_hk01",
      wsUrl: gateway.wsUrl,
      token: "dwgt_v1.expired.sig",
      tokenExpiresAt: expiresAt,
      refreshToken
    });
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(refreshToken).toHaveBeenCalledWith("ah_hk01");
    expect(ping.ok).toBe(true);
    expect(ping.latencyMs).toBeGreaterThanOrEqual(0);
    expect(ping.hostId).toBe("ah_hk01");
    expect(ping.tenantId).toBe("tnt_test_01");
    expect(ping.keyName).toBe("测试密钥");
    expect(ping.maxTenantConcurrentRuns).toBe(2);
    expect(ping.maxProjectsPerUser).toBe(5);
    expect(ping.queueTimeoutSeconds).toBe(300);

    // Reusing same hostId + wsUrl keeps single persistent connection.
    const sameClient = getOfficialAgentClient({
      hostId: "ah_hk01",
      wsUrl: gateway.wsUrl,
      token: "dwgt_v1.renewed.sig",
      tokenExpiresAt: expiresAt
    });
    await sameClient.testPing();
    expect(gateway.connectionsCount).toBe(3);
  });

  it("does not share a socket across currency, public model or locked upstream, even on the same host", async () => {
    const { launch } = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const wallet = getOfficialAgentClient(launch);
    const site = (publicModelId: string, upstreamModelId: string) =>
      getOfficialAgentClient({
        ...launch,
        siteModel: { publicModelId, upstreamModelId }
      });
    const a = site("first", "locked");
    const b = site("second", "locked");
    const c = site("first", "changed");
    await Promise.all(
      [wallet, a, b, c].map((client) => client.ensureConnected())
    );
    expect(gateway.connectionsCount).toBe(4);
    expect(site("first", "locked")).toBe(a);
    expect(getOfficialAgentClient(launch)).toBe(wallet);
    await closeOfficialAgentConnections(true);
    expect(wallet.isClosed()).toBe(true);
    expect(a.isClosed()).toBe(false);
  });

  it("does not use a wallet ticket or change site identity on renewal", async () => {
    const f = createRunFixture(gateway.wsUrl, "dwgt_v1.expired.sig");
    const siteModel = {
      publicModelId: f.selection.model,
      upstreamModelId: "locked",
      hasFallbackHosts: true
    };
    const wallet = vi.fn();
    const issue = vi.fn<SiteModelSessionIssuer>(async () => ({
      ...siteModel,
      hostId: f.launch.hostId,
      hostName: f.launch.hostName,
      wsUrl: gateway.wsUrl,
      token: "dwgt_v1.renewed.sig",
      expiresAt: f.launch.tokenExpiresAt,
      upstreamModelId: "changed",
      routingReason: "load",
      maxTenantConcurrentRuns: 2,
      queueTimeoutSeconds: 300
    }));
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      f.input,
      f.selection,
      { ...f.launch, siteModel },
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker,
      undefined,
      wallet,
      undefined,
      issue
    ))
      events.push(event);
    expect(wallet).not.toHaveBeenCalled();
    expect(issue.mock.calls).toEqual([
      [
        {
          publicModelId: f.selection.model,
          workId: f.launch.workId,
          dwSessionId: f.input.sessionId,
          excludeHostIds: []
        },
        true
      ]
    ]);
    expect(gateway.receivedFrames.some((frame) => frame.op === "start")).toBe(
      false
    );
    expect(events.at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "official_agent.identity_changed" }
    });
  });

  it.each([true, false])(
    "excludes failed nodes at most twice and sends only the ticket-bound upstream after CAS (last host available: %s)",
    async (available) => {
      const f = createRunFixture(gateway.wsUrl, "dwgt_v1.rejected.fixture");
      const siteModel = {
        publicModelId: f.selection.model,
        upstreamModelId: "old-upstream",
        hasFallbackHosts: true
      };
      const issue = vi.fn<SiteModelSessionIssuer>(
        async ({ excludeHostIds }) => ({
          ...siteModel,
          hostId: excludeHostIds?.length === 1 ? "failed-b" : "ah_hk01",
          hostName: "New node",
          wsUrl: gateway.wsUrl,
          expiresAt: f.launch.tokenExpiresAt,
          token:
            available && excludeHostIds?.length === 2
              ? "dwgt_v1.renewed.sig"
              : "dwgt_v1.rejected.fixture",
          upstreamModelId: "locked-upstream",
          maxTenantConcurrentRuns: 2,
          queueTimeoutSeconds: 200,
          routingReason: "load"
        })
      );
      gateway.onRunStart = (ws, { runId }) =>
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          op: "finished",
          payload: { stopReason: "end_turn" }
        });
      const events: AgentRuntimeEvent[] = [];
      for await (const event of runOfficialAgent(
        f.input,
        f.selection,
        { ...f.launch, hostId: "failed-a", siteModel },
        {
          provider: "official-agent",
          model: f.selection.model,
          mode: "provider"
        },
        f.broker,
        undefined,
        undefined,
        undefined,
        issue
      ))
        events.push(event);
      const affinity = {
        publicModelId: f.selection.model,
        workId: f.launch.workId,
        dwSessionId: f.input.sessionId
      };
      expect(issue.mock.calls).toEqual([
        [{ ...affinity, excludeHostIds: ["failed-a"] }, false],
        [{ ...affinity, excludeHostIds: ["failed-a", "failed-b"] }, false]
      ]);
      expect(gateway.connectionsCount).toBe(3);
      const starts = gateway.receivedFrames.filter(
        (frame) => frame.op === "start"
      );
      expect(starts).toHaveLength(available ? 1 : 0);
      if (available) {
        expect(gateway.receivedBlobBatches).toBe(1);
        expect(starts[0]).toMatchObject({
          payload: {
            model: "locked-upstream",
            dwSessionId: f.input.sessionId,
            expectedTreeHash: f.launch.treeHash
          }
        });
        expect(events.some((e) => e.type === "agent.error")).toBe(false);
      } else
        expect(events.at(-1)).toMatchObject({
          type: "agent.error",
          payload: { code: "official_agent.invalid_token" }
        });
    }
  );

  it.each([
    "queued",
    "started",
    "acp",
    "balance",
    "busy",
    "sync_required",
    "sequenced_error",
    "attach_error"
  ])(
    "never resubmits an admitted, streamed or denied site turn: %s",
    async (phase) => {
      const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
      const siteModel = {
        publicModelId: f.selection.model,
        upstreamModelId: "locked",
        hasFallbackHosts: true
      };
      const issue = vi.fn<SiteModelSessionIssuer>();
      gateway.onRunAttach = (ws, { runId }) =>
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          op: "error",
          payload: { code: "host_maintenance" }
        });
      gateway.onRunStart = (ws, { runId }) => {
        if (phase === "attach_error") return ws.destroy();
        if (
          phase === "queued" ||
          phase === "started" ||
          phase === "sync_required"
        )
          ws.sendJson({
            v: 1,
            ch: "run",
            runId,
            op: phase === "queued" ? phase : "started",
            payload: { position: 1 }
          });
        if (phase === "acp")
          ws.sendJson({
            v: 1,
            ch: "acp",
            runId,
            rpc: {
              params: {
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "First" }
                }
              }
            }
          });
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          op: "error",
          ...(phase === "sequenced_error" ? { seq: 1 } : {}),
          payload: {
            code:
              phase === "balance"
                ? "site_insufficient_balance"
                : phase === "busy"
                  ? "concurrency_limit"
                  : phase === "sync_required"
                    ? phase
                    : "queue_full",
            message: "Transfer USD"
          }
        });
      };
      const events: AgentRuntimeEvent[] = [];
      for await (const event of runOfficialAgent(
        { ...f.input, promptLocale: "zh-CN" },
        f.selection,
        { ...f.launch, siteModel },
        {
          provider: "official-agent",
          model: f.selection.model,
          mode: "provider"
        },
        f.broker,
        undefined,
        undefined,
        undefined,
        issue
      ))
        events.push(event);
      expect(
        gateway.receivedFrames.filter((frame) => frame.op === "start")
      ).toHaveLength(1);
      expect(issue).not.toHaveBeenCalled();
      if (phase === "attach_error")
        expect(
          gateway.receivedFrames.some((frame) => frame.op === "attach")
        ).toBe(true);
      if (phase === "balance")
        expect(events.at(-1)).toMatchObject({
          type: "agent.error",
          payload: {
            code: "official_agent.site_insufficient_balance",
            message: expect.stringContaining("人民币"),
            details: { billingMode: "site_cny" }
          }
        });
    }
  );

  it("does not direct users to clear projects when old or new nodes are busy", () => {
    for (const code of ["project_limit_exceeded", "all_projects_busy"])
      expect(mapGatewayError(code, "清理旧项目", false)).toEqual({
        code: "official_agent.all_projects_busy",
        message: expect.stringContaining("等待")
      });
  });

  it("keeps uploads bound to their authorized tenant even on the same host URL", async () => {
    const { launch } = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const client = getOfficialAgentClient(launch);
    await client.ensureConnected();
    const other = getOfficialAgentClient({
      ...launch,
      scope: {
        credentialGeneration: "new-generation",
        tenantId: "other-tenant"
      }
    });
    expect(client.isClosed()).toBe(true);
    await expect(syncWorkToGateway(other, launch)).rejects.toMatchObject({
      code: "identity_changed"
    });
    expect(gateway.receivedBlobBatches).toBe(0);
  });

  it("only reads missing content during a partial cloud sync", async () => {
    const { launch } = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const cached = launch.sources[1]!;
    gateway.blobs.set(cached.sha256, Buffer.from(cached.content));
    Object.defineProperty(cached, "content", {
      get() {
        throw new Error("The gateway already has this content");
      }
    });

    const result = await syncWorkToGateway(
      getOfficialAgentClient(launch),
      launch
    );
    expect(result.uploadedBlobs).toBe(1);
    expect(gateway.blobs.get(launch.sources[0]!.sha256)?.toString()).toBe(
      launch.sources[0]!.content
    );
  });

  it("syncs via plan -> zstd binary putBlobs -> commit, then hits up_to_date fast path", async () => {
    const { launch } = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const client = getOfficialAgentClient({
      hostId: launch.hostId,
      wsUrl: launch.wsUrl,
      token: launch.token,
      tokenExpiresAt: launch.tokenExpiresAt
    });

    const first = await syncWorkToGateway(client, {
      workId: launch.workId,
      treeHash: launch.treeHash,
      sources: launch.sources
    });
    expect(first).toEqual({
      workId: launch.workId,
      treeHash: launch.treeHash,
      status: "committed",
      uploadedBlobs: 2,
      dirtyPaths: []
    });
    expect(gateway.receivedBlobBatches).toBe(1);
    expect(gateway.blobs.size).toBe(2);

    const second = await syncWorkToGateway(client, {
      workId: launch.workId,
      treeHash: launch.treeHash,
      sources: launch.sources
    });
    expect(second).toEqual({
      workId: launch.workId,
      treeHash: launch.treeHash,
      status: "up_to_date",
      uploadedBlobs: 0,
      dirtyPaths: []
    });
    expect(gateway.receivedBlobBatches).toBe(1);

    await ackCloudWriteback(client, launch.workId, []);
    await discardCloudPaths(client, launch.workId, []);
    expect(gateway.ackWritebackCalls).toHaveLength(0);
    expect(gateway.discardPathCalls).toHaveLength(0);

    const material = launch.sources[1]!;
    await ackCloudWriteback(client, launch.workId, [
      { path: material.path, sha256: material.sha256 }
    ]);
    await discardCloudPaths(client, launch.workId, [material.path]);
    expect(gateway.ackWritebackCalls).toEqual([
      {
        workId: launch.workId,
        entries: [{ path: material.path, sha256: material.sha256 }]
      }
    ]);
    expect(gateway.discardPathCalls).toEqual([
      { workId: launch.workId, paths: [material.path] }
    ]);
  });

  it("runs a full turn: run.start (with sync_required retry) -> acp streaming -> reverse mcp.call/result -> run.finished(usage + dirtyFiles)", async () => {
    const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const updatedMaterialContent =
      "# Setting\nThe lantern tower now shines brightly over the bay.\n";
    const expectedDirtyFiles: OfficialAgentDirtyFile[] = [
      {
        path: f.sources[1]!.path,
        baseSha256: f.sources[1]!.sha256,
        newSha256: sha256Hex(updatedMaterialContent),
        content: updatedMaterialContent
      }
    ];

    const mcpResults: Array<{
      callId: string;
      payload: Record<string, unknown>;
    }> = [];
    let startAttempts = 0;

    gateway.onRunStart = (ws, { runId, payload }) => {
      startAttempts += 1;
      // Verify sync_required recovery on first attempt.
      if (startAttempts === 1) {
        gateway.workTreeHashes.delete(String(payload.workId));
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          op: "error",
          payload: {
            code: "sync_required",
            message: "Tree hash mismatch"
          }
        });
        return;
      }

      expect(payload.model).toBe("gemini-4-neon");
      expect(payload.thoughtLevel).toBe("high");
      expect(payload.fallbackHistory).toContain("user: Earlier question");
      expect(payload.mcpTools).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "create" }),
          expect.objectContaining({ name: "delete" })
        ])
      );

      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 1,
        op: "started",
        payload: { accountId: "acc_1", restored: false }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 2,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_thought_chunk",
              content: { type: "text", text: "Checking chapter one." }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 3,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "tc_read_1",
              name: "mcp_deepwrite_read",
              kind: "other",
              rawInput: { id: "chapter_one", document: "body" }
            }
          }
        }
      });
      // Reverse MCP call 1: read chapter body.
      ws.sendJson({
        v: 1,
        ch: "mcp",
        runId,
        callId: "mcp_call_read",
        op: "call",
        payload: {
          toolCallId: "tc_read_1",
          name: "read",
          arguments: { id: "chapter_one", document: "body" }
        }
      });
    };

    gateway.onMcpResult = (ws, { runId, callId, payload }) => {
      mcpResults.push({ callId, payload });

      if (callId === "mcp_call_read") {
        ws.sendJson({
          v: 1,
          ch: "acp",
          runId,
          seq: 4,
          rpc: {
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "tc_read_1",
                status: "completed"
              }
            }
          }
        });
        ws.sendJson({
          v: 1,
          ch: "acp",
          runId,
          seq: 5,
          rpc: {
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc_edit_1",
                name: "mcp_deepwrite_edit",
                kind: "other",
                rawInput: {
                  id: "chapter_one",
                  document: "body",
                  replacements: [
                    { original_text: "was dark", new_text: "was lit" }
                  ],
                  summary: "Light the lantern"
                }
              }
            }
          }
        });
        // Reverse MCP call 2: edit chapter body (creates proposal).
        ws.sendJson({
          v: 1,
          ch: "mcp",
          runId,
          callId: "mcp_call_edit",
          op: "call",
          payload: {
            toolCallId: "tc_edit_1",
            name: "edit",
            arguments: {
              id: "chapter_one",
              document: "body",
              replacements: [
                { original_text: "was dark", new_text: "was lit" }
              ],
              summary: "Light the lantern"
            }
          }
        });
        return;
      }

      if (callId === "mcp_call_edit") {
        ws.sendJson({
          v: 1,
          ch: "acp",
          runId,
          seq: 6,
          rpc: {
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "tc_edit_1",
                status: "completed"
              }
            }
          }
        });
        ws.sendJson({
          v: 1,
          ch: "acp",
          runId,
          seq: 7,
          rpc: {
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "The lantern is now lit." }
              }
            }
          }
        });
        ws.sendJson({
          v: 1,
          ch: "run",
          runId,
          seq: 8,
          op: "finished",
          payload: {
            stopReason: "end_turn",
            usage: {
              inputTokens: 4200,
              outputTokens: 1100,
              cacheReadTokens: 2000,
              cacheWriteTokens: 100,
              totalTokens: 7400
            },
            dirtyFiles: expectedDirtyFiles
          }
        });
      }
    };

    const onDirtyFiles = vi.fn();
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      f.input,
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker,
      onDirtyFiles
    )) {
      events.push(event);
    }

    expect(startAttempts).toBe(2);
    const start = gateway.receivedFrames.find(
      (frame) => frame.ch === "run" && frame.op === "start"
    );
    const { prompt } = start!.payload as { prompt: { text: string }[] };
    expect(prompt[0]?.text).toContain("Official cloud agent instructions");
    expect(prompt[0]?.text).toContain(
      'read(id="chapter_one", document="card")'
    );
    expect(prompt[0]?.text).toContain("scope_id=volume_one");
    expect(prompt[0]?.text).toContain("category_id=world_rules");
    expect(prompt[1]?.text).toBe(f.input.prompt);
    expect(mcpResults).toHaveLength(2);
    expect(mcpResults[0]?.payload).toMatchObject({
      content: [{ text: expect.stringContaining("The lantern was dark.") }]
    });
    expect(mcpResults[1]?.payload).not.toHaveProperty("isError", true);

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "long.chapter_write_proposal",
        payload: expect.objectContaining({
          bookId: f.launch.workId,
          toolCallId: "tc_edit_1",
          file: expect.objectContaining({
            beforeText: f.original,
            afterText: "The lantern was lit."
          })
        })
      })
    );

    const completed = events.find((e) => e.type === "agent.completed");
    expect(completed).toBeDefined();
    const envelope = toEventEnvelope(completed!, "corr_official_01");
    expect(envelope.type).toBe("agent.message_completed");
    expect(envelope.payload).toMatchObject({
      content: "The lantern is now lit.",
      thinking: "Checking chapter one.",
      stopReason: "end_turn",
      usage: {
        inputTokens: 4200,
        outputTokens: 1100,
        cacheReadTokens: 2000,
        cacheWriteTokens: 100,
        totalTokens: 7400
      }
    });

    expect(onDirtyFiles).toHaveBeenCalledTimes(1);
    expect(onDirtyFiles).toHaveBeenCalledWith(expectedDirtyFiles);
  });

  it("maps gateway errors, sends run.cancel on abort, and recovers streams via run.attach after disconnect", async () => {
    const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");

    // 1. Error mapping
    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        op: "error",
        payload: {
          code: "quota_exceeded",
          message: "配额已用尽"
        }
      });
    };
    const errEvents: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_quota_err", promptLocale: "zh-CN" },
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      errEvents.push(event);
    }
    expect(errEvents.at(-1)).toMatchObject({
      type: "agent.error",
      payload: {
        code: "official_agent.quota_exceeded",
        message: "配额已用尽"
      }
    });

    // 2. Abort -> run.cancel
    const controller = new AbortController();
    let cancelledRunId: string | undefined;
    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 1,
        op: "started",
        payload: { accountId: "acc_1", restored: false }
      });
      setTimeout(() => controller.abort(), 20);
    };
    gateway.onRunCancel = (ws, runId) => {
      cancelledRunId = runId;
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 2,
        op: "finished",
        payload: { stopReason: "cancelled", dirtyFiles: [] }
      });
    };
    const abortEvents: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_abort_01", signal: controller.signal },
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      abortEvents.push(event);
    }
    expect(cancelledRunId).toBe("run_abort_01");
    expect(abortEvents.at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "pi_agent.aborted" }
    });

    // 3. Disconnect mid-run -> auto reconnect + run.attach(lastSeq) + seq dedup
    let attachedLastSeq: number | undefined;
    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 1,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Part 1 " }
            }
          }
        }
      });
      // Force drop connection abruptly mid-stream.
      setTimeout(() => ws.destroy(), 30);
    };
    gateway.onRunAttach = (ws, { runId, payload }) => {
      attachedLastSeq = Number(payload.lastSeq);
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        op: "attached",
        payload: { replayedCount: 2 }
      });
      // Re-send duplicate seq: 1 (must be deduplicated by WS client).
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 1,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Part 1 " }
            }
          }
        }
      });
      // Send new seq: 2 + finish seq: 3.
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 2,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Part 2." }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 3,
        op: "finished",
        payload: { stopReason: "end_turn", dirtyFiles: [] }
      });
    };

    const resumeEvents: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_resume_01" },
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      resumeEvents.push(event);
    }
    expect(attachedLastSeq).toBe(1);
    const resumeCompleted = resumeEvents.find(
      (e) => e.type === "agent.completed"
    );
    expect(resumeCompleted).toMatchObject({
      type: "agent.completed",
      payload: {
        content: "Part 1 Part 2.",
        stopReason: "end_turn"
      }
    });
  });

  it.each([
    { delay: 0, terminal: "cancelled" },
    { delay: 11_000, terminal: "cancelled" },
    { delay: 11_000, terminal: "finished" },
    { delay: 0, terminal: "cancel ack lost" },
    { delay: 11_000, terminal: "account changed" }
  ])(
    "tracks an offline stop across $delay ms until $terminal",
    async ({ delay, terminal }) => {
      const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
      const controller = new AbortController();
      const events: AgentRuntimeEvent[] = [];
      const reconnect = new Promise<() => void>((resolve) => {
        gateway.onRunStart = (ws) => {
          gateway.beforeAuthOk = resolve;
          ws.destroy();
        };
      });
      const cancellation = new Promise<TestWsSocket>((resolve) => {
        let cancelCount = 0;
        gateway.onRunCancel = (ws) => {
          cancelCount++;
          if (terminal === "cancel ack lost" && cancelCount === 1) {
            delete gateway.beforeAuthOk;
            ws.destroy();
          } else resolve(ws);
        };
      });
      gateway.onRunAttach = (ws, { runId }) => {
        if (terminal === "finished") {
          ws.sendJson({
            v: 1,
            ch: "acp",
            runId,
            seq: 1,
            rpc: {
              params: {
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "Completed offline." }
                }
              }
            }
          });
          ws.sendJson({
            v: 1,
            ch: "run",
            runId,
            seq: 2,
            op: "finished",
            payload: { stopReason: "end_turn" }
          });
        }
      };

      const stream = (async () => {
        for await (const event of runOfficialAgent(
          { ...f.input, signal: controller.signal },
          f.selection,
          f.launch,
          {
            provider: "official-agent",
            model: f.selection.model,
            mode: "provider"
          },
          f.broker
        ))
          events.push(event);
      })();
      const authenticate = await reconnect;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        controller.abort();
        await vi.advanceTimersByTimeAsync(delay);
        expect(
          events.some(
            (e) => e.type === "agent.completed" || e.type === "agent.error"
          )
        ).toBe(false);
      } finally {
        vi.useRealTimers();
      }
      if (terminal === "account changed") gateway.tenantId = "another_tenant";
      authenticate();
      if (terminal === "cancelled" || terminal === "cancel ack lost") {
        const ws = await cancellation;
        expect(events.at(-1)?.type).not.toBe("agent.error");
        ws.sendJson({
          v: 1,
          ch: "run",
          runId: f.input.runId,
          op: "cancelled",
          payload: {}
        });
      }
      await stream;
      const runOps = gateway.receivedFrames
        .filter((frame) => frame.runId === f.input.runId)
        .map((frame) => frame.op);
      if (terminal === "account changed") {
        expect(runOps).toEqual(["start"]);
        expect(events.at(-1)).toMatchObject({
          type: "agent.error",
          payload: { code: "official_agent.identity_changed" }
        });
      } else if (terminal === "finished") {
        expect(events.at(-1)).toMatchObject({
          type: "agent.completed",
          payload: { stopReason: "end_turn", content: "Completed offline." }
        });
      } else {
        expect(runOps).toEqual(
          terminal === "cancel ack lost"
            ? ["start", "attach", "cancel", "attach", "cancel"]
            : ["start", "attach", "cancel"]
        );
        expect(events.at(-1)).toMatchObject({
          type: "agent.error",
          payload: { code: "pi_agent.aborted" }
        });
      }
    }
  );

  it("handles run.queued -> run.queue_updated -> run.started -> run.finished(costUsdMicros) and queued cancellation", async () => {
    const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");

    // 1. Full queue lifecycle with costUsdMicros
    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 1,
        op: "queued",
        payload: {
          position: 2,
          queueLength: 3,
          maxConcurrentRuns: 10,
          activeRuns: 10,
          estimatedWaitSeconds: 40,
          queueTimeoutSeconds: 300,
          queuedAt: "2026-12-03T12:00:00Z"
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 2,
        op: "queue_updated",
        payload: {
          position: 1,
          queueLength: 2,
          activeRuns: 10,
          estimatedWaitSeconds: 15
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 3,
        op: "started",
        payload: { accountId: "acc_1", restored: false, waitedMs: 1200 }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 4,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Queued answer." }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 5,
        op: "finished",
        payload: {
          stopReason: "end_turn",
          costUsdMicros: 42500,
          dirtyFiles: []
        }
      });
    };

    const queueEvents: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_queue_01" },
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      queueEvents.push(event);
    }

    const queueStatusEvents = queueEvents.filter(
      (e) => e.type === "agent.queue_status"
    );
    expect(queueStatusEvents).toHaveLength(3);
    expect(queueStatusEvents[0]?.payload).toMatchObject({
      status: "queued",
      hostId: "ah_hk01",
      hostName: "香港节点 01",
      position: 2,
      queueLength: 3,
      queueTimeoutSeconds: 300
    });
    expect(queueStatusEvents[1]?.payload).toMatchObject({
      status: "queued",
      position: 1,
      queueLength: 2
    });
    expect(queueStatusEvents[2]?.payload).toMatchObject({
      status: "dequeued"
    });
    const firstQueuedIndex = queueEvents.findIndex(
      (e) => e.type === "agent.queue_status" && e.payload.status === "queued"
    );
    const dequeuedIndex = queueEvents.findIndex(
      (e) => e.type === "agent.queue_status" && e.payload.status === "dequeued"
    );
    const turnStartedIndex = queueEvents.findIndex(
      (e) => e.type === "agent.turn_started"
    );
    expect(firstQueuedIndex).toBe(0);
    expect(dequeuedIndex).toBeGreaterThan(firstQueuedIndex);
    expect(turnStartedIndex).toBeGreaterThan(dequeuedIndex);
    const completed = queueEvents.find((e) => e.type === "agent.completed");
    expect(completed?.payload).toMatchObject({
      content: "Queued answer.",
      costUsdMicros: 42500
    });

    // 2. Cancelling while queued immediately sends run.cancel and emits cancelled status
    const abortCtrl = new AbortController();
    let cancelReceived = false;
    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 1,
        op: "queued",
        payload: {
          position: 1,
          queueLength: 1,
          maxConcurrentRuns: 1,
          activeRuns: 1,
          queueTimeoutSeconds: 300,
          queuedAt: "2026-12-03T12:01:00Z"
        }
      });
      setTimeout(() => abortCtrl.abort(), 20);
    };
    gateway.onRunCancel = (ws, runId) => {
      cancelReceived = true;
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 2,
        op: "cancelled",
        payload: {
          phase: "queued",
          reason: "user_cancelled",
          message: "Cancelled by user."
        }
      });
    };

    const cancelEvents: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_queue_cancel_01", signal: abortCtrl.signal },
      f.selection,
      f.launch,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      cancelEvents.push(event);
    }
    expect(cancelReceived).toBe(true);
    expect(cancelEvents).toContainEqual(
      expect.objectContaining({
        type: "agent.queue_status",
        payload: expect.objectContaining({
          status: "cancelled",
          reason: "user_cancelled"
        })
      })
    );
    expect(cancelEvents.some((e) => e.type === "agent.turn_started")).toBe(
      false
    );
  });

  it("streams remote run.subagent events with wire-tool deduplication, real-time completion, and reconnect replay", async () => {
    const f = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const launchWithSubagents = {
      ...f.launch,
      subagents: [
        {
          id: "member_story",
          name: "故事设计大师",
          nativeName: "story-designer-1a2b"
        }
      ]
    };

    gateway.onRunStart = (ws, { runId }) => {
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 1,
        op: "started",
        payload: { accountId: "acc_1", restored: false }
      });
      // Parent invokes subagent
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 2,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "invoke_1",
              name: "invoke_subagent",
              kind: "other",
              rawInput: {
                TypeName: "story-designer-1a2b",
                Role: "故事设计大师",
                Prompt: "请读取素材索引并输出融梗方案"
              }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 3,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "invoke_1",
              status: "completed",
              content: [
                {
                  type: "content",
                  content: {
                    type: "text",
                    text: "Subagent launched successfully. Conversation ID: child_conv_1"
                  }
                }
              ]
            }
          }
        }
      });
      // Gateway observer streams subagent events
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 4,
        op: "subagent",
        payload: {
          kind: "bind_conversation",
          parentToolCallId: "invoke_1",
          conversationId: "child_conv_1",
          typeName: "story-designer-1a2b",
          role: "故事设计大师",
          prompt: "请读取素材索引并输出融梗方案"
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 5,
        op: "subagent",
        payload: {
          kind: "usage",
          conversationId: "child_conv_1",
          usage: {
            inputTokens: 1200,
            outputTokens: 350,
            cacheReadTokens: 800,
            cacheWriteTokens: 0
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 6,
        op: "subagent",
        payload: {
          kind: "thinking",
          conversationId: "child_conv_1",
          delta: "先查看 materials/INDEX.md 了解所有素材路径。"
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 7,
        op: "subagent",
        payload: {
          kind: "tool_started",
          conversationId: "child_conv_1",
          toolCallId: "child_tc_read_index",
          rawToolName: "read_file",
          args: { Path: "materials/INDEX.md" }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 8,
        op: "subagent",
        payload: {
          kind: "tool_completed",
          conversationId: "child_conv_1",
          toolCallId: "child_tc_read_index",
          resultSummary: "已读取素材索引",
          isError: false
        }
      });
      // Wire ACP child tool (namespaced by child conversationId)
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 9,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "child_conv_1:wire_edit_1",
              name: "edit_file",
              kind: "edit",
              rawInput: { Path: "materials/world-f1e2/intro-3a4b.md" }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 10,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "child_conv_1:wire_edit_1",
              status: "completed"
            }
          }
        }
      });
      // Transcript deferred_tool_completed for the same edit_file should be deduplicated
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 11,
        op: "subagent",
        payload: {
          kind: "deferred_tool_completed",
          conversationId: "child_conv_1",
          toolCallId: "child_tc_edit_dup",
          rawToolName: "edit_file",
          args: { Path: "materials/world-f1e2/intro-3a4b.md" },
          resultSummary: "ok",
          isError: false
        }
      });
      // Drop connection before subagent message + completion to verify run.attach replay of run.subagent frames.
      setTimeout(() => ws.destroy(), 25);
    };

    gateway.onRunAttach = (ws, { runId, payload }) => {
      expect(Number(payload.lastSeq)).toBe(11);
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        op: "attached",
        payload: { replayedCount: 4 }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 12,
        op: "subagent",
        payload: {
          kind: "message",
          conversationId: "child_conv_1",
          delta: "已根据素材完成三组融梗设定。"
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 13,
        op: "subagent",
        payload: {
          kind: "completed",
          conversationId: "child_conv_1",
          status: "completed",
          summary: "已根据素材完成三组融梗设定。"
        }
      });
      ws.sendJson({
        v: 1,
        ch: "acp",
        runId,
        seq: 14,
        rpc: {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "主智能体已接收融梗方案。" }
            }
          }
        }
      });
      ws.sendJson({
        v: 1,
        ch: "run",
        runId,
        seq: 15,
        op: "finished",
        payload: { stopReason: "end_turn", dirtyFiles: [] }
      });
    };

    const events: AgentRuntimeEvent[] = [];
    for await (const event of runOfficialAgent(
      { ...f.input, runId: "run_subagent_01", promptLocale: "zh-CN" },
      f.selection,
      launchWithSubagents,
      {
        provider: "official-agent",
        model: f.selection.model,
        mode: "provider"
      },
      f.broker
    )) {
      events.push(event);
      // Every emitted runtime event must map to a valid contract envelope.
      SystemEventEnvelopeSchema.parse(toEventEnvelope(event, "corr_sub_01"));
    }

    const subagentStarted = events.find((e) => e.type === "subagent.started");
    expect(subagentStarted?.payload).toMatchObject({
      parentToolCallId: "invoke_1",
      subagentId: "member_story",
      name: "故事设计大师"
    });

    const childToolStarts = events.filter(
      (e) =>
        e.type === "subagent.activity" &&
        e.payload.parentToolCallId === "invoke_1" &&
        e.payload.activity.type === "tool_requested"
    );
    // Exactly 2 child tools: read_file(materials/INDEX.md) + wire edit_file (deferred duplicate dropped).
    expect(childToolStarts).toHaveLength(2);
    expect(
      childToolStarts.map((e) =>
        e.type === "subagent.activity" &&
        e.payload.activity.type === "tool_requested"
          ? e.payload.activity.toolName
          : ""
      )
    ).toEqual(["read_file", "edit_file"]);

    const subagentCompletedIdx = events.findIndex(
      (e) =>
        e.type === "subagent.completed" &&
        e.payload.parentToolCallId === "invoke_1"
    );
    const parentCompletedIdx = events.findIndex(
      (e) => e.type === "agent.completed"
    );
    expect(subagentCompletedIdx).toBeGreaterThan(-1);
    expect(parentCompletedIdx).toBeGreaterThan(subagentCompletedIdx);
    expect(events[subagentCompletedIdx]?.payload).toMatchObject({
      parentToolCallId: "invoke_1",
      subagentId: "member_story",
      status: "completed",
      summary: "已根据素材完成三组融梗设定。"
    });

    expect(
      events.find(
        (e) =>
          e.type === "subagent.activity" &&
          e.payload.parentToolCallId === "invoke_1" &&
          e.payload.activity.type === "thinking_delta"
      )
    ).toBeDefined();
    expect(
      events.find(
        (e) =>
          e.type === "subagent.activity" &&
          e.payload.parentToolCallId === "invoke_1" &&
          e.payload.activity.type === "message_delta"
      )
    ).toBeDefined();
  });
});

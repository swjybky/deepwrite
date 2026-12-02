import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OfficialAgentDirtyFile,
  OfficialAgentMappingSource
} from "@deepwrite/contracts";
import type {
  AgentRunInput,
  AgentRuntimeEvent
} from "@deepwrite/pi-runtime-adapter";
import {
  documentExecutor,
  fixtureIndex,
  profile,
  workspace
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import { toEventEnvelope } from "./agent-event-envelope";
import { runOfficialAgent } from "./official-agent-run";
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
        if (payload.apiKey === validApiKey) {
          authed = true;
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "auth.ok",
            payload: {
              tenantId: "tnt_test_01",
              keyName: "测试密钥",
              maxConcurrentRuns: 2,
              quota: {
                mode: "tokens",
                unlimited: false,
                limit: 1_000_000,
                used: 12_400,
                remaining: 987_600
              },
              heartbeatIntervalMs
            }
          });
        } else {
          ws.sendJson({
            v: 1,
            ch: "ctrl",
            ...(id ? { id } : {}),
            op: "auth.error",
            payload: { message: "官方智能体密钥无效、已禁用或已过期。" }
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
    gatewayUrl: wsUrl.replace(/^ws:/u, "http:").replace(/\/v1\/ws$/u, ""),
    wsUrl,
    apiKey,
    treeHash,
    sources
  };

  const selection = {
    provider: "official-agent" as const,
    model: "gemini-4-neon",
    thoughtLevel: "high"
  };

  const broker = {
    waitForUserInput: vi.fn(async () => ({
      sessionId: "sess_official_01",
      runId: "run_official_01",
      requestId: "req",
      answers: []
    }))
  };

  return { input, launch, selection, broker, original, sources, treeHash };
}

describe("official-agent utility layer", () => {
  let gateway: MockGatewayServer;

  beforeEach(async () => {
    gateway = await startMockGateway();
  });

  afterEach(async () => {
    await closeOfficialAgentConnections();
    await gateway.close();
  });

  it("authenticates, pings RTT + catalog + quota, and rejects invalid api keys without reconnecting", async () => {
    await expect(
      pingOfficialAgent(gateway.wsUrl, "dwag_live_wrong_key")
    ).rejects.toBeInstanceOf(OfficialAgentAuthError);
    expect(gateway.connectionsCount).toBe(1);

    const ping = await pingOfficialAgent(gateway.wsUrl, "dwag_live_test_key");
    expect(ping.ok).toBe(true);
    expect(ping.latencyMs).toBeGreaterThanOrEqual(0);
    expect(ping.tenantId).toBe("tnt_test_01");
    expect(ping.keyName).toBe("测试密钥");
    expect(ping.maxConcurrentRuns).toBe(2);
    expect(ping.quota).toEqual({
      mode: "tokens",
      unlimited: false,
      limit: 1_000_000,
      used: 12_400,
      remaining: 987_600
    });
    expect(ping.models).toEqual([
      {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        thoughtLevels: [
          { id: "low", name: "Low" },
          { id: "high", name: "High" }
        ],
        defaultThoughtLevel: "high"
      }
    ]);

    // Reusing same wsUrl + apiKey keeps single persistent connection.
    const sameClient = getOfficialAgentClient(
      gateway.wsUrl,
      "dwag_live_test_key"
    );
    await sameClient.requestCtrl("ping", { ts: Date.now() });
    expect(gateway.connectionsCount).toBe(2);
  });

  it("syncs via plan -> zstd binary putBlobs -> commit, then hits up_to_date fast path", async () => {
    const { launch } = createRunFixture(gateway.wsUrl, "dwag_live_test_key");
    const client = getOfficialAgentClient(launch.wsUrl, launch.apiKey);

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
      expect(Array.isArray(payload.mcpTools)).toBe(true);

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
});

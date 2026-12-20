/** Offline app-server / exec peer for the real TypeScript SDK. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.CODEX_HOME!;
const scenario = process.env.SCENARIO;
const args = process.argv.slice(2);
const config: Record<string, unknown> = {
  notify: ["outside-command"],
  mcp_servers: { inherited: { enabled: true } },
  chatgpt_base_url: "https://chatgpt.com/backend-api/"
};
for (const [index, arg] of args.entries()) {
  if (arg !== "--config") continue;
  const value = args[index + 1]!;
  const path = value.slice(0, value.indexOf("=")).split(".");
  const leaf = path.pop()!;
  let target = config;
  for (const key of path) target = (target[key] ??= {}) as typeof target;
  target[leaf] = JSON.parse(value.slice(value.indexOf("=") + 1));
}

function send(object: object) {
  process.stdout.write(JSON.stringify(object) + "\n");
}

async function appServer() {
  assert.equal(args[0], "--stdio");
  assert.deepEqual(config.notify, []);
  let account = 0;
  let initialized = false;
  for await (const line of createInterface({ input: process.stdin })) {
    const { method, params, id, jsonrpc } = JSON.parse(line);
    assert.equal(jsonrpc, undefined);
    switch (method) {
      case "initialize":
        assert.equal(params.clientInfo.name, "deepwrite");
        send({ id, result: { codexHome: home } });
        break;
      case "initialized":
        initialized = true;
        break;
      case "config/read":
        assert(initialized);
        assert.equal(params.cwd, process.cwd());
        if (scenario === "proxy")
          config.chatgpt_base_url = "https://untrusted.invalid";
        if (scenario === "changed" && config.model)
          Object.assign(config.mcp_servers!, { unexpected: { enabled: true } });
        if (scenario === "notify") config.notify = ["outside-command"];
        if (scenario === "forced")
          config.mcp_servers = { inherited: { enabled: true } };
        send({ id, result: { config, layers: [] } });
        break;
      case "configRequirements/read":
        send({
          id,
          result: {
            requirements: scenario === "managed" ? { allowLocal: false } : null
          }
        });
        break;
      case "account/read":
        assert.equal(params.refreshToken, false);
        account++;
        if (
          config.model &&
          ((scenario === "init-notice" && account === 1) ||
            scenario === "unstable")
        )
          send({ method: "account/updated", params: {} });
        send({
          id,
          result: {
            userId:
              scenario === "switch" && config.model
                ? "another"
                : "user-" + (scenario === "rotate" ? account : 1),
            requiresOpenaiAuth: scenario !== "unknown",
            account:
              scenario === "out" || scenario === "unknown"
                ? null
                : scenario === "api"
                  ? { type: "apiKey" }
                  : {
                      type: "chatgpt",
                      email: "sample@example.invalid",
                      planType: "plus"
                    }
          }
        });
        break;
      case "model/list":
        assert.equal(params.includeHidden, false);
        if (scenario === "rotate" && account === 1 && !params.cursor)
          send({ method: "account/updated", params: {} });
        if (scenario === "offline") {
          send({ id, error: { code: -32603, message: "hidden private data" } });
          break;
        }
        send({
          id,
          result: params.cursor
            ? {
                data: [{ model: "second", displayName: "Second" }],
                nextCursor: scenario === "cycle" ? "p2" : null
              }
            : {
                data: [
                  { model: "hidden", hidden: true },
                  {
                    model: "model-" + account,
                    displayName: "First",
                    defaultReasoningEffort: "high",
                    supportedReasoningEfforts: [{ reasoningEffort: "high" }]
                  }
                ],
                nextCursor: "p2"
              }
        });
        break;
      case "account/rateLimits/read":
        send({
          id,
          result: {
            ordinaryUsageAllowed: scenario !== "denied",
            rateLimits: {
              primary: {
                usedPercent: 66,
                windowDurationMins: 300,
                resetsAt: 1800000000
              },
              secondary: { usedPercent: 12, windowDurationMins: 10080 }
            }
          }
        });
        break;
      default:
        assert.fail("Unexpected app-server request");
    }
  }
}

interface Bridge {
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled_tools: string[];
  tools: Record<string, unknown>;
}

async function callBridge(name: string, bridge: Bridge) {
  const child = spawn(bridge.command, bridge.args, { env: bridge.env });
  const replies = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const request = async (id: number, method: string, params: object) => {
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"
    );
    return JSON.parse((await replies.next()).value as string).result;
  };
  try {
    await request(1, "initialize", {});
    const list = await request(2, "tools/list", {});
    assert.deepEqual(
      list.tools.map((item: { name: string }) => item.name),
      ["read"]
    );
    assert.equal(
      (await request(3, "tools/call", { name: "shell" })).isError,
      true
    );
    const item = {
      type: "mcp_tool_call",
      id: "tc",
      server: name,
      tool: "read"
    };
    send({ type: "item.started", item: { ...item, status: "in_progress" } });
    const result = await request(4, "tools/call", {
      name: "read",
      arguments: { id: "doc" }
    });
    assert.equal(result.content[0].text, "fixture");
    send({
      type: "item.completed",
      item: { ...item, status: scenario === "failed" ? "failed" : "completed" }
    });
  } finally {
    child.kill();
  }
}

async function execute() {
  let input = "";
  for await (const chunk of process.stdin) input += String(chunk);
  const catalog = JSON.parse(
    readFileSync(config.model_catalog_json as string, "utf8")
  );
  writeFileSync(
    join(home, "exec.json"),
    JSON.stringify({ args, config, input, catalog })
  );
  const mcp = config.mcp_servers as Record<
    string,
    Bridge & { enabled: boolean }
  >;
  const servers = Object.entries(mcp).filter(([, server]) => server.enabled);
  assert.equal(servers.length, scenario === "no-tools" ? 0 : 1);
  if (servers[0]) await callBridge(...servers[0]);
  if (scenario === "native-subagent" || scenario === "native-subagent-failed") {
    const child = "child-thread-1";
    const item = {
      type: "collab_tool_call",
      id: "collab-spawn",
      tool: "spawn_agent",
      sender_thread_id: "root-thread",
      receiver_thread_ids: [child],
      prompt: "story_design task",
      agents_states: {
        [child]: { status: "running", message: null }
      },
      status: "in_progress"
    };
    send({ type: "item.started", item });
    send({
      type: "item.updated",
      item: {
        ...item,
        tool: "wait",
        agents_states: {
          [child]: {
            status: scenario === "native-subagent" ? "completed" : "errored",
            message:
              scenario === "native-subagent" ? "child result" : "child failed"
          }
        },
        status: "completed"
      }
    });
  }
  const item = { type: "agent_message", id: "answer", phase: "final_answer" };
  send({ type: "item.updated", item: { ...item, text: "draft" } });
  send({ type: "item.completed", item: { ...item, text: "done" } });
  send({
    type: "turn.completed",
    usage: { input_tokens: 11, output_tokens: 7 }
  });
}

if (basename(process.argv[1]!) === "app-server") await appServer();
else {
  assert.equal(basename(process.argv[1]!), "exec");
  await execute();
}
await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
process.exit(0);

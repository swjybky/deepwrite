/** Offline Pi RPC process. Connects to the real host socket to check attribution. */
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync
} from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
const scenario = process.env.SCENARIO;
const argv = process.argv.slice(2);
const send = (packet: object) =>
  process.stdout.write(JSON.stringify(packet) + "\n");

async function bridge(server: string) {
  const socket = createConnection(process.env[server + "_SOCKET"]!);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  let id = 0;
  const request = async (method: string, params: object = {}) => {
    socket.write(
      JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n"
    );
    return JSON.parse((await lines.next()).value!).result;
  };
  socket.write(
    readFileSync(process.env[server + "_TOKEN_FILE"]!, "utf8").trim() + "\n"
  );
  await request("initialize");
  return {
    list: async () =>
      (await request("tools/list")).tools.map(
        (tool: { name: string }) => tool.name
      ),
    call: (name: string, args: object) =>
      request("tools/call", { name, arguments: args }),
    close: () => socket.destroy()
  };
}
function checkProfile() {
  const dir = process.env.PI_CODING_AGENT_DIR!;
  assert.notEqual(dir, join(process.env.HOME!, "profile"));
  assert(!existsSync(join(dir, "settings.json")));
  assert(!existsSync(join(dir, "extensions")));
  assert.equal(
    existsSync(join(dir, "mcp.json")) &&
      readFileSync(join(dir, "mcp.json"), "utf8").includes('"user"'),
    false
  );
  const auth = JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"));
  assert(!lstatSync(join(dir, "auth.json")).isSymbolicLink());
  const selected = argv.includes("--no-mcp")
    ? "openai-codex"
    : scenario?.startsWith("refresh-github")
      ? "github-copilot"
      : scenario === "env-anthropic"
        ? "anthropic"
        : scenario === "oauth-openrouter"
          ? "openrouter"
          : "openai-codex";
  if (selected === "anthropic")
    assert.equal(auth[selected].key, "$ANTHROPIC_API_KEY");
  else assert.equal(auth[selected].refresh, "");
  assert.equal(Boolean(auth.unrelated), argv.includes("--no-mcp"));
  if (
    scenario === "refresh" ||
    scenario === "refresh-github" ||
    scenario === "refresh-short"
  )
    assert.equal(auth[selected].access, "new-access");
  if (scenario === "refresh-short")
    assert(auth[selected].expires > Date.now() + 5 * 60_000);
  if (scenario === "env" && !argv.includes("--no-mcp")) {
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(process.env.GEMINI_API_KEY, undefined);
  }
  if (scenario === "env-anthropic" && !argv.includes("--no-mcp")) {
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.ANTHROPIC_API_KEY, "test-anthropic");
    assert.equal(process.env.GEMINI_API_KEY, undefined);
  }
  assert(existsSync(join(dir, "models.json")));
}
async function prompt(message: string) {
  assert(message.startsWith("DeepWrite request\n\n/"));
  checkProfile();
  if (
    scenario === "refresh-live" ||
    scenario === "refresh-live-error" ||
    scenario === "refresh-github-live"
  ) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const auth = JSON.parse(
      readFileSync(join(process.env.PI_CODING_AGENT_DIR!, "auth.json"), "utf8")
    );
    const provider =
      scenario === "refresh-github-live" ? "github-copilot" : "openai-codex";
    assert.equal(auth[provider].access, "new-access");
    assert.equal(auth[provider].refresh, "");
  }
  assert(!argv.includes("--no-builtin-tools"));
  assert(argv.includes("builtin:mcp"));
  assert(argv.includes("--approve"));
  const config = readFileSync(
    join(process.env.PI_CODING_AGENT_DIR!, "mcp.json"),
    "utf8"
  );
  assert(config.includes("DEEPWRITE_WORK_SOCKET"));
  assert(!config.includes(process.env.DEEPWRITE_WORK_SOCKET!));
  if (process.env.SOCKET_LOG) {
    writeFileSync(
      process.env.SOCKET_LOG,
      JSON.stringify({
        auth: process.env.DEEPWRITE_PI_AUTH_SOCKET,
        work: process.env.DEEPWRITE_WORK_SOCKET
      })
    );
  }
  const main = await bridge("DEEPWRITE_WORK");
  assert((await main.list()).includes("graph_propose_map"));
  await main.call("read", { id: "intro" });
  if (scenario === "team") {
    assert(argv.includes("only-mapped-subagents"));
    assert(existsSync(".pi/agents/审阅助手.md"));
    const member = await bridge("DEEPWRITE_MEMBER");
    assert(!(await member.list()).includes("graph_propose_map"));
    assert((await member.call("graph_propose_map", {})).isError);
    assert((await member.call("edit", { id: "agents.md" })).isError);
    await member.call("read", { id: "chapter" });
    member.close();
    const tool = { toolName: "subagent", toolCallId: "call-1" };
    send({
      ...tool,
      type: "tool_execution_start",
      args: { agent: "reviewer", task: "核对时间" }
    });
    send({
      ...tool,
      type: "tool_execution_update",
      partialResult: {
        details: {
          progress: [
            {
              agent: "reviewer",
              index: 0,
              task: "[prompt redacted]",
              recentTools: [
                {
                  tool: "mcp__deepwrite_member__read",
                  args: "redacted",
                  endMs: 200
                }
              ],
              toolCount: 1,
              recentOutput: ["九点"]
            }
          ]
        }
      }
    });
    send({
      ...tool,
      type: "tool_execution_end",
      result: {
        details: {
          results: [
            {
              agent: "reviewer",
              index: 0,
              exitCode: 0,
              finalOutput: "九点半",
              usage: { input: 6, output: 3 }
            }
          ]
        }
      }
    });
  } else {
    assert(!config.includes("deepwrite_member"));
    assert(!argv.includes("only-mapped-subagents"));
  }
  // Pi's model edits only after Pi has the member's result. DeepWrite learns of
  // it over stdout, which can arrive after this socket call on Windows.
  const deadline = Date.now() + 5000;
  while (
    (await main.call("edit", { id: "intro" })).isError &&
    scenario === "team" &&
    Date.now() < deadline
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  main.close();
  const delta = "雾港\u2028来信\u2029";
  send({
    type: "message_update",
    assistantMessageEvent: { type: "thinking_delta", delta: "private chain" }
  });
  send({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta }
  });
  const failed = scenario === "auth";
  send({
    type: "message_end",
    message: {
      role: "assistant",
      usage: { input: 9, output: 5 },
      stopReason: failed ? "error" : "stop",
      errorMessage: failed ? "401 sensitive" : undefined
    }
  });
  send({ type: "agent_end" });
  send({ type: "agent_settled" });
}
if (argv[0] === "auth") {
  const provider = argv[3]!;
  assert.deepEqual(argv, [
    "auth",
    "check",
    "--provider",
    provider,
    "--no-extensions",
    "--offline"
  ]);
  assert(scenario?.startsWith("refresh"));
  const path = join(process.env.PI_CODING_AGENT_DIR!, "auth.json");
  mkdirSync(path + ".lock");
  const profile = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(
    profile[provider].refresh,
    provider === "github-copilot" ? "github-private-refresh" : "do-not-expose"
  );
  if (scenario === "refresh-error" || scenario === "refresh-live-error") {
    rmdirSync(path + ".lock");
    process.stderr.write("private token details");
    process.exit(1);
  }
  if (scenario === "refresh-cancel") {
    appendFileSync(process.env.TRACE!, "refresh-start\n");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  Object.assign(profile[provider], {
    access: "new-access",
    refresh: "new-private-refresh",
    expires: Date.now() + (scenario === "refresh-short" ? 60_000 : 60 * 60_000),
    ...(scenario === "refresh-other-account" ? { accountId: "other" } : {})
  });
  writeFileSync(path, JSON.stringify(profile));
  rmdirSync(path + ".lock");
  process.exit(0);
}
assert.deepEqual(argv.slice(0, 2), ["--mode", "rpc"]);
for (const flag of [
  "--no-session",
  "--no-extensions",
  "--no-skills",
  "--no-context-files",
  "--offline"
])
  assert(argv.includes(flag));
const selectedModel = argv.indexOf("--model");
const selected =
  selectedModel < 0 ? "openai-codex/gpt" : argv[selectedModel + 1]!;
const [provider, ...modelIdParts] = selected.split("/");
let model =
  provider === "other"
    ? { provider: "openai-codex", id: "gpt" }
    : { provider, id: modelIdParts.join("/") };
let prior: object | undefined;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, type, message, modelId, provider, cancelled } = JSON.parse(line);
  appendFileSync(process.env.TRACE!, type + "\n");
  const response = { type: "response", id, command: type, success: true };
  if (type === "quit") process.exit(1);
  switch (type) {
    case "first":
      prior = { ...response, data: { order: 1 } };
      break;
    case "second":
      send({ ...response, data: { order: 2 } });
      send(prior!);
      break;
    case "broken":
      process.stdout.write("garbage\n");
      break;
    case "rejected":
      send({ ...response, success: false, error: "sensitive" });
      break;
    case "get_available_models": {
      checkProfile();
      assert(argv.includes("--no-mcp") && argv.includes("--no-tools"));
      const models: Array<{
        provider: string;
        id: string;
        name?: string;
        reasoning?: boolean;
        baseUrl?: string;
      }> = [
        {
          provider: "openai-codex",
          id: "gpt",
          name: "GPT",
          reasoning: true,
          baseUrl: "https://chatgpt.com/backend-api"
        },
        {
          provider: "inhouse",
          id: "api/plain",
          baseUrl: "https://user:secret@relay.inhouse.example:8443/v1?k=1"
        },
        { provider: "inhouse", id: "api/plain" },
        { provider: "bad id", id: "x" }
      ];
      if (scenario === "stale-model")
        models.unshift(
          { provider: "old", id: "missing", name: "stale", reasoning: true },
          { provider: "old", id: "substituted", name: "wrong", reasoning: true }
        );
      send({
        ...response,
        data: { models: scenario === "empty" ? [] : models }
      });
      break;
    }
    case "set_model":
      if (modelId === "missing") {
        send({ ...response, success: false });
        break;
      }
      if (modelId !== "substituted") model = { provider, id: modelId };
      send(response);
      break;
    case "get_state":
      send({ ...response, data: { model, thinkingLevel: "low" } });
      break;
    case "get_available_thinking_levels":
      send({
        ...response,
        data: { levels: ["off", "low", "low", "xhigh", "bad"] }
      });
      break;
    case "get_commands":
      send({
        ...response,
        data: {
          commands: (scenario === "no-policy"
            ? ["mcp"]
            : ["deepwrite-policy", "mcp", "subagents"]
          ).map((name) => ({ name }))
        }
      });
      break;
    case "prompt":
      send(response);
      if (scenario === "hold") {
        send({ type: "agent_start" });
        break;
      }
      if (scenario === "ui") {
        send({ type: "extension_ui_request", method: "confirm", id: "ui-1" });
        break;
      }
      await prompt(message);
      break;
    case "extension_ui_response":
      assert.equal(cancelled, true);
      assert.equal(id, "ui-1");
      send({ type: "agent_settled" });
      break;
    case "clear_queue":
    case "abort":
      break;
    default:
      throw new Error("Unhandled Pi command");
  }
}

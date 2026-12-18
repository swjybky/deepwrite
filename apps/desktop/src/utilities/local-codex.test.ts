import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mcpText } from "./antigravity-mcp";
import { inspectCodex, runCodex } from "./local-codex";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";

let ctx: LocalSdkContext;
let controller: AbortController;

beforeEach(async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "dw-cx-")));
  controller = new AbortController();
  // Node preloads the offline peer before interpreting app-server or exec.
  // This exercises SDK argv/stdin on Windows too, without a CLI installation.
  const peer = new URL("./local-codex-test-support.ts", import.meta.url);
  ctx = {
    executable: process.execPath,
    version: "0.177.4",
    cwd,
    tmp: cwd,
    env: { HOME: cwd, CODEX_HOME: cwd, NODE_OPTIONS: "--import=" + peer.href },
    signal: controller.signal
  };
});
afterEach(async () => {
  controller.abort();
  await rm(ctx.tmp, { recursive: true, force: true, maxRetries: 3 });
});

async function run(scenario = ""): Promise<LocalSdkRun> {
  const snapshot = await inspectCodex(ctx);
  expect(snapshot.state).toBe("ready");
  return {
    ...ctx,
    env: { ...ctx.env, SCENARIO: scenario },
    identity: snapshot.identity!,
    model: "model-1",
    thoughtLevel: "high",
    rules: "private rules",
    prompt: "private story",
    members: [],
    bridgeCommand: process.execPath,
    bridgeEntry: fileURLToPath(
      new URL("../extras/antigravity/bridge-entry.ts", import.meta.url)
    ),
    tools: [
      { name: "read", description: "Read", inputSchema: { type: "object" } }
    ],
    call: vi.fn(async () => mcpText("fixture")),
    text: vi.fn(),
    usage: vi.fn()
  };
}

it("refreshes a changed account, pages visible models and returns only masked metadata", async () => {
  ctx.env.SCENARIO = "rotate";
  const probe = await inspectCodex(ctx);
  expect(probe).toEqual({
    state: "ready",
    auth: "chatgpt",
    account: "s***@e***",
    identity: expect.stringMatching(/^[0-9a-f]{64}$/u),
    models: [
      {
        id: "model-2",
        name: "First",
        thoughtLevels: [{ id: "high", name: "high" }],
        defaultThoughtLevel: "high"
      },
      { id: "second", name: "Second", thoughtLevels: [] }
    ],
    limits: [
      {
        name: "5h",
        remaining: 34,
        resetsAt: new Date(1800000000000).toISOString()
      },
      { name: "7d", remaining: 88 }
    ]
  });
  expect(await readdir(ctx.tmp)).toEqual([]);
});

it.each([
  ["out", "signed_out"],
  ["unknown", "restricted"],
  ["api", "restricted"],
  ["proxy", "restricted"],
  ["managed", "restricted"],
  ["forced", "restricted"],
  ["notify", "restricted"],
  ["denied", "restricted"],
  ["cycle", "incompatible"],
  ["offline", "offline"]
])("fails closed for %s", async (scenario, state) => {
  ctx.env.SCENARIO = scenario;
  const result = await inspectCodex(ctx);
  expect(result).toMatchObject({ state, models: [] });
  expect(JSON.stringify(result)).not.toContain("hidden private data");
});

it("accepts empty placeholders and still checks both global instruction files", async () => {
  await writeFile(join(ctx.env.CODEX_HOME!, "AGENTS.md"), "");
  expect((await inspectCodex(ctx)).state).toBe("ready");
  await writeFile(join(ctx.env.CODEX_HOME!, "AGENTS.override.md"), "outside");
  expect((await inspectCodex(ctx)).state).toBe("restricted");
});

it("does not inherit global instructions or environment credentials", async () => {
  await writeFile(join(ctx.env.CODEX_HOME!, "AGENTS.md"), "outside");
  expect((await inspectCodex(ctx)).state).toBe("restricted");
  ctx.env.OPENAI_API_KEY = "stub";
  expect(await inspectCodex(ctx)).toEqual({ state: "restricted", models: [] });
});

it("uses the selected executable, sends only stdin content, and dispatches via the existing bridge once", async () => {
  const request = await run();
  await runCodex(request);
  expect(request.text).toHaveBeenCalledExactlyOnceWith("done");
  expect(request.usage).toHaveBeenCalledExactlyOnceWith(11, 7);
  expect(request.call).toHaveBeenCalledExactlyOnceWith(
    "read",
    { id: "doc" },
    "main"
  );
  expect(await readdir(ctx.tmp)).toEqual(["exec.json"]);
  const { input, args, config, catalog } = JSON.parse(
    await readFile(join(ctx.tmp, "exec.json"), "utf8")
  );
  expect(input).toBe("private rules\n\nprivate story");
  expect(args.join(" ")).not.toContain("private story");
  expect(JSON.stringify(catalog)).not.toContain("private");
  expect(catalog.models).toMatchObject([
    {
      slug: "model-1",
      default_reasoning_level: "high",
      shell_type: "disabled",
      apply_patch_tool_type: null,
      experimental_supported_tools: [],
      input_modalities: ["text"]
    }
  ]);
  expect(args[args.indexOf("--cd") + 1]).toBe(ctx.cwd);
  expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
  expect(config).toMatchObject({
    notify: [],
    approval_policy: "never",
    web_search: "disabled",
    project_doc_max_bytes: 0,
    features: {
      shell_tool: false,
      unified_exec: false,
      code_mode: false,
      hooks: false,
      plugins: false,
      multi_agent: false
    },
    mcp_servers: { inherited: { enabled: false } }
  });
  const key = Object.keys(config.mcp_servers).find((name) =>
    name.startsWith("deepwrite_")
  )!;
  expect(config.mcp_servers[key]).toMatchObject({
    env: { ELECTRON_RUN_AS_NODE: "1" },
    required: true,
    enabled_tools: ["read"],
    tool_timeout_sec: 90
  });
  expect(config.mcp_servers[key].tools).toEqual({
    read: { approval_mode: "approve" }
  });
});

it("rechecks an initial account notification before starting a turn", async () => {
  const request = await run("init-notice");
  await runCodex(request);
  expect(request.call).toHaveBeenCalledOnce();
  expect(request.text).toHaveBeenCalledExactlyOnceWith("done");
});

it("keeps tool-less roles free of MCP even with an inherited server", async () => {
  const request = await run("no-tools");
  await runCodex({ ...request, tools: [] });
  expect(request.call).not.toHaveBeenCalled();
  expect(request.text).toHaveBeenCalledExactlyOnceWith("done");
});

it("does not treat a failed MCP item followed by turn.completed as success", async () => {
  const request = await run("failed");
  await expect(runCodex(request)).rejects.toThrow("local Codex turn");
  expect(request.call).toHaveBeenCalledTimes(1);
  expect(await readdir(ctx.tmp)).toEqual(["exec.json"]);
});

it("stops before exec on account, tool, model or roster mismatch", async () => {
  const request = await run();
  for (const changes of [
    { identity: "different" },
    { model: "removed" },
    { thoughtLevel: "invalid" },
    { env: { ...ctx.env, SCENARIO: "changed" } },
    { env: { ...ctx.env, SCENARIO: "switch" } },
    { env: { ...ctx.env, SCENARIO: "unstable" } },
    {
      members: [
        {
          nativeName: "member",
          prompt: "private",
          description: "",
          tools: "none" as const
        }
      ]
    }
  ]) {
    await expect(runCodex({ ...request, ...changes })).rejects.toThrow();
    expect(await readdir(ctx.tmp)).toEqual([]);
  }
  expect(request.call).not.toHaveBeenCalled();
}, 15000);

it("revokes an active bridge on abort and ignores late output", async () => {
  const request = await run();
  request.call = async () => {
    controller.abort();
    return mcpText("fixture");
  };
  await expect(runCodex(request)).rejects.toMatchObject({ name: "AbortError" });
  expect(request.text).not.toHaveBeenCalled();
  expect(await readdir(ctx.tmp)).toEqual(["exec.json"]);
});

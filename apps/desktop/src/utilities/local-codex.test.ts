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
import {
  CodexTeamDelegationError,
  inspectCodex,
  runCodex
} from "./local-codex";
import {
  removeCodexAgentRoles,
  writeCodexAgentRoles
} from "./local-codex-config";
import {
  matchUniqueMemberFromPrompt,
  resolveExplicitCodexMembers
} from "./local-codex-threads";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";

let ctx: LocalSdkContext;
let controller: AbortController;
let codexHome: string;

beforeEach(async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "dw-cx-")));
  codexHome = join(cwd, "home");
  await import("node:fs/promises").then(({ mkdir }) =>
    mkdir(codexHome, { recursive: true })
  );
  controller = new AbortController();
  // Node preloads the offline peer before interpreting app-server or exec.
  // This exercises SDK argv/stdin on Windows too, without a CLI installation.
  const peer = new URL("./local-codex-test-support.ts", import.meta.url);
  ctx = {
    executable: process.execPath,
    version: "0.177.4",
    cwd,
    tmp: cwd,
    env: {
      HOME: cwd,
      CODEX_HOME: codexHome,
      NODE_OPTIONS: "--import=" + peer.href
    },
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

it("writes isolated per-run native Codex role overlays and cleans them up", async () => {
  const roles = await writeCodexAgentRoles(ctx.tmp, [
    {
      nativeName: "story_design",
      description: '剧情"设计"专家',
      prompt: "读取相关阶段。\n返回完整方案。",
      tools: "full"
    }
  ]);
  expect(roles.directory).toBeTruthy();
  const rolePath = roles.overrides["agents.story_design.config_file"];
  expect(typeof rolePath).toBe("string");
  expect(roles.overrides["agents.story_design.description"]).toBe(
    '剧情"设计"专家'
  );
  const role = await readFile(String(rolePath), "utf8");
  expect(role).toContain(
    'developer_instructions = "You are a DeepWrite team member.'
  );
  expect(await readdir(codexHome)).toEqual([]);
  await removeCodexAgentRoles(roles.directory);
  expect(await readdir(ctx.tmp)).not.toContain(
    roles.directory!.split(/[\\/]/u).at(-1)
  );
  const empty = await writeCodexAgentRoles(ctx.tmp, []);
  expect(empty).toEqual({ overrides: {} });
});

it("tightens each Codex member's MCP server tools strictly by member.tools tier", async () => {
  const roles = await writeCodexAgentRoles(
    ctx.tmp,
    [
      {
        nativeName: "story_design",
        description: "Story",
        prompt: "",
        tools: "full"
      },
      {
        nativeName: "continuity_reviewer",
        description: "Reviewer",
        prompt: "",
        tools: "read"
      },
      {
        nativeName: "world_keeper",
        description: "掌世者·正文",
        prompt: "",
        tools: "none"
      }
    ],
    {
      serverName: "deepwrite_abc",
      command: process.execPath,
      args: ["/tmp/bridge-entry.js"],
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        DEEPWRITE_AG_MCP_SOCKET: "/tmp/dw.sock",
        DEEPWRITE_AG_MCP_TOKEN_FILE: "/tmp/dw.token"
      },
      toolNames: [
        "list",
        "read",
        "search",
        "edit",
        "write",
        "create",
        "delete",
        "propose_continuity_commit",
        "graph_list",
        "graph_read",
        "graph_propose_patch",
        "propose_distilled_experience",
        "query_book_ranks"
      ]
    }
  );
  const fullRole = await readFile(
    String(roles.overrides["agents.story_design.config_file"]),
    "utf8"
  );
  const fullMcpSection = fullRole.split("[mcp_servers.deepwrite_abc]")[1] ?? "";
  expect(fullRole).toContain(
    `[mcp_servers.deepwrite_abc]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ["/tmp/bridge-entry.js"]\nrequired = true\nenabled = true\nenabled_tools = ["list", "read", "search", "edit", "write", "create", "delete", "propose_continuity_commit", "graph_list", "graph_read", "query_book_ranks"]`
  );
  expect(fullMcpSection).not.toContain("graph_propose_patch");
  expect(fullMcpSection).not.toContain("propose_distilled_experience");

  const readRole = await readFile(
    String(roles.overrides["agents.continuity_reviewer.config_file"]),
    "utf8"
  );
  expect(readRole).toContain(
    `[mcp_servers.deepwrite_abc]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ["/tmp/bridge-entry.js"]\nrequired = true\nenabled = true\nenabled_tools = ["list", "read", "search", "graph_list", "graph_read", "query_book_ranks"]`
  );
  expect(readRole).not.toContain('"edit"');
  expect(readRole).not.toContain('"write"');
  expect(readRole).not.toContain('"create"');
  expect(readRole).not.toContain('"delete"');
  expect(readRole).not.toContain("propose_continuity_commit");

  const noneRole = await readFile(
    String(roles.overrides["agents.world_keeper.config_file"]),
    "utf8"
  );
  expect(noneRole).toContain(
    `[mcp_servers.deepwrite_abc]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ["/tmp/bridge-entry.js"]\nenabled = false\nrequired = false\nenabled_tools = []`
  );
  await removeCodexAgentRoles(roles.directory);

  const readOnlyWithoutReadTools = await writeCodexAgentRoles(
    ctx.tmp,
    [
      {
        nativeName: "review_empty",
        description: "Reviewer",
        prompt: "",
        tools: "read"
      }
    ],
    {
      serverName: "deepwrite_empty",
      command: process.execPath,
      args: ["/tmp/bridge-entry.js"],
      toolNames: ["edit", "delete"]
    }
  );
  const disabledReadRole = await readFile(
    String(
      readOnlyWithoutReadTools.overrides["agents.review_empty.config_file"]
    ),
    "utf8"
  );
  expect(disabledReadRole).toContain(
    `[mcp_servers.deepwrite_empty]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ["/tmp/bridge-entry.js"]\nenabled = false\nrequired = false\nenabled_tools = []`
  );
  await removeCodexAgentRoles(readOnlyWithoutReadTools.directory);
});

it("projects native Codex child lifecycle into the DeepWrite callbacks", async () => {
  const request = await run("native-subagent");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const started: string[] = [];
  const messages: string[] = [];
  const completed: string[] = [];
  request.memberStarted = (id, nativeName, task) =>
    started.push(`${id}:${nativeName}:${task}`);
  request.memberMessage = (id, delta) => messages.push(`${id}:${delta}`);
  request.memberCompleted = (id, summary, status) =>
    completed.push(`${id}:${status}:${summary}`);
  await runCodex(request);
  expect(started).toEqual(["child-thread-1:story_design:story_design task"]);
  expect(messages).toEqual(["child-thread-1:child result"]);
  expect(completed).toEqual(["child-thread-1:completed:child result"]);
});

it("projects a failed native Codex child into the DW error status", async () => {
  const request = await run("native-subagent-failed");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const completed: string[] = [];
  request.memberCompleted = (id, summary, status) =>
    completed.push(`${id}:${status}:${summary}`);
  await runCodex(request);
  expect(completed).toEqual(["child-thread-1:error:child failed"]);
});

it("resolves Chinese role names via explicit mapping and native Codex child thread metadata", async () => {
  const request = await run("native-subagent-chinese-roles");
  request.members = [
    {
      nativeName: "entry-111111111111",
      description: "认知审查 — 长篇一致性和文风检查修订",
      prompt: "审查一致性",
      tools: "read"
    },
    {
      nativeName: "entry-222222222222",
      description: "设计审查 — 核对章卡和剧情逻辑",
      prompt: "核对章卡",
      tools: "read"
    },
    {
      nativeName: "entry-333333333333",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "撰写正文",
      tools: "none"
    }
  ];
  const started: string[] = [];
  const completed: string[] = [];
  request.memberStarted = (id, nativeName, task) =>
    started.push(`${id}:${nativeName}:${task}`);
  request.memberCompleted = (id, summary, status) =>
    completed.push(`${id}:${status}:${summary}`);
  await runCodex(request);
  const { input } = JSON.parse(
    await readFile(join(codexHome, "exec.json"), "utf8")
  );
  expect(input).toContain('"设计审查" -> entry-222222222222');
  expect(input).toContain('"掌世者·正文" -> entry-333333333333');
  expect(started).toEqual([
    "child-design:entry-222222222222:先核对第九十七章章卡",
    "child-body:entry-333333333333:"
  ]);
  expect(completed).toEqual([
    "child-design:completed:章卡核对通过",
    "child-body:completed:第九十七章正文完成"
  ]);
});

it("never guesses by roster order when parent thread, cwd, or prompt role cannot be verified", async () => {
  const request = await run("native-subagent-unverified-role");
  request.members = [
    {
      nativeName: "entry-111111111111",
      description: "认知审查 — 第一位成员",
      prompt: "审查",
      tools: "read"
    },
    {
      nativeName: "entry-222222222222",
      description: "设计审查 — 第二位成员",
      prompt: "设计",
      tools: "read"
    },
    {
      nativeName: "entry-333333333333",
      description: "掌世者·正文 — 第三位成员",
      prompt: "正文",
      tools: "none"
    }
  ];
  const started: string[] = [];
  request.memberStarted = (id, nativeName) =>
    started.push(`${id}:${nativeName}`);
  await runCodex(request);
  expect(started).toEqual([
    "child-wrong-parent:unidentified_codex_role",
    "child-wrong-cwd:unidentified_codex_role",
    "child-ambiguous:unidentified_codex_role",
    "child-empty:unidentified_codex_role"
  ]);
});

it("falls back to unambiguous prompt role identifiers when verified Codex child threads use default or missing agentRole", async () => {
  const request = await run("native-subagent-default-role-prompt");
  request.members = [
    {
      nativeName: "entry-111111111111",
      description: "认知审查 — 第一位成员",
      prompt: "审查",
      tools: "read"
    },
    {
      nativeName: "entry-222222222222",
      description: "设计审查 — 第二位成员",
      prompt: "设计",
      tools: "read"
    },
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 第三位成员",
      prompt: "正文",
      tools: "none"
    }
  ];
  const started: string[] = [];
  request.memberStarted = (id, nativeName) =>
    started.push(`${id}:${nativeName}`);
  await runCodex(request);
  expect(started).toEqual([
    "child-default-rollout:entry-4651dd6af6b2",
    "child-missing-role-sqlite:entry-222222222222",
    "child-default-no-hint:unidentified_codex_role",
    "child-wrong-parent-with-hint:unidentified_codex_role"
  ]);
});

it("surfaces in-flight follow-up instructions as task updates without displaying them as subagent replies", async () => {
  const request = await run("native-subagent-followup-no-echo");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const started: string[] = [];
  const taskUpdates: string[] = [];
  const messages: string[] = [];
  const completed: string[] = [];
  request.memberStarted = (id, nativeName, task) =>
    started.push(`${id}:${nativeName}:${task}`);
  request.memberTaskUpdated = (id, task) => taskUpdates.push(`${id}:${task}`);
  request.memberMessage = (id, delta) => messages.push(`${id}:${delta}`);
  request.memberCompleted = (id, summary, status) =>
    completed.push(`${id}:${status}:${summary}`);
  await runCodex(request);
  expect(started).toEqual(["child-followup-1:story_design:story_design task"]);
  expect(taskUpdates).toEqual([
    "child-followup-1:story_design task\n\n补充指令：把结尾改紧凑",
    "child-followup-1:story_design task\n\n补充指令：把结尾改紧凑\n\n补充指令：第二条补充指令"
  ]);
  expect(messages).toEqual(["child-followup-1:这是子成员的真实回复"]);
  expect(completed).toEqual([
    "child-followup-1:completed:这是子成员的真实回复"
  ]);
});

it("preserves task prompts split across collab_tool_call started and completed events", async () => {
  const request = await run("native-subagent-split-prompts");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const started: string[] = [];
  const taskUpdates: string[] = [];
  request.memberStarted = (id, nativeName, task) =>
    started.push(`${id}:${nativeName}:${task}`);
  request.memberTaskUpdated = (id, task, nativeName) =>
    taskUpdates.push(
      nativeName ? `${id}:${nativeName}:${task}` : `${id}:${task}`
    );
  await runCodex(request);
  expect(started).toEqual([
    "child-split-a:story_design:story_design 第一轮来自 started 的提示词",
    "child-split-b:unidentified_codex_role:"
  ]);
  expect(taskUpdates).toEqual([
    "child-split-b:story_design:story_design 补齐后的任务提示词"
  ]);
});

it("settles unfinished Codex subagents as aborted instead of completed when the parent turn ends early", async () => {
  const request = await run("native-subagent-unfinished-turn");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const completed: Array<{ id: string; status: string; summary: string }> = [];
  request.memberCompleted = (id, summary, status) =>
    completed.push({ id, status, summary });
  await runCodex(request);
  expect(completed).toEqual([
    {
      id: "child-unfinished-1",
      status: "aborted",
      summary: expect.any(String)
    }
  ]);
  expect(completed[0]?.summary.length).toBeGreaterThan(0);
});

it("tracks follow-up tasks on the same Codex child thread as a new round without swallowing replies", async () => {
  const request = await run("native-subagent-second-round");
  request.members = [
    {
      nativeName: "story_design",
      description: "Story design",
      prompt: "Design the story",
      tools: "full"
    }
  ];
  const started: string[] = [];
  const messages: string[] = [];
  const completed: string[] = [];
  request.memberStarted = (id, nativeName, task) =>
    started.push(`${id}:${nativeName}:${task}`);
  request.memberMessage = (id, delta) => messages.push(`${id}:${delta}`);
  request.memberCompleted = (id, summary, status) =>
    completed.push(`${id}:${status}:${summary}`);
  await runCodex(request);
  expect(started).toEqual([
    "child-reused-1:story_design:story_design 第一轮任务",
    "child-reused-1#2:story_design:第二轮追加任务"
  ]);
  expect(messages).toEqual([
    "child-reused-1:第一轮回复",
    "child-reused-1#2:第二轮真实回复"
  ]);
  expect(completed).toEqual([
    "child-reused-1:completed:第一轮回复",
    "child-reused-1#2:completed:第二轮真实回复"
  ]);
});

it("isolates per-run Codex role configs across concurrent works without touching CODEX_HOME/agents", async () => {
  const { mkdir } = await import("node:fs/promises");
  const userAgentsDir = join(codexHome, "agents");
  await mkdir(userAgentsDir, { recursive: true });
  await writeFile(
    join(userAgentsDir, "user_custom.toml"),
    'name = "user_custom"\ndescription = "User"\ndeveloper_instructions = "keep"\n'
  );

  const workA = join(ctx.tmp, "work-a");
  const workB = join(ctx.tmp, "work-b");
  const tmpA = join(ctx.tmp, "tmp-a");
  const tmpB = join(ctx.tmp, "tmp-b");
  await Promise.all([
    mkdir(workA, { recursive: true }),
    mkdir(workB, { recursive: true }),
    mkdir(tmpA, { recursive: true }),
    mkdir(tmpB, { recursive: true })
  ]);

  const baseA = await run("concurrent-roles");
  const baseB = await run("concurrent-roles");
  const runA: LocalSdkRun = {
    ...baseA,
    cwd: workA,
    tmp: tmpA,
    members: [
      {
        nativeName: "role_work_a",
        description: "作品A角色",
        prompt: "仅属于作品A的提示词",
        tools: "read"
      }
    ]
  };
  const runB: LocalSdkRun = {
    ...baseB,
    cwd: workB,
    tmp: tmpB,
    members: [
      {
        nativeName: "role_work_b",
        description: "作品B角色",
        prompt: "仅属于作品B的提示词",
        tools: "none"
      }
    ]
  };

  await Promise.all([runCodex(runA), runCodex(runB)]);

  const observedA = JSON.parse(
    await readFile(join(workA, "observed-roles.json"), "utf8")
  );
  const observedB = JSON.parse(
    await readFile(join(workB, "observed-roles.json"), "utf8")
  );
  expect(observedA.observed.role_work_a).toContain("仅属于作品A的提示词");
  expect(observedA.observed.role_work_b).toBeUndefined();
  expect(observedB.observed.role_work_b).toContain("仅属于作品B的提示词");
  expect(observedB.observed.role_work_a).toBeUndefined();
  expect(await readdir(userAgentsDir)).toEqual(["user_custom.toml"]);
  expect(await readdir(tmpA)).toEqual([]);
  expect(await readdir(tmpB)).toEqual([]);
});

it("matches unambiguous Chinese #mention without colliding with shorter role names and rejects invalid role keys", async () => {
  const members: LocalSdkRun["members"] = [
    {
      nativeName: "entry-short",
      description: "正文 — 短名岗位",
      prompt: "a",
      tools: "none"
    },
    {
      nativeName: "entry-long",
      description: "掌世者·正文 — 正文主笔",
      prompt: "b",
      tools: "none"
    }
  ];
  expect(
    matchUniqueMemberFromPrompt("#掌世者·正文，请写第九十七章", members)
      ?.nativeName
  ).toBe("entry-long");
  expect(
    matchUniqueMemberFromPrompt(
      "掌世者·正文 entry-long，default，零工具，禁止再委派。\n参考 entry-short 的建议",
      members
    )?.nativeName
  ).toBe("entry-long");
  expect(
    matchUniqueMemberFromPrompt("#正文 和 #掌世者·正文 一起写", members)
  ).toBeUndefined();
  await expect(
    writeCodexAgentRoles(ctx.tmp, [
      {
        nativeName: "enabled",
        description: "Reserved",
        prompt: "bad",
        tools: "none"
      }
    ])
  ).rejects.toThrow("Invalid Codex agent role name.");
});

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
  expect(await readdir(codexHome)).toEqual([]);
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
  expect(await readdir(codexHome)).toEqual(["exec.json"]);
  const { input, args, config, catalog } = JSON.parse(
    await readFile(join(codexHome, "exec.json"), "utf8")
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
      multi_agent_v2: false
    },
    agents: { enabled: true },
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
  expect(await readdir(codexHome)).toEqual(["exec.json"]);
});

it("stops before exec on account, tool, model or roster mismatch", async () => {
  const request = await run();
  for (const changes of [
    { identity: "different" },
    { model: "removed" },
    { thoughtLevel: "invalid" },
    { env: { ...ctx.env, SCENARIO: "changed" } },
    { env: { ...ctx.env, SCENARIO: "switch" } },
    { env: { ...ctx.env, SCENARIO: "unstable" } }
  ]) {
    await expect(runCodex({ ...request, ...changes })).rejects.toThrow();
    expect(await readdir(codexHome)).toEqual([]);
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
  expect(await readdir(codexHome)).toEqual(["exec.json"]);
});

it("generates dynamic base_instructions in model_catalog_json for single-agent vs team mode", async () => {
  const single = await run();
  await runCodex(single);
  const singleExec = JSON.parse(
    await readFile(join(codexHome, "exec.json"), "utf8")
  );
  expect(singleExec.catalog.models[0].base_instructions).toContain(
    "Only use the available DeepWrite tools."
  );
  expect(singleExec.catalog.models[0].base_instructions).not.toContain(
    "multi_agent_v1.spawn_agent"
  );

  const team = await run();
  team.members = [
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "撰写正文",
      tools: "none"
    }
  ];
  await runCodex(team);
  const teamExec = JSON.parse(
    await readFile(join(codexHome, "exec.json"), "utf8")
  );
  const teamBase = teamExec.catalog.models[0].base_instructions as string;
  expect(teamBase).toContain("DeepWrite MCP tools");
  expect(teamBase).toContain("multi_agent_v1.spawn_agent");
  expect(teamBase).toContain("multi_agent_v1.send_input");
  expect(teamBase).toContain("multi_agent_v1.wait_agent");
  expect(teamBase).toContain("agent_type");
  expect(teamBase).not.toContain("Only use the available DeepWrite tools.");
});

it("resolves explicit #mentions without colliding with shorter prefixes, headings, URLs, or duplicate names", () => {
  const members: LocalSdkRun["members"] = [
    {
      nativeName: "entry-short",
      description: "设计 — 短名岗位",
      prompt: "a",
      tools: "read"
    },
    {
      nativeName: "entry-long",
      description: "设计审查 — 核对章卡",
      prompt: "b",
      tools: "read"
    },
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "c",
      tools: "none"
    },
    {
      nativeName: "dup-1",
      description: "重名成员 — 一号",
      prompt: "d",
      tools: "read"
    },
    {
      nativeName: "dup-2",
      description: "重名成员 — 二号",
      prompt: "e",
      tools: "read"
    }
  ];

  expect(
    resolveExplicitCodexMembers(
      "请 #设计审查 先核对，再让 #掌世者·正文 写第91章，最后再请 #设计审查 复核。",
      members
    ).map((m) => m.nativeName)
  ).toEqual(["entry-long", "entry-4651dd6af6b2"]);

  expect(
    resolveExplicitCodexMembers(
      "## 掌世者·正文\n参考 https://example.com#设计审查 与 #重名成员",
      members
    )
  ).toEqual([]);

  expect(
    resolveExplicitCodexMembers("请#entry-4651dd6af6b2 写开头", members).map(
      (m) => m.nativeName
    )
  ).toEqual(["entry-4651dd6af6b2"]);
});

it("blocks silent write substitution and fails the turn when an explicitly #mentioned member has no completed receipt", async () => {
  const request = await run("mention-silent-write");
  request.tools = [
    { name: "read", description: "Read", inputSchema: { type: "object" } },
    { name: "edit", description: "Edit", inputSchema: { type: "object" } }
  ];
  request.members = [
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "撰写正文",
      tools: "none"
    }
  ];
  request.prompt = "请 #掌世者·正文 写第91章";
  request.userPrompt = "请 #掌世者·正文 写第91章";

  await expect(runCodex(request)).rejects.toThrow(CodexTeamDelegationError);
  // Read-only preparation is allowed, while silent write substitution is blocked before hitting run.call.
  expect(request.call).toHaveBeenCalledTimes(1);
  expect(request.call).toHaveBeenCalledWith("read", { id: "doc" }, "main");
  const blocked = JSON.parse(
    await readFile(join(codexHome, "blocked-write.json"), "utf8")
  );
  expect(blocked.content[0].text).toContain("Write blocked");
  expect(blocked.content[0].text).toContain("entry-4651dd6af6b2");
  const exec = JSON.parse(await readFile(join(codexHome, "exec.json"), "utf8"));
  expect(exec.input).toContain("Explicitly requested team members");
  expect(exec.input).toContain('"掌世者·正文" -> entry-4651dd6af6b2');
});

it("allows dependent writes and completes the turn once the explicitly #mentioned member returns a real completed receipt", async () => {
  const request = await run("mention-block-then-delegate");
  request.tools = [
    { name: "read", description: "Read", inputSchema: { type: "object" } },
    { name: "edit", description: "Edit", inputSchema: { type: "object" } }
  ];
  request.members = [
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "撰写正文",
      tools: "none"
    }
  ];
  request.prompt = "请 #掌世者·正文 写第91章";
  request.userPrompt = "请 #掌世者·正文 写第91章";

  await runCodex(request);
  const { blocked, allowed } = JSON.parse(
    await readFile(join(codexHome, "recover-write.json"), "utf8")
  );
  expect(blocked.content[0].text).toContain("Write blocked");
  expect(allowed.content[0].text).toBe("fixture");
  expect(request.call).toHaveBeenCalledTimes(2);
  expect(request.call).toHaveBeenNthCalledWith(
    1,
    "read",
    { id: "doc" },
    "main"
  );
  expect(request.call).toHaveBeenNthCalledWith(
    2,
    "edit",
    { id: "chapter-91", content: "第九十一章正文" },
    "main"
  );
});

it("blocks writes before spawning a full-tool #mentioned member, allows child writes while running, and verifies completion", async () => {
  const request = await run("mention-full-member-write");
  request.tools = [
    { name: "read", description: "Read", inputSchema: { type: "object" } },
    { name: "edit", description: "Edit", inputSchema: { type: "object" } }
  ];
  request.members = [
    {
      nativeName: "story_writer",
      description: "剧情写手 — 负责执笔",
      prompt: "执笔",
      tools: "full"
    }
  ];
  request.prompt = "请 #剧情写手 修改第91章";
  request.userPrompt = "请 #剧情写手 修改第91章";

  await runCodex(request);
  const { blockedBeforeSpawn, allowedDuringChild } = JSON.parse(
    await readFile(join(codexHome, "full-write.json"), "utf8")
  );
  expect(blockedBeforeSpawn.content[0].text).toContain("Write blocked");
  expect(allowedDuringChild.content[0].text).toBe("fixture");
  expect(request.call).toHaveBeenCalledTimes(2);
});

it("rejects generic unidentified subagents, failed/unfinished required children, and accepts successful retries", async () => {
  const members: LocalSdkRun["members"] = [
    {
      nativeName: "entry-4651dd6af6b2",
      description: "掌世者·正文 — 负责正文撰写",
      prompt: "撰写正文",
      tools: "none"
    }
  ];

  // Unidentified generic subagent must not satisfy explicit #mention.
  const unidentified = await run("mention-unidentified-only");
  unidentified.members = members;
  unidentified.userPrompt = "请 #掌世者·正文 写第91章";
  await expect(runCodex(unidentified)).rejects.toThrow(
    CodexTeamDelegationError
  );

  // Failed required member must fail receipt check.
  const failedChild = await run("native-subagent-failed");
  failedChild.members = [
    {
      nativeName: "story_design",
      description: "剧情设计 — 负责设计",
      prompt: "设计",
      tools: "full"
    }
  ];
  failedChild.userPrompt = "请 #剧情设计 出大纲";
  await expect(runCodex(failedChild)).rejects.toThrow(CodexTeamDelegationError);

  // Unfinished required member at turn end must fail receipt check.
  const unfinished = await run("native-subagent-unfinished-turn");
  unfinished.members = failedChild.members;
  unfinished.userPrompt = "请 #剧情设计 出大纲";
  await expect(runCodex(unfinished)).rejects.toThrow(CodexTeamDelegationError);

  // First attempt fails, retry succeeds -> receipt satisfied.
  const retried = await run("mention-retry-succeeds");
  retried.members = members;
  retried.userPrompt = "请 #掌世者·正文 写第91章";
  await expect(runCodex(retried)).resolves.toBeUndefined();

  // Historical #mention in run.prompt is ignored when current userPrompt has no #mention.
  const followUpTurn = await run();
  followUpTurn.members = members;
  followUpTurn.prompt =
    "user: 请 #掌世者·正文 写第91章\n\n谢谢，把标题改短一点";
  followUpTurn.userPrompt = "谢谢，把标题改短一点";
  await expect(runCodex(followUpTurn)).resolves.toBeUndefined();
});

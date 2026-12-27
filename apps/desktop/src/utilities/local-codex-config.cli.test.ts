/**
 * Runs the real Codex CLI with a scripted local model. The offline peer in
 * local-codex.test.ts never parses role files or reports MCP callers, so it
 * cannot notice when Codex drops a role or ignores a tool restriction.
 */
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile
} from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpText } from "./antigravity-mcp";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { inspectCodex, runCodex } from "./local-codex";
import { agentProjectFiles } from "./work-mapping-agents";

// The npm launcher is a .cmd file on Windows and cannot be spawned directly.
const codex =
  process.platform === "win32"
    ? undefined
    : (process.env.PATH ?? "")
        .split(delimiter)
        .map((directory) => join(directory, "codex"))
        .find((path) => existsSync(path));

type OutputItem = Record<string, unknown>;
interface ModelTurn {
  /** The whole request, as the model sees it. */
  request: string;
  /** Marker from the member prompt, or "main". */
  agent: string;
  /** Results of this thread's earlier tool calls, oldest first. */
  results: string[];
  deepwrite(tool: string, args: object): OutputItem;
}
type Script = (turn: ModelTurn) => OutputItem | Promise<OutputItem>;

let nextId = 0;
const say = (text: string): OutputItem => ({
  type: "message",
  role: "assistant",
  id: `msg_${++nextId}`,
  content: [{ type: "output_text", text }]
});
const invoke = (namespace: string, name: string, args: object): OutputItem => ({
  type: "function_call",
  id: `fc_${++nextId}`,
  call_id: `call_${nextId}`,
  namespace,
  name,
  arguments: JSON.stringify(args)
});
const team = (name: string, args: object) =>
  invoke("multi_agent_v1", name, args);
const agentIds = (results: string[]) =>
  results.flatMap((result) => /"agent_id":"([^"]+)"/u.exec(result)?.[1] ?? []);

async function serveModel(script: Script, fail: (error: unknown) => void) {
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    if (request.method !== "POST") {
      response.writeHead(404).end();
      return;
    }
    const { input, tools } = JSON.parse(body) as {
      input: { type: string; role?: string; output?: unknown }[];
      tools: { type: string; name: string }[];
    };
    const developer = JSON.stringify(
      input.filter((item) => item.role === "developer")
    );
    const results = input
      .filter((entry) => entry.type === "function_call_output")
      .map(({ output }) =>
        typeof output === "string"
          ? output
          : (output as { text: string }[]).map(({ text }) => text).join("\n")
      );
    const unusable = results.find((result) =>
      /unknown agent_type/u.test(result)
    );
    if (unusable || results.length > 12)
      throw new Error(
        `Codex cannot follow the script: ${unusable ?? results.at(-1)}`
      );
    const item = await script({
      request: JSON.stringify(input),
      agent: /ROLE-[A-Z]+/u.exec(developer)?.[0] ?? "main",
      results,
      deepwrite: (tool, args) =>
        invoke(
          tools.find(({ name }) => /deepwrite/u.test(name))!.name,
          tool,
          args
        )
    });
    const id = `resp_${++nextId}`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { id } },
      { type: "response.output_item.done", output_index: 0, item },
      {
        type: "response.completed",
        response: {
          id,
          usage: {
            input_tokens: 1,
            input_tokens_details: null,
            output_tokens: 1,
            output_tokens_details: null,
            total_tokens: 2
          }
        }
      }
    ])
      response.write(
        `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
      );
    response.end();
  };
  const server = createServer((request, response) => {
    answer(request, response).catch(fail);
  });
  // Refuse the WebSocket transport so Codex falls back to plain HTTP.
  server.on("upgrade", (_request, socket) =>
    socket.end(
      "HTTP/1.1 426 Upgrade Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  return server;
}

const members: LocalSdkRun["members"] = [
  {
    nativeName: "entry-writer",
    description: "掌世者·正文 — 正文撰写",
    prompt: "ROLE-WRITER",
    tools: "full"
  },
  {
    nativeName: "entry-review",
    description: "连续性审校 — 检查矛盾",
    prompt: "ROLE-REVIEW",
    tools: "read"
  },
  {
    nativeName: "entry-preset",
    description: "预设写手 — 固定提示词",
    prompt: "ROLE-PRESET",
    tools: "none"
  }
];

describe.skipIf(!codex)("installed Codex CLI", () => {
  let tmp: string;
  let controller: AbortController;
  let server: Server | undefined;

  beforeEach(async () => {
    tmp = await realpath(await mkdtemp(join(tmpdir(), "dw-cli-")));
    controller = new AbortController();
  });
  afterEach(async () => {
    controller.abort();
    server?.close();
    server?.closeAllConnections();
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  });

  async function run(
    script: Script,
    userPrompt: string,
    call = vi.fn<LocalSdkRun["call"]>(async () => mcpText("done"))
  ) {
    let scriptError: unknown;
    server = await serveModel(script, (error) => {
      scriptError = error;
      controller.abort();
    });
    const { port } = server.address() as AddressInfo;
    const home = join(tmp, "home");
    await mkdir(home);
    const cwd = join(tmp, "星河旧梦");
    const skill = (name: string) =>
      `---\nname: ${name}\ndescription: SKILL-${name}\n---\nBody`;
    // Codex would also load `.agents` if the other agents' files were there.
    const personal = join(tmp, "user", ".agents", "skills", "个人技能");
    for (const { path, content } of [
      ...agentProjectFiles(
        "codex",
        { instructions: "BOOK-RULES", rules: "BOOK-RULES" },
        members.map((member) => ({
          ...member,
          name: member.description.split(" — ")[0]!,
          description: member.description.split(" — ")[1]!
        }))
      ).map((file) => ({ ...file, path: join(cwd, file.path) })),
      ...[".codex", ".claude", ".pi", ".agent"].map((directory) => ({
        path: join(cwd, directory, "skills", "对白打磨", "SKILL.md"),
        content: skill("对白打磨")
      })),
      { path: join(personal, "SKILL.md"), content: skill("个人技能") }
    ]) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    const peer = new URL("./local-codex-cli-test-support.ts", import.meta.url);
    const ctx: LocalSdkContext = {
      executable: process.execPath,
      version: "0.0.0",
      cwd,
      tmp,
      env: {
        HOME: join(tmp, "user"),
        PATH: process.env.PATH!,
        CODEX_HOME: home,
        NODE_OPTIONS: "--import=" + peer.href,
        DW_TEST_CODEX: codex!,
        DW_TEST_MODEL_URL: `http://127.0.0.1:${port}/v1`
      },
      signal: controller.signal
    };
    const snapshot = await inspectCodex(ctx);
    expect(snapshot.state).toBe("ready");
    const log: string[] = [];
    const text = vi.fn<LocalSdkRun["text"]>();
    await runCodex({
      ...ctx,
      identity: snapshot.identity!,
      model: "model-1",
      rules: "",
      skills: ["对白打磨"],
      prompt: userPrompt,
      userPrompt,
      members,
      bridgeCommand: process.execPath,
      bridgeEntry: fileURLToPath(
        new URL("../extras/antigravity/bridge-entry.ts", import.meta.url)
      ),
      tools: ["read", "edit", "propose_distilled_experience"].map((name) => ({
        name,
        description: name,
        inputSchema: { type: "object", properties: { id: { type: "string" } } }
      })),
      call,
      text,
      usage: vi.fn(),
      memberStarted: (_id, role, task) => log.push(`start ${role}: ${task}`),
      memberTaskUpdated: (_id, task) => log.push(`task ${task}`),
      memberCompleted: (_id, summary, status) =>
        log.push(`${status}: ${summary}`)
    }).catch((error: unknown) => {
      throw scriptError ?? error;
    });
    return { log, call, text };
  }

  it("loads every role and enforces each member's DeepWrite tool access", async () => {
    const refused: Record<string, string> = {};
    const { log, call } = await run(({ agent, results, deepwrite }) => {
      const last = results.at(-1) ?? "";
      const step = results.length;
      if (agent === "ROLE-WRITER") {
        if (step === 0) return deepwrite("edit", { id: "by-writer" });
        return say("正文交付");
      }
      if (agent === "ROLE-REVIEW") {
        if (step === 0) return deepwrite("read", { id: "by-review" });
        if (step === 1) return deepwrite("edit", { id: "by-review" });
        refused.review = last;
        return say("审校交付");
      }
      if (agent === "ROLE-PRESET") {
        if (step === 0) return deepwrite("read", { id: "by-preset" });
        refused.preset = last;
        return say("预设交付");
      }
      if (step === 0) return deepwrite("edit", { id: "too-early" });
      if (step === 1) refused.main = last;
      const member = members[step - 1];
      if (member)
        return team("spawn_agent", {
          agent_type: member.nativeName,
          message: `${member.nativeName} 的任务`
        });
      const waiting = agentIds(results).filter(
        (id) => !results.some((result) => result.includes(`"${id}":{`))
      );
      if (waiting.length) return team("wait_agent", { targets: waiting });
      if (!last.includes("done")) return deepwrite("edit", { id: "by-main" });
      return say("汇总");
    }, "请 #掌世者·正文 写第一章");

    expect(log.filter((line) => line.startsWith("start"))).toEqual(
      members.map(
        ({ nativeName }) => `start ${nativeName}: ${nativeName} 的任务`
      )
    );
    expect(
      log.filter((line) => line.startsWith("completed")).toSorted()
    ).toEqual([
      "completed: 审校交付",
      "completed: 正文交付",
      "completed: 预设交付"
    ]);
    const member = { agentId: expect.any(String) };
    expect(call.mock.calls).toHaveLength(3);
    expect(call).toHaveBeenCalledWith("edit", { id: "by-writer" }, member);
    expect(call).toHaveBeenCalledWith("read", { id: "by-review" }, member);
    expect(call).toHaveBeenLastCalledWith("edit", { id: "by-main" }, "main");
    expect(refused.main).toContain("Write blocked");
    expect(refused.review).toContain("read-only");
    expect(refused.preset).toContain("without DeepWrite tools");
  }, 20_000);

  it("loads the book's rules and skills once, and no others", async () => {
    let request = "";
    await run((turn) => {
      request = turn.request;
      return say("好");
    }, "写一段");
    expect(request.split("BOOK-RULES")).toHaveLength(2);
    expect(request.split("SKILL-对白打磨")).toHaveLength(2);
    expect(request).toContain("对白打磨/SKILL.md)");
    expect(request).not.toContain("个人技能");
  }, 20_000);

  it("keeps the turn and its running members after a tool reports an error", async () => {
    const reason = "游标无效，请重新搜索。";
    const seen: string[] = [];
    let mainFailed = () => {};
    const failed = new Promise<void>((resolve) => {
      mainFailed = resolve;
    });
    const { log, text } = await run(
      async ({ agent, results, deepwrite }) => {
        const last = results.at(-1) ?? "";
        if (agent === "ROLE-REVIEW") {
          if (!results.length) return deepwrite("read", { id: "bad" });
          seen.push(last);
          await failed;
          return say("审校交付");
        }
        if (!results.length)
          return team("spawn_agent", {
            agent_type: "entry-review",
            message: "只读评估"
          });
        if (results.length === 1) return deepwrite("read", { id: "bad" });
        if (results.length === 2) {
          seen.push(last);
          mainFailed();
          return team("wait_agent", { targets: agentIds(results) });
        }
        return say("汇总");
      },
      "只读评估",
      vi.fn<LocalSdkRun["call"]>(async () => mcpText(reason, true))
    );
    expect(seen).toEqual([
      expect.stringContaining(reason),
      expect.stringContaining(reason)
    ]);
    expect(log).toEqual([
      "start entry-review: 只读评估",
      "completed: 审校交付"
    ]);
    expect(text).toHaveBeenLastCalledWith("汇总");
  }, 20_000);

  it("waits for the reply to a follow-up instead of accepting the earlier one", async () => {
    let reviewTurns = 0;
    let acknowledged = () => {};
    const idle = new Promise<void>((resolve) => {
      acknowledged = resolve;
    });
    const { log } = await run(async ({ agent, results }) => {
      if (agent === "ROLE-REVIEW") {
        if (reviewTurns++ === 0) {
          setTimeout(acknowledged, 500);
          return say("好的，等你发来原文");
        }
        return say("发现两处矛盾");
      }
      const [child] = agentIds(results);
      if (!child)
        return team("spawn_agent", {
          agent_type: "entry-review",
          message: "检查前两章，原文稍后发送"
        });
      if (results.length === 1) {
        await idle;
        return team("send_input", { target: child, message: "这是原文" });
      }
      if (results.length === 2) return team("wait_agent", { targets: [child] });
      return say("汇总");
    }, "请 #连续性审校 检查前两章");
    expect(log).toEqual([
      "start entry-review: 检查前两章，原文稍后发送",
      "task 检查前两章，原文稍后发送\n\n补充指令：这是原文",
      "completed: 发现两处矛盾"
    ]);
  }, 20_000);
});

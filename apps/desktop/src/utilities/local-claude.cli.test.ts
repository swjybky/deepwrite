/**
 * Runs the real Claude Code CLI with a scripted local model, to notice when it
 * stops loading a book's `.claude` folder, or starts loading something else.
 */
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpText } from "./antigravity-mcp";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { inspectClaude, runClaude } from "./local-claude";
import { agentProjectFiles } from "./work-mapping-agents";

const claude =
  process.platform === "win32"
    ? undefined
    : (process.env.PATH ?? "")
        .split(delimiter)
        .map((directory) => join(directory, "claude"))
        .find((path) => existsSync(path));

interface ModelRequest {
  system: unknown;
  messages: { role: string; content: unknown }[];
  tools?: { name: string }[];
}
type Block =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; input: object };
type Script = (turn: {
  body: string;
  member: boolean;
  /** Tool results so far in this conversation. */
  results: number;
}) => Block;

const say = (text: string): Block => ({ type: "text", text });
const use = (name: string, input: object): Block => ({
  type: "tool",
  name,
  input
});

function serveModel(script: Script, requests: ModelRequest[]) {
  let nextId = 0;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString();
      if (
        request.method !== "POST" ||
        !/^\/v1\/messages(?:\?|$)/u.test(request.url!)
      ) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end("{}");
        return;
      }
      const parsed = JSON.parse(body) as ModelRequest;
      requests.push(parsed);
      const block = script({
        body,
        member: /ROLE-(?:REVIEW|PRESET)/u.test(JSON.stringify(parsed.system)),
        results: body.split('"type":"tool_result"').length - 1
      });
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) =>
        response.write(
          `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
        );
      const id = ++nextId;
      const tool = block.type === "tool";
      send("message_start", {
        message: {
          id: `msg_${id}`,
          type: "message",
          role: "assistant",
          model: "mock",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 }
        }
      });
      send("content_block_start", {
        index: 0,
        content_block: tool
          ? { type: "tool_use", id: `toolu_${id}`, name: block.name, input: {} }
          : { type: "text", text: "" }
      });
      send("content_block_delta", {
        index: 0,
        delta: tool
          ? {
              type: "input_json_delta",
              partial_json: JSON.stringify(block.input)
            }
          : { type: "text_delta", text: block.text }
      });
      send("content_block_stop", { index: 0 });
      send("message_delta", {
        delta: { stop_reason: tool ? "tool_use" : "end_turn" },
        usage: { output_tokens: 1 }
      });
      send("message_stop", {});
      response.end();
    });
  });
  return new Promise<Server>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server))
  );
}

const members: LocalSdkRun["members"] = [
  {
    nativeName: "entry-review",
    description: "审稿人 — 检查矛盾",
    prompt: "ROLE-REVIEW",
    tools: "read"
  },
  {
    nativeName: "entry-writer",
    description: "正文写手 — 写正文",
    prompt: "ROLE-WRITER",
    tools: "full"
  },
  {
    nativeName: "entry-preset",
    description: "预设写手 — 固定提示词",
    prompt: "ROLE-PRESET",
    tools: "none"
  }
];

describe.skipIf(!claude)("installed Claude Code CLI", () => {
  let tmp: string;
  let controller: AbortController;
  let server: Server | undefined;

  beforeEach(async () => {
    tmp = await realpath(await mkdtemp(join(tmpdir(), "dw-claude-cli-")));
    controller = new AbortController();
  });
  afterEach(async () => {
    controller.abort();
    server?.close();
    server?.closeAllConnections();
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  });

  it("loads the book's rules, skills and members once, and no others", async () => {
    const requests: ModelRequest[] = [];
    server = await serveModel(({ body, member, results }) => {
      if (member) {
        if (body.includes("ROLE-PRESET")) return say("写完了");
        if (results === 0) return use("mcp__deepwrite__read_copy", {});
        return say("审完了");
      }
      if (results === 0) return use("Skill", { skill: "对白打磨" });
      if (results === 1)
        return use("Agent", {
          subagent_type: "entry-review",
          description: "审稿",
          prompt: "检查第一章"
        });
      if (results === 2) return use("mcp__deepwrite__edit", {});
      if (results === 3)
        return use("Agent", {
          subagent_type: "entry-preset",
          description: "预设",
          prompt: "按预设写"
        });
      // Members run on. Each result reaches the main agent when it is ready.
      return /审完了/u.test(body) && /写完了/u.test(body)
        ? say("汇总")
        : say("已派发");
    }, requests);
    const { port } = server.address() as AddressInfo;

    const home = join(tmp, "user");
    // The author's own profile is an ancestor of the book, as in real use.
    const cwd = join(home, "works", "星河旧梦");
    const skill = (name: string) =>
      `---\nname: ${JSON.stringify(name)}\ndescription: SKILL-${name}\n---\nBODY-${name}`;
    const files = [
      ...agentProjectFiles(
        "claude-code",
        { instructions: "BOOK-RULES", rules: "BOOK-RULES" },
        members.map((member) => ({
          ...member,
          name: member.description.split(" — ")[0]!,
          description: member.description.split(" — ")[1]!
        }))
      ).map(({ path, content }) => ({ path: join(cwd, path), content })),
      ...[".codex", ".claude", ".pi", ".agent"].map((directory) => ({
        path: join(cwd, directory, "skills", "对白打磨", "SKILL.md"),
        content: skill("对白打磨")
      })),
      {
        path: join(home, ".claude", "skills", "个人技能", "SKILL.md"),
        content: skill("个人技能")
      },
      { path: join(home, ".claude", "CLAUDE.md"), content: "PERSONAL-RULES" },
      {
        path: join(home, ".claude", "rules", "mine.md"),
        content: "PERSONAL-RULES"
      }
    ];
    for (const { path, content } of files) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    // DeepWrite refuses a custom endpoint, so only this launcher knows of it.
    const executable = join(tmp, "claude");
    await writeFile(
      executable,
      `#!/bin/sh\nANTHROPIC_BASE_URL=http://127.0.0.1:${port} exec '${claude}' "$@"\n`
    );
    await chmod(executable, 0o700);

    const env = {
      HOME: home,
      PATH: process.env.PATH!,
      ANTHROPIC_API_KEY: "offline-test"
    };
    const { promisify } = await import("node:util");
    const { execFile } = await import("node:child_process");
    const { stdout } = await promisify(execFile)(claude!, ["--version"], {
      env
    });
    const ctx: LocalSdkContext = {
      executable,
      version: stdout.split(" ")[0]!,
      cwd,
      tmp,
      env,
      signal: controller.signal
    };
    const probe = await inspectClaude(ctx);
    expect(probe.state).toBe("ready");
    const call = vi.fn<LocalSdkRun["call"]>(async () => mcpText("done"));
    const text = vi.fn();
    const log: string[] = [];
    const usage = vi.fn();
    await runClaude({
      ...ctx,
      identity: probe.identity!,
      model: probe.models[0]!.id,
      rules: "ROLE-MAIN",
      skills: ["对白打磨"],
      prompt: "写一段",
      members,
      bridgeCommand: "",
      bridgeEntry: "",
      tools: ["read", "edit", "read_copy"].map((name) => ({
        name,
        description: name,
        inputSchema: { type: "object", properties: {} }
      })),
      call,
      text,
      usage,
      memberStarted: (_id, name) => log.push(`start ${name}`),
      memberMessage: (_id, delta) => log.push(`says ${delta}`),
      memberCompleted: (_id, summary, status) =>
        log.push(`${status}: ${summary}`)
    });

    const main = JSON.stringify(requests[0]);
    expect(main.split("BOOK-RULES")).toHaveLength(2);
    expect(main.split("ROLE-MAIN")).toHaveLength(2);
    expect(main.split("SKILL-对白打磨")).toHaveLength(2);
    expect(/PERSONAL-RULES|个人技能/u.exec(main)?.[0]).toBeUndefined();
    expect(JSON.stringify(requests[1])).toContain("BODY-对白打磨");
    const review = requests.filter((request) =>
      JSON.stringify(request.system).includes("ROLE-REVIEW")
    );
    expect(review[0]!.tools?.map(({ name }) => name).toSorted()).toEqual([
      "mcp__deepwrite__edit",
      "mcp__deepwrite__read",
      "mcp__deepwrite__read_copy"
    ]);
    expect(JSON.stringify(review[0])).not.toContain("BOOK-RULES");
    expect(call.mock.calls).toHaveLength(2);
    expect(call).toHaveBeenCalledWith(
      "read_copy",
      {},
      { agentId: expect.any(String) }
    );
    expect(call).toHaveBeenCalledWith("edit", {}, "main");
    const preset = requests.find((request) =>
      JSON.stringify(request.system).includes("ROLE-PRESET")
    );
    expect(preset?.tools ?? []).toEqual([]);
    for (const [name, reply] of [
      ["entry-review", "审完了"],
      ["entry-preset", "写完了"]
    ]) {
      const steps = [
        `start ${name}`,
        `says ${reply}`,
        `completed: ${reply}`
      ].map((line) => log.indexOf(line));
      expect(steps).not.toContain(-1);
      expect(steps).toEqual(steps.toSorted((a, b) => a - b));
    }
    expect(log).toHaveLength(6);
    expect(text).toHaveBeenLastCalledWith("汇总");
  }, 60_000);
});

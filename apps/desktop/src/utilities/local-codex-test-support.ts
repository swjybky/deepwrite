/** Offline app-server / exec peer for the real TypeScript SDK. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.CODEX_HOME!;
const scenario = process.env.SCENARIO;
const args = process.argv.slice(2);
// `exec` starts in DeepWrite's own folder and is told the book with --cd.
const folder = args.includes("--cd")
  ? args[args.indexOf("--cd") + 1]!
  : process.cwd();
let trusted = false;
const config: Record<string, unknown> = {
  notify: ["outside-command"],
  mcp_servers: { inherited: { enabled: true } },
  chatgpt_base_url: "https://chatgpt.com/backend-api/"
};
for (const [index, arg] of args.entries()) {
  if (arg !== "--config") continue;
  const value = args[index + 1]!;
  // The one inline table: DeepWrite trusts the book it is about to run in.
  if (value.startsWith("projects=")) {
    assert.equal(
      value,
      `projects={${JSON.stringify(folder)}={trust_level="trusted"}}`
    );
    trusted = true;
    continue;
  }
  const path = value.slice(0, value.indexOf("=")).split(".");
  const leaf = path.pop()!;
  let target = config;
  for (const key of path) target = (target[key] ??= {}) as typeof target;
  target[leaf] = JSON.parse(value.slice(value.indexOf("=") + 1));
}

const rootThread = "root-thread";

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
        if (trusted && scenario !== "rules-missing")
          config.developer_instructions = "Book rules";
        send({
          id,
          result: {
            config,
            layers: trusted
              ? [
                  {
                    name: {
                      type: "project",
                      dotCodexFolder: join(process.cwd(), ".codex")
                    },
                    config: {
                      developer_instructions: config.developer_instructions,
                      ...(scenario === "project-extra"
                        ? { model_provider: "elsewhere" }
                        : {})
                    }
                  }
                ]
              : []
          }
        });
        break;
      case "skills/list":
        send({ id, result: { data: [{ cwd: params.cwds[0], skills: [] }] } });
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
      case "thread/read": {
        const storePath = join(home, "threads-fixture.json");
        const threads = existsSync(storePath)
          ? (JSON.parse(readFileSync(storePath, "utf8")) as Record<
              string,
              unknown
            >)
          : {};
        const thread = threads[String(params.threadId)];
        if (thread) send({ id, result: { thread } });
        else send({ id, error: { code: -32602, message: "Thread not found" } });
        break;
      }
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

async function callBridge(name: string, bridge: Bridge, execCwd: string) {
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
      bridge.enabled_tools
    );
    assert.equal(
      (await request(3, "tools/call", { name: "shell" })).isError,
      true
    );
    const callTool = async (
      rpcId: number,
      callId: string,
      toolName: string,
      toolArgs: object,
      threadId = rootThread
    ) => {
      const item = {
        type: "mcp_tool_call",
        id: callId,
        server: name,
        tool: toolName
      };
      send({ type: "item.started", item: { ...item, status: "in_progress" } });
      const result = await request(rpcId, "tools/call", {
        _meta: { threadId },
        name: toolName,
        arguments: toolArgs
      });
      send({
        type: "item.completed",
        item: {
          ...item,
          status: scenario === "failed" ? "failed" : "completed"
        }
      });
      return result;
    };
    const readResult = await callTool(4, "tc", "read", { id: "doc" });
    assert.equal(readResult.content[0].text, "fixture");
    if (scenario === "mention-silent-write") {
      const blocked = await callTool(5, "tc-edit", "edit", {
        id: "chapter-91",
        content: "unauthorized substitution"
      });
      writeFileSync(join(home, "blocked-write.json"), JSON.stringify(blocked));
    }
    if (scenario === "mention-block-then-delegate") {
      const blocked = await callTool(5, "tc-edit-1", "edit", {
        id: "chapter-91",
        content: "too early"
      });
      const sessionDir = join(home, "sessions", "2026", "12", "22");
      mkdirSync(sessionDir, { recursive: true });
      writeFileSync(
        join(sessionDir, "rollout-2026-12-22T00-00-00-child-body-ok.jsonl"),
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "child-body-ok",
            cwd: execCwd,
            agent_role: "entry-4651dd6af6b2",
            source: {
              subagent: {
                thread_spawn: {
                  parent_thread_id: rootThread,
                  depth: 1,
                  agent_role: "entry-4651dd6af6b2"
                }
              }
            }
          }
        }) + "\n"
      );
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id: "rec-spawn",
          tool: "spawn_agent",
          sender_thread_id: rootThread,
          receiver_thread_ids: ["child-body-ok"],
          prompt: "撰写第91章正文",
          agents_states: {
            "child-body-ok": { status: "running", message: null }
          },
          status: "completed"
        }
      });
      // Give the parent consumer a moment to process the spawn event before wait.
      await new Promise((resolve) => setTimeout(resolve, 25));
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id: "rec-wait",
          tool: "wait",
          sender_thread_id: rootThread,
          receiver_thread_ids: ["child-body-ok"],
          prompt: null,
          agents_states: {
            "child-body-ok": {
              status: "completed",
              message: "<交付>第九十一章正文</交付>"
            }
          },
          status: "completed"
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      const allowed = await callTool(6, "tc-edit-2", "edit", {
        id: "chapter-91",
        content: "第九十一章正文"
      });
      writeFileSync(
        join(home, "recover-write.json"),
        JSON.stringify({ blocked, allowed })
      );
    }
    if (scenario === "mention-full-member-write") {
      const blockedBeforeSpawn = await callTool(5, "tc-edit-before", "edit", {
        id: "chapter-91",
        content: "before spawn"
      });
      const sessionDir = join(home, "sessions", "2026", "12", "22");
      mkdirSync(sessionDir, { recursive: true });
      writeFileSync(
        join(sessionDir, "rollout-2026-12-22T00-00-00-child-writer.jsonl"),
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: "child-writer",
            cwd: execCwd,
            agent_role: "story_writer",
            source: {
              subagent: {
                thread_spawn: {
                  parent_thread_id: rootThread,
                  depth: 1,
                  agent_role: "story_writer"
                }
              }
            }
          }
        }) + "\n"
      );
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id: "full-spawn",
          tool: "spawn_agent",
          sender_thread_id: rootThread,
          receiver_thread_ids: ["child-writer"],
          prompt: "story_writer 写第91章",
          agents_states: {
            "child-writer": { status: "running", message: null }
          },
          status: "completed"
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      const allowedDuringChild = await callTool(
        6,
        "tc-edit-child",
        "edit",
        { id: "chapter-91", content: "child direct write" },
        "child-writer"
      );
      const blockedDuringChild = await callTool(7, "tc-edit-during", "edit", {
        id: "chapter-91",
        content: "parent write while the child runs"
      });
      const blockedUnidentified = await callTool(
        8,
        "tc-edit-unknown",
        "edit",
        { id: "chapter-91", content: "unknown thread" },
        "child-unknown"
      );
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id: "full-wait",
          tool: "wait",
          sender_thread_id: rootThread,
          receiver_thread_ids: ["child-writer"],
          prompt: null,
          agents_states: {
            "child-writer": { status: "completed", message: "已提交编辑" }
          },
          status: "completed"
        }
      });
      writeFileSync(
        join(home, "full-write.json"),
        JSON.stringify({
          blockedBeforeSpawn,
          allowedDuringChild,
          blockedDuringChild,
          blockedUnidentified
        })
      );
    }
  } finally {
    child.kill();
  }
}

async function execute() {
  let input = "";
  for await (const chunk of process.stdin) input += String(chunk);
  const cdIndex = args.indexOf("--cd");
  const execCwd =
    cdIndex >= 0 && args[cdIndex + 1] ? args[cdIndex + 1]! : process.cwd();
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
  send({ type: "thread.started", thread_id: rootThread });
  const servers = Object.entries(mcp).filter(([, server]) => server.enabled);
  assert.equal(servers.length, scenario === "no-tools" ? 0 : 1);
  if (servers[0]) await callBridge(...servers[0], execCwd);
  if (scenario === "mention-unidentified-only") {
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "unid-1",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-generic"],
        prompt: "帮我检查一下",
        agents_states: {
          "child-generic": { status: "completed", message: "通用子线程回复" }
        },
        status: "completed"
      }
    });
  }
  if (scenario === "mention-retry-succeeds") {
    const sessionDir = join(home, "sessions", "2026", "12", "22");
    mkdirSync(sessionDir, { recursive: true });
    for (const childId of ["child-try-1", "child-try-2"]) {
      writeFileSync(
        join(sessionDir, `rollout-2026-12-22T00-00-00-${childId}.jsonl`),
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: childId,
            cwd: execCwd,
            agent_role: "entry-4651dd6af6b2",
            source: {
              subagent: {
                thread_spawn: {
                  parent_thread_id: rootThread,
                  depth: 1,
                  agent_role: "entry-4651dd6af6b2"
                }
              }
            }
          }
        }) + "\n"
      );
    }
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "retry-1",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-try-1"],
        prompt: "第一次尝试",
        agents_states: {
          "child-try-1": { status: "errored", message: "临时失败" }
        },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "retry-2",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-try-2"],
        prompt: "重试撰写第91章",
        agents_states: {
          "child-try-2": { status: "completed", message: "重试成功回执" }
        },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent" || scenario === "native-subagent-failed") {
    const child = "child-thread-1";
    const item = {
      type: "collab_tool_call",
      id: "collab-spawn",
      tool: "spawn_agent",
      sender_thread_id: rootThread,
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
  if (scenario === "native-subagent-chinese-roles") {
    writeFileSync(join(home, "state_5.sqlite"), "");
    writeFileSync(
      join(home, "threads-fixture.json"),
      JSON.stringify({
        "child-design": {
          id: "child-design",
          parentThreadId: rootThread,
          cwd: execCwd,
          agentRole: "entry-222222222222",
          source: {
            subAgent: {
              thread_spawn: {
                parent_thread_id: rootThread,
                depth: 1,
                agent_role: "entry-222222222222"
              }
            }
          }
        }
      })
    );

    const sessionDir = join(home, "sessions", "2026", "12", "20");
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      join(sessionDir, "rollout-2026-12-20T00-00-00-child-body.jsonl"),
      JSON.stringify({
        type: "session_meta",
        payload: {
          id: "child-body",
          cwd: execCwd,
          agent_role: "entry-333333333333",
          source: {
            subagent: {
              thread_spawn: {
                parent_thread_id: rootThread,
                depth: 1,
                agent_role: "entry-333333333333"
              }
            }
          }
        }
      }) + "\n"
    );

    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "collab-1",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-design"],
        prompt: "先核对第九十七章章卡",
        agents_states: { "child-design": { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "collab-2",
        tool: "wait",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-design"],
        prompt: null,
        agents_states: {
          "child-design": { status: "completed", message: "章卡核对通过" }
        },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "collab-3",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-body"],
        prompt: null,
        agents_states: { "child-body": { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "collab-4",
        tool: "wait",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-body"],
        prompt: null,
        agents_states: {
          "child-body": { status: "completed", message: "第九十七章正文完成" }
        },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent-unverified-role") {
    writeFileSync(join(home, "state_5.sqlite"), "");
    writeFileSync(
      join(home, "threads-fixture.json"),
      JSON.stringify({
        "child-wrong-parent": {
          id: "child-wrong-parent",
          parentThreadId: "foreign-root",
          cwd: execCwd,
          agentRole: "entry-222222222222",
          source: {
            subAgent: {
              thread_spawn: {
                parent_thread_id: "foreign-root",
                depth: 1,
                agent_role: "entry-222222222222"
              }
            }
          }
        },
        "child-wrong-cwd": {
          id: "child-wrong-cwd",
          parentThreadId: rootThread,
          cwd: join(execCwd, "other-work"),
          agentRole: "entry-333333333333",
          source: {
            subAgent: {
              thread_spawn: {
                parent_thread_id: rootThread,
                depth: 1,
                agent_role: "entry-333333333333"
              }
            }
          }
        }
      })
    );

    for (const [id, child, prompt] of [
      ["u1", "child-wrong-parent", null],
      ["u2", "child-wrong-cwd", null],
      ["u3", "child-ambiguous", "请 #设计审查 和 #掌世者·正文 协同检查"],
      ["u4", "child-empty", null]
    ] as const) {
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id,
          tool: "spawn_agent",
          sender_thread_id: rootThread,
          receiver_thread_ids: [child],
          prompt,
          agents_states: { [child]: { status: "completed", message: "ok" } },
          status: "completed"
        }
      });
    }
  }
  if (scenario === "native-subagent-default-role-prompt") {
    writeFileSync(join(home, "state_5.sqlite"), "");
    writeFileSync(
      join(home, "threads-fixture.json"),
      JSON.stringify({
        "child-missing-role-sqlite": {
          id: "child-missing-role-sqlite",
          parentThreadId: rootThread,
          cwd: execCwd,
          source: {
            subAgent: {
              thread_spawn: {
                parent_thread_id: rootThread,
                depth: 1
              }
            }
          }
        },
        "child-wrong-parent-with-hint": {
          id: "child-wrong-parent-with-hint",
          parentThreadId: "foreign-root",
          cwd: execCwd,
          agentRole: "default",
          source: {
            subAgent: {
              thread_spawn: {
                parent_thread_id: "foreign-root",
                depth: 1,
                agent_role: "default"
              }
            }
          }
        }
      })
    );

    const sessionDir = join(home, "sessions", "2026", "12", "21");
    mkdirSync(sessionDir, { recursive: true });
    for (const child of ["child-default-rollout", "child-default-no-hint"]) {
      writeFileSync(
        join(sessionDir, `rollout-2026-12-21T00-00-00-${child}.jsonl`),
        JSON.stringify({
          type: "session_meta",
          payload: {
            id: child,
            cwd: execCwd,
            agent_role: "default",
            source: {
              subagent: {
                thread_spawn: {
                  parent_thread_id: rootThread,
                  depth: 1,
                  agent_role: "default"
                }
              }
            }
          }
        }) + "\n"
      );
    }

    for (const [id, child, prompt] of [
      [
        "d1",
        "child-default-rollout",
        "掌世者·正文 entry-4651dd6af6b2，default，零工具，禁止再委派。\n〈世界〉\n参考 entry-222222222222 的设计审查意见\n〈/世界〉"
      ],
      [
        "d2",
        "child-missing-role-sqlite",
        "设计审查 entry-222222222222，请核对第九十七章章卡"
      ],
      ["d3", "child-default-no-hint", "只核对这一段，不要改正文"],
      [
        "d4",
        "child-wrong-parent-with-hint",
        "掌世者·正文 entry-4651dd6af6b2，default，零工具，禁止再委派。"
      ]
    ] as const) {
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id,
          tool: "spawn_agent",
          sender_thread_id: rootThread,
          receiver_thread_ids: [child],
          prompt,
          agents_states: { [child]: { status: "completed", message: "ok" } },
          status: "completed"
        }
      });
    }
  }
  if (scenario === "native-subagent-followup-no-echo") {
    const child = "child-followup-1";
    send({
      type: "item.started",
      item: {
        type: "collab_tool_call",
        id: "f1",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "story_design task",
        agents_states: { [child]: { status: "running", message: null } },
        status: "in_progress"
      }
    });
    send({
      type: "item.started",
      item: {
        type: "collab_tool_call",
        id: "f2",
        tool: "send_message",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "补充指令：把结尾改紧凑",
        agents_states: { [child]: { status: "running", message: null } },
        status: "in_progress"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "f2",
        tool: "send_message",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "补充指令：把结尾改紧凑",
        agents_states: { [child]: { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "f3",
        tool: "followup_task",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "第二条补充指令",
        agents_states: { [child]: { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "f4",
        tool: "wait",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: null,
        agents_states: {
          [child]: { status: "completed", message: "这是子成员的真实回复" }
        },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent-split-prompts") {
    const childA = "child-split-a";
    const childB = "child-split-b";
    // Case A: started carries prompt before receiver_thread_ids is populated; completed omits prompt.
    send({
      type: "item.started",
      item: {
        type: "collab_tool_call",
        id: "sp-a",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [],
        prompt: "story_design 第一轮来自 started 的提示词",
        agents_states: {},
        status: "in_progress"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "sp-a",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [childA],
        prompt: null,
        agents_states: { [childA]: { status: "completed", message: "结果A" } },
        status: "completed"
      }
    });
    // Case B: started has receiver_thread_ids with null prompt; completed fills the prompt.
    send({
      type: "item.started",
      item: {
        type: "collab_tool_call",
        id: "sp-b",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [childB],
        prompt: null,
        agents_states: { [childB]: { status: "running", message: null } },
        status: "in_progress"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "sp-b",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [childB],
        prompt: "story_design 补齐后的任务提示词",
        agents_states: { [childB]: { status: "completed", message: "结果B" } },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent-unfinished-turn") {
    const child = "child-unfinished-1";
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "unfin-1",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "story_design task",
        agents_states: { [child]: { status: "running", message: null } },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent-second-round") {
    const child = "child-reused-1";
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "r1-spawn",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "story_design 第一轮任务",
        agents_states: { [child]: { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "r1-wait",
        tool: "wait",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: null,
        agents_states: {
          [child]: { status: "completed", message: "第一轮回复" }
        },
        status: "completed"
      }
    });
    // Round 2 followup where initial snapshot still holds Round 1's completed state
    send({
      type: "item.started",
      item: {
        type: "collab_tool_call",
        id: "r2-followup",
        tool: "followup_task",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "第二轮追加任务",
        agents_states: {
          [child]: { status: "completed", message: "第一轮回复" }
        },
        status: "in_progress"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "r2-followup",
        tool: "followup_task",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: "第二轮追加任务",
        agents_states: { [child]: { status: "running", message: null } },
        status: "completed"
      }
    });
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "r2-wait",
        tool: "wait",
        sender_thread_id: rootThread,
        receiver_thread_ids: [child],
        prompt: null,
        agents_states: {
          [child]: { status: "completed", message: "第二轮真实回复" }
        },
        status: "completed"
      }
    });
  }
  if (scenario === "native-subagent-settled-before-followup") {
    const child = "child-idle-1";
    const collab = (tool: string, prompt: string | null, state: object) =>
      send({
        type: "item.completed",
        item: {
          type: "collab_tool_call",
          id: tool,
          tool,
          sender_thread_id: rootThread,
          receiver_thread_ids: [child],
          prompt,
          agents_states: { [child]: state },
          status: "completed"
        }
      });
    collab("spawn_agent", "story_design 等待原文", {
      status: "pending_init",
      message: null
    });
    collab("send_input", "这是原文", {
      status: "completed",
      message: "好的，等你发来原文"
    });
    collab("wait", null, { status: "completed", message: "发现两处矛盾" });
  }
  if (scenario === "turn-lost-with-running-member") {
    send({
      type: "item.completed",
      item: {
        type: "collab_tool_call",
        id: "spawn",
        tool: "spawn_agent",
        sender_thread_id: rootThread,
        receiver_thread_ids: ["child-running"],
        prompt: "story_design task",
        agents_states: {
          "child-running": { status: "running", message: null }
        },
        status: "completed"
      }
    });
    send({ type: "turn.failed", error: { message: "stream lost" } });
    return;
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

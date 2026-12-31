import type {
  AgentTool,
  AgentToolResult,
  StreamFn
} from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  validateToolArguments,
  type Api,
  type Context,
  type JsonObject,
  type Model
} from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import {
  SubagentCompletedPayloadSchema,
  SubagentStartedPayloadSchema,
  compileDwPreset,
  createBlankDwPreset,
  createDwPresetMember,
  dwPresetMemberSystemPrompt,
  resolveDwPresetSelection,
  type DwPreset
} from "@deepwrite/contracts";
import { dwPresetParentPrompt } from "./prompts-dw-preset";
import { prepareOpenAIToolStrictness } from "./provider-responses-compat";
import { formatDwPresetSummary } from "./subagent-dw-preset";
import { toSubagentRuntimeEvents } from "./subagent-events";
import {
  buildSpawnSubagentTool,
  isSubagentToolProgressDetails,
  type RuntimeSubagentDefinition,
  type SubagentToolDetails,
  type SubagentToolProgress
} from "./subagent-runtime";
import { planSubagentTasks } from "./subagent-task-plan";
import { inspectTranscript } from "./transcript.test-support";
import {
  buildWeMediaWorkspaceTools,
  createWeMediaWorkspaceToolSharedState,
  weMediaReferenceTargets
} from "./wemedia-agent-tools";
import { article } from "./wemedia.test-support";

const REPLY =
  "<推演>世界会往压抑处走。</推演>\n<交付>夜里，他把账本合上。</交付>";

function makePreset(): DwPreset {
  const preset = createBlankDwPreset({
    id: "keeper",
    name: "冷面掌世者",
    personaName: "掌世者甲"
  });
  preset.persona.prompt = "我运转这个世界。";
  preset.persona.dialogue = [
    { speaker: "user", text: "你怎么写？" },
    { speaker: "persona", text: "我只写后果。" }
  ];
  preset.groups = [
    {
      id: "style",
      name: "文笔",
      variants: [
        { id: "plain", name: "冷白描", content: "短句。" },
        { id: "warm", name: "半句情话", content: "留半句。" }
      ]
    }
  ];
  preset.modes = [
    {
      id: "prose",
      name: "写正文",
      instruction: "写出正文。",
      requiredInputs: ["characters", "state"],
      selection: { style: "plain" }
    },
    {
      id: "plot",
      name: "推演剧情",
      instruction: "",
      requiredInputs: [],
      selection: {}
    }
  ];
  return preset;
}

function presetMember(
  overrides: Partial<RuntimeSubagentDefinition> = {}
): RuntimeSubagentDefinition {
  const preset = makePreset();
  return {
    id: "keeper",
    name: "掌世者·落笔",
    description: "运转世界并落笔。",
    systemPrompt: dwPresetMemberSystemPrompt(preset),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: "inherit",
    dwPreset: createDwPresetMember(preset, "prose"),
    ...overrides
  };
}

const plainMember: RuntimeSubagentDefinition = {
  id: "plain",
  name: "普通成员",
  description: "普通。",
  systemPrompt: "做事。",
  enabled: true,
  modelMode: "inherit"
};

function fakeTool(
  name: string,
  properties: Record<string, unknown>,
  respond: (params: Record<string, unknown>) => string | Error
): AgentTool & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const tool = {
    name,
    label: name,
    description: name,
    parameters: Type.Object(properties as never),
    calls,
    execute: async (_id: string, params: unknown) => {
      calls.push(params as Record<string, unknown>);
      const result = respond(params as Record<string, unknown>);
      if (result instanceof Error) throw result;
      return { content: [{ type: "text", text: result }], details: {} };
    }
  };
  return tool as unknown as AgentTool & { calls: Record<string, unknown>[] };
}

function harness(
  options: {
    responses?: ReturnType<typeof fauxAssistantMessage>[];
    definitions?: RuntimeSubagentDefinition[];
    tools?: AgentTool[];
    targets?: { title: string; locator: string }[];
  } = {}
) {
  const faux = fauxProvider({
    api: `dw-preset-${Math.random()}`,
    provider: `dw-preset-${Math.random()}`,
    models: [{ id: "child-model", name: "Child", reasoning: true }],
    tokensPerSecond: 0
  });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(options.responses ?? [fauxAssistantMessage(REPLY)]);
  const contexts: Context[] = [];
  const source = models.streamSimple.bind(models) as StreamFn;
  const streamFn: StreamFn = (model, context, streamOptions) => {
    contexts.push(inspectTranscript(context));
    return source(model, context, streamOptions);
  };
  const buildChildTools = vi.fn(() => options.tools ?? []);
  const tool = buildSpawnSubagentTool({
    parentSessionId: "parent-session",
    model: faux.getModel("child-model") as Model<Api>,
    thinkingLevel: "off",
    streamFn,
    definitions: options.definitions ?? [presetMember(), plainMember],
    buildChildTools,
    ...(options.targets
      ? { listReferenceTargets: async () => options.targets! }
      : {})
  });
  if (!tool) throw new Error("spawn_subagent was not built");
  return { tool, contexts, buildChildTools };
}

async function run(
  tool: NonNullable<ReturnType<typeof buildSpawnSubagentTool>>,
  tasks: unknown[]
) {
  const updates: AgentToolResult<SubagentToolDetails>[] = [];
  const result = await tool.execute(
    "parent-call",
    { tasks } as never,
    undefined,
    (update) => updates.push(update as AgentToolResult<SubagentToolDetails>)
  );
  const progress: SubagentToolProgress[] = updates.flatMap((update) =>
    isSubagentToolProgressDetails(update.details)
      ? [update.details.progress]
      : []
  );
  const text = result.content
    .map((item) => (item.type === "text" ? item.text : ""))
    .join("");
  return { text, progress };
}

const baseTask = {
  subagent_id: "keeper",
  task: "写第十二章的夜晚",
  world: { characters: ["沈既白：冷静。"], state: ["第十一章刚结束。"] }
};

describe("DW preset call arguments", () => {
  it("keeps preset fields optional for mixed teams on Responses and Chat Completions", async () => {
    const { tool, contexts } = harness({
      responses: [fauxAssistantMessage("审阅完成"), fauxAssistantMessage(REPLY)]
    });
    const declaration = {
      type: "function",
      name: tool.name,
      parameters: tool.parameters
    };
    const chat = {
      type: "function",
      function: { name: tool.name, parameters: tool.parameters }
    };
    prepareOpenAIToolStrictness({ tools: [declaration] });
    prepareOpenAIToolStrictness({ tools: [chat] });
    expect(chat.function).toHaveProperty("strict", false);
    expect(chat).not.toHaveProperty("strict");
    expect(declaration).toMatchObject({
      strict: false,
      parameters: {
        properties: {
          tasks: {
            items: {
              anyOf: [
                {
                  required: ["subagent_id", "task"],
                  properties: { subagent_id: { enum: ["plain"] } }
                },
                {
                  required: ["subagent_id", "task"],
                  properties: { subagent_id: { enum: ["keeper"] } }
                }
              ]
            }
          }
        }
      }
    });

    const tasks = [
      { subagent_id: "plain", task: "审阅" },
      { ...baseTask, variants: [{ group: "文笔", variant: null }] }
    ];
    const args = validateToolArguments(tool, {
      type: "toolCall",
      id: "parent-call",
      name: tool.name,
      arguments: { tasks }
    });
    expect(args).toEqual({ tasks });
    const { text } = await run(tool, args.tasks);
    expect(text).toContain("完成 2 个");
    expect(contexts).toHaveLength(2);
    expect(
      contexts.filter((context) => JSON.stringify(context).includes("沈既白"))
    ).toHaveLength(1);
  });

  it("accepts empty preset placeholders in ordinary tasks without affecting the preset in the same batch", async () => {
    const { tool, contexts } = harness({
      responses: [fauxAssistantMessage("审阅完成"), fauxAssistantMessage(REPLY)]
    });
    const review = { key: "check", subagent_id: "plain", task: "审阅" };
    const prepared = tool.prepareArguments!({
      tasks: [
        {
          ...review,
          mode: "default",
          variants: [],
          world: { rules: [], state: null, previous: [] }
        },
        baseTask
      ]
    });
    expect(prepared).toEqual({ tasks: [review, baseTask] });
    const args = validateToolArguments(tool, {
      type: "toolCall",
      id: "parent-call",
      name: tool.name,
      arguments: prepared as JsonObject
    });
    const { text } = await run(tool, args.tasks);
    expect(text).toContain("完成 2 个");
    expect(JSON.stringify(contexts[0])).not.toContain("沈既白");
    expect(JSON.stringify(contexts[1])).toContain("沈既白");
    for (const mode of [null, "", "  "]) {
      expect(
        tool.prepareArguments!({
          tasks: [{ ...review, mode, variants: null, world: {} }]
        })
      ).toEqual({ tasks: [review] });
    }
    const [planned] = planSubagentTasks(
      [{ ...review, mode: null, variants: {}, world: { characters: [" "] } }],
      [plainMember, presetMember()]
    );
    expect(planned).not.toHaveProperty("dwPreset");
  });

  it("retains meaningful and malformed preset fields for rejection, including references", () => {
    const { tool } = harness();
    for (const extra of [
      { mode: "default" },
      { mode: "写正文" },
      { variants: [{ group: "文笔", variant: null }] },
      { world: { rules: ["@ref:世界规则"] } },
      { world: { unknown: [] } }
    ]) {
      const task = { subagent_id: "plain", task: "做事", ...extra };
      const args = tool.prepareArguments!({ tasks: [task] });
      expect(args).toEqual({ tasks: [task] });
      expect(() =>
        validateToolArguments(tool, {
          type: "toolCall",
          id: "parent-call",
          name: tool.name,
          arguments: args as JsonObject
        })
      ).toThrow();
    }
  });

  it("rejects mode, variants and world on a member that is not a preset", () => {
    for (const extra of [
      { mode: "写正文" },
      { variants: [{ group: "文笔", variant: null }] },
      { world: { rules: ["x"] } }
    ]) {
      expect(() =>
        planSubagentTasks(
          [{ subagent_id: "plain", task: "做事", ...extra }],
          [presetMember(), plainMember]
        )
      ).toThrow(/不是 DW 预设成员.*未执行任何任务/u);
    }
  });

  it("parses mode, variants, text and references of a preset member", () => {
    const [task] = planSubagentTasks(
      [
        {
          subagent_id: "keeper",
          task: "写",
          mode: " 推演剧情 ",
          variants: [
            { group: "文笔", variant: "半句情话" },
            { group: "基调", variant: null }
          ],
          world: {
            rules: "@ref:素材库/世界规则",
            characters: ["沈既白：冷静。", "@ref: 沈清  #tail=300"],
            previous: ["@ref:第11章/body#tail=3000"]
          }
        }
      ],
      [presetMember()]
    );
    expect(task!.dwPreset).toEqual({
      mode: "推演剧情",
      variants: { 文笔: "半句情话", 基调: null },
      world: {
        rules: [{ kind: "ref", ref: "素材库/世界规则" }],
        characters: [
          { kind: "text", text: "沈既白：冷静。" },
          { kind: "ref", ref: "沈清", tail: 300 }
        ],
        previous: [{ kind: "ref", ref: "第11章/body", tail: 3000 }]
      }
    });
  });

  it("rejects an unknown world field and a malformed reference", () => {
    const plan = (world: unknown) =>
      planSubagentTasks(
        [{ subagent_id: "keeper", task: "写", world }],
        [presetMember()]
      );
    expect(() => plan({ extra: ["x"] })).toThrow(/没有字段 extra/u);
    expect(() => plan({ rules: ["@ref:"] })).toThrow(/引用写法无效/u);
    expect(() => plan({ rules: ["@ref:#head=100"] })).toThrow(/引用写法无效/u);
    expect(() => plan({ rules: ["@ref:x#tail=0"] })).toThrow(/#tail/u);
    expect(() => plan({ rules: ["@ref:x#head=0"] })).toThrow(/#head/u);
    expect(() => plan({ rules: ["@ref:x#head=100001"] })).toThrow(/#head/u);
    for (const bad of [
      "@ref:第一节#lines=1-50",
      "@ref:第一节#range=1-100",
      "@ref:第一节#head=-10",
      "@ref:第一节#head=abc",
      "@ref:第一节#head=1.5",
      "@ref:第一节#head=",
      "@ref:第一节#tail=-5",
      "@ref:第一节#tail=abc",
      "@ref:第一节#tail=",
      "@ref:第一节#head=100#tail=200",
      "@ref:第一节#head=100 #tail=200"
    ]) {
      expect(() => plan({ rules: [bad] })).toThrow(/#head=字数.*#tail=字数/u);
    }
  });

  it("parses #head references symmetrically with #tail and preserves non-modifier # in titles", () => {
    const [task] = planSubagentTasks(
      [
        {
          subagent_id: "keeper",
          task: "写",
          world: {
            rules: ["@ref:C#入门", "@ref:第#1章"],
            entries: [
              "@ref:05-2·多方对峙、错位交锋与出人意料的破局·正文单章#head=3460",
              "@ref: 沈清  #head=300"
            ]
          }
        }
      ],
      [presetMember()]
    );
    expect(task!.dwPreset?.world).toEqual({
      rules: [
        { kind: "ref", ref: "C#入门" },
        { kind: "ref", ref: "第#1章" }
      ],
      entries: [
        {
          kind: "ref",
          ref: "05-2·多方对峙、错位交锋与出人意料的破局·正文单章",
          head: 3460
        },
        { kind: "ref", ref: "沈清", head: 300 }
      ]
    });
  });

  it("documents both #head and #tail in the world parameter description", () => {
    const { tool } = harness();
    const params = tool.parameters as unknown as {
      properties: {
        tasks: {
          items: {
            anyOf?: { properties: { world?: { description?: string } } }[];
            properties?: { world?: { description?: string } };
          };
        };
      };
    };
    const worldDesc =
      params.properties.tasks.items.anyOf?.find(
        (branch) => branch.properties.world
      )?.properties.world?.description ??
      params.properties.tasks.items.properties?.world?.description ??
      "";
    expect(worldDesc).toContain("#head=");
    expect(worldDesc).toContain("#tail=");
  });

  it("adds the preset fields to the tool schema only when a preset member exists", () => {
    const taskFields = (definitions: RuntimeSubagentDefinition[]) =>
      Object.keys(
        (
          harness({ definitions }).tool.parameters as unknown as {
            properties: {
              tasks: { items: { properties: Record<string, unknown> } };
            };
          }
        ).properties.tasks.items.properties
      );
    expect(taskFields([presetMember()])).toEqual(
      expect.arrayContaining(["mode", "variants", "world"])
    );
    expect(taskFields([plainMember])).not.toContain("world");
  });

  it("lists a preset member in the roster with its modes and variants", () => {
    const { tool } = harness();
    expect(tool.description).toContain(
      "掌世者·落笔 (keeper)［DW 预设·无工具：只看得到 world 世界包；返回推演和交付］"
    );
    expect(tool.description).toContain("搭配：写正文（默认；必填");
    expect(tool.description).toContain("可替换：文笔＝冷白描 | 半句情话");
  });
});

describe("DW preset run", () => {
  it("runs without tools using the compiled system, dialogue first and the world pack last", async () => {
    const { tool, contexts, buildChildTools } = harness();
    const { text, progress } = await run(tool, [baseTask]);

    const preset = makePreset();
    const selection = resolveDwPresetSelection(preset, {
      mode: "prose"
    });
    if (!selection.ok) throw new Error("selection failed");
    const compiled = compileDwPreset(
      preset,
      selection.value,
      {
        characters: "沈既白：冷静。",
        state: "第十一章刚结束。",
        task: "写第十二章的夜晚"
      },
      { dialogueMode: "messages" }
    );
    if (!compiled.ok) throw new Error("compile failed");

    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.systemPrompt).toBe(compiled.value.system);
    expect(contexts[0]!.tools ?? []).toEqual([]);
    expect(
      contexts[0]!.messages.map((message) => [
        message.role,
        typeof message.content === "string"
          ? message.content
          : message.content.map((item) => ("text" in item ? item.text : ""))[0]
      ])
    ).toEqual(compiled.value.messages.map((m) => [m.role, m.content]));
    expect(buildChildTools).not.toHaveBeenCalled();

    expect(text).toBe(
      "【推演】\n世界会往压抑处走。\n\n【交付】\n夜里，他把账本合上。"
    );
    const started = progress.find((item) => item.type === "started");
    expect(started).toMatchObject({
      dwPreset: {
        presetName: "冷面掌世者",
        personaName: "掌世者甲",
        modeName: "写正文",
        variants: [{ group: "文笔", variant: "冷白描" }]
      }
    });
    expect(
      (started as { dwPreset: { world: string } }).dwPreset.world
    ).toContain("沈既白：冷静。");
    const completed = progress.find((item) => item.type === "completed");
    expect(completed).toMatchObject({
      status: "completed",
      dwPreset: {
        deduction: "世界会往压抑处走。",
        delivery: "夜里，他把账本合上。"
      }
    });
  });

  it("applies the call's mode and temporary variants", async () => {
    const { tool, contexts } = harness();
    await run(tool, [
      {
        ...baseTask,
        mode: "推演剧情",
        variants: [{ group: "文笔", variant: "半句情话" }]
      }
    ]);
    expect(contexts[0]!.systemPrompt).toContain("留半句。");
    expect(contexts[0]!.systemPrompt).not.toContain("写出正文。");
  });

  it("ends in error without calling the model when a required input is missing", async () => {
    const { tool, contexts } = harness();
    const { text, progress } = await run(tool, [
      { subagent_id: "keeper", task: "写", world: { state: ["x"] } }
    ]);
    expect(contexts).toHaveLength(0);
    expect(text).toContain("需要世界包里的 characters");
    expect(progress.map((item) => item.type)).toEqual(["started", "completed"]);
    expect(progress.at(-1)).toMatchObject({ status: "error" });
  });

  it("ends in error when the mode or a variant does not exist", async () => {
    const { tool, contexts } = harness();
    const first = await run(tool, [{ ...baseTask, mode: "不存在" }]);
    const second = await run(tool, [
      { ...baseTask, variants: [{ group: "文笔", variant: "没有" }] }
    ]);
    expect(first.text).toContain("搭配「不存在」不存在");
    expect(second.text).toContain("里没有版本「没有」");
    expect(contexts).toHaveLength(0);
  });

  it("fails a reply without a delivery and quotes the start of it", async () => {
    const { tool } = harness({
      responses: [fauxAssistantMessage("我就聊聊，没有交付。")]
    });
    const { text, progress } = await run(tool, [baseTask]);
    expect(text).toContain("没有 <交付> 段");
    expect(text).toContain("我就聊聊，没有交付。");
    expect(progress.at(-1)).toMatchObject({ status: "error" });
  });

  it("warns when the deduction is missing but still returns the delivery", async () => {
    const { tool } = harness({
      responses: [fauxAssistantMessage("<交付>只有交付。</交付>")]
    });
    const { text, progress } = await run(tool, [baseTask]);
    expect(text).toContain("【交付】\n只有交付。");
    expect(progress.at(-1)).toMatchObject({
      status: "completed",
      dwPreset: { warnings: ["输出里没有 <推演> 段。"] }
    });
  });

  it("answers in English headings for an English run", () => {
    expect(formatDwPresetSummary({ deduction: "a", delivery: "b" }, true)).toBe(
      "[Deduction]\na\n\n[Delivery]\nb"
    );
  });

  it("answers from a built-in reply in local Faux mode", async () => {
    const faux = fauxProvider({
      api: "dw-preset-local",
      provider: "dw-preset-local",
      models: [{ id: "m", name: "M", reasoning: true }],
      tokensPerSecond: 0
    });
    const tool = buildSpawnSubagentTool({
      parentSessionId: "parent-session",
      parentRuntime: { provider: "deepwrite", model: "m", mode: "local-faux" },
      model: faux.getModel("m") as Model<Api>,
      thinkingLevel: "off",
      streamFn: (() => {
        throw new Error("the real stream must not be used");
      }) as unknown as StreamFn,
      definitions: [presetMember()],
      buildChildTools: () => []
    });
    const { text } = await run(tool!, [baseTask]);
    expect(text).toMatch(/^【推演】\n本地 Faux 推演/u);
    expect(text).toContain(
      "【交付】\n本地 Faux 交付：已收到需求「写第十二章的夜晚」"
    );
  });
});

describe("DW preset summary limit", () => {
  it("keeps the whole delivery and shortens the deduction", () => {
    const text = formatDwPresetSummary(
      { deduction: "推".repeat(500), delivery: "交".repeat(400) },
      false,
      700
    );
    expect(text.length).toBeLessThanOrEqual(700);
    expect(text).toContain("交".repeat(400));
    expect(text).toContain("推演已截断");
  });

  it("cuts a delivery that alone exceeds the limit and says where the rest is", () => {
    const text = formatDwPresetSummary(
      { deduction: "推".repeat(100), delivery: "交".repeat(1000) },
      false,
      300
    );
    expect(text.length).toBeLessThanOrEqual(300);
    expect(text).toContain("完整交付见运行记录");
    expect(text).not.toContain("推".repeat(100));
  });
});

describe("DW preset references", () => {
  const material = () =>
    fakeTool(
      "query_linked_material_entries",
      { mode: Type.String() },
      (params) =>
        params.entry_name === "素材库/世界规则"
          ? "【素材库/世界规则】（rule，id=m1）\n\n世界规则正文。"
          : "没有找到同名的已附加素材条目。"
    );
  const read = () =>
    fakeTool("read", { kind: Type.String(), id: Type.String() }, (params) =>
      params.id === "sec-1"
        ? "【第十一章】\nkind: draft_section\nid: sec-1\n\n前文一二三四五六七八九十。"
        : new Error("不存在")
    );

  it("resolves material and read references into the world pack", async () => {
    const tools = [material(), read()];
    const { tool, contexts } = harness({ tools });
    const { progress } = await run(tool, [
      {
        subagent_id: "keeper",
        task: "写",
        world: {
          rules: "@ref:素材库/世界规则",
          characters: ["沈既白：冷静。"],
          state: ["第十一章刚结束。"],
          previous: ["@ref:draft_section/sec-1/body#tail=5"]
        }
      }
    ]);
    const pack = contexts[0]!.messages.at(-1)!.content as string;
    expect(pack).toContain("世界规则正文。");
    expect(pack).toContain("七八九十。");
    expect(pack).not.toContain("前文一二三");
    const started = progress.find((item) => item.type === "started") as {
      dwPreset: { world: string };
    };
    expect(started.dwPreset.world).toContain("世界规则正文。");
    expect((tools[1] as { calls: unknown[] }).calls[0]).toEqual({
      kind: "draft_section",
      id: "sec-1",
      document: "body"
    });
  });

  it("fails the task without calling the model when a reference does not exist", async () => {
    const { tool, contexts } = harness({ tools: [material(), read()] });
    const { text, progress } = await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, rules: ["@ref:不存在的文档"] }
      }
    ]);
    expect(contexts).toHaveLength(0);
    expect(text).toContain("引用「不存在的文档」找不到");
    expect(progress.at(-1)).toMatchObject({ status: "error" });
  });

  const titled = (...titles: [string, string][]) =>
    titles.map(([title, locator]) => ({ title, locator }));
  const harnessWithTargets = (
    targets: { title: string; locator: string }[],
    tools: AgentTool[]
  ) => harness({ tools, targets });
  it("resolves a reference by document title through the work directory", async () => {
    const { tool, contexts } = harnessWithTargets(
      titled(["第十一章", "draft_section/sec-1/body"]),
      [material(), read()]
    );
    await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, previous: ["@ref:第十一章#tail=5"] }
      }
    ]);
    const pack = contexts[0]!.messages.at(-1)!.content as string;
    expect(pack).toContain("七八九十。");
    expect(pack).not.toContain("前文一二三");
  });

  it("resolves a long-form title to an id and document", async () => {
    const longRead = fakeTool("read", { id: Type.String() }, (params) =>
      params.id === "chapter_1" && params.document === "body"
        ? "【第1章】\nid: chapter_1\n\n长篇第一章正文。"
        : new Error("不存在")
    );
    const { tool, contexts } = harnessWithTargets(
      titled(["第1章 夜雨", "chapter_1/body"]),
      [longRead]
    );
    await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, previous: ["@ref:第1章 夜雨"] }
      }
    ]);
    expect(contexts[0]!.messages.at(-1)!.content as string).toContain(
      "长篇第一章正文。"
    );
  });

  it("prefers a document title over a material of the same name", async () => {
    const { tool, contexts } = harnessWithTargets(
      titled(["世界规则", "draft_section/sec-1/body"]),
      [material(), read()]
    );
    await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, rules: ["@ref:世界规则#tail=5"] }
      }
    ]);
    expect(contexts[0]!.messages.at(-1)!.content as string).toContain(
      "七八九十。"
    );
  });

  it("fails on two documents with the same title and lists their locators", async () => {
    const { tool, contexts } = harnessWithTargets(
      titled(["沈清", "character/c1"], ["沈清", "draft_section/sec-1/body"]),
      [material(), read()]
    );
    const { text } = await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, characters: ["@ref:沈清"] }
      }
    ]);
    expect(contexts).toHaveLength(0);
    expect(text).toContain("多个文档");
    expect(text).toContain("character/c1");
    expect(text).toContain("draft_section/sec-1/body");
  });

  it("lists the referable titles and material names when a reference is not found", async () => {
    const listing = fakeTool(
      "query_linked_material_entries",
      { mode: Type.String() },
      (params) =>
        params.mode === "list"
          ? "找到 2 条可读素材。\n- 素材库/世界规则 [rule]（id=m1）\n  名称：世界规则\n- 文风样例（id=m2）\n  名称：文风样例"
          : "没有找到同名的已附加素材条目。"
    );
    const many = Array.from({ length: 40 }, (_, index) => ({
      title: `文档${index + 1}`,
      locator: `draft_section/s${index + 1}/body`
    }));
    const { tool, contexts } = harnessWithTargets(many, [listing, read()]);
    const { text } = await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, rules: ["@ref:猜的标题"] }
      }
    ]);
    expect(contexts).toHaveLength(0);
    expect(text).toContain("引用「猜的标题」找不到");
    expect(text).toContain("文档1、文档2");
    expect(text).toContain("文档30（");
    expect(text).not.toContain("文档31");
    expect(text).toContain("共 40 个，仅列前 30 个");
    expect(text).toContain("素材库/世界规则、文风样例");
  });

  it("resolves #head references for documents and materials symmetrically with #tail", async () => {
    const { tool, contexts } = harnessWithTargets(
      titled(["第十一章", "draft_section/sec-1/body"]),
      [material(), read()]
    );
    await run(tool, [
      {
        ...baseTask,
        world: {
          ...baseTask.world,
          rules: ["@ref:素材库/世界规则#head=4"],
          previous: ["@ref:第十一章#head=5", "@ref:第十一章#tail=5"]
        }
      }
    ]);
    const pack = contexts[0]!.messages.at(-1)!.content as string;
    expect(pack).toContain("世界规则");
    expect(pack).not.toContain("世界规则正文。");
    expect(pack).toContain("#### 第十一章\n前文一二三");
    expect(pack).toContain("#### 第十一章\n七八九十。");
  });

  it("ranks close document and material candidates first when more than 30 exist", async () => {
    const materialLines = [
      ...Array.from(
        { length: 32 },
        (_, index) =>
          `- 修仙初圣·正文单章写法分类素材 · 01-${index + 1}·常规铺垫章节 [style]（id=m${index + 1}）`
      ),
      "- 修仙初圣·正文单章写法分类素材 · 05-2·多方对峙、错位交锋与出人意料的破局 [style]（id=m33）",
      "- 修仙初圣·正文单章写法分类素材 · 05-3·终局反杀 [style]（id=m34）"
    ];
    const listing = fakeTool(
      "query_linked_material_entries",
      { mode: Type.String() },
      (params) =>
        params.mode === "list"
          ? `找到 ${materialLines.length} 条可读素材。\n${materialLines.join("\n")}`
          : "没有找到同名的已附加素材条目。"
    );
    const manyDocs = Array.from({ length: 40 }, (_, index) => ({
      title: `文档${index + 1}`,
      locator: `draft_section/s${index + 1}/body`
    }));
    const { tool, contexts } = harnessWithTargets(manyDocs, [listing, read()]);

    const materialMiss = await run(tool, [
      {
        ...baseTask,
        world: {
          ...baseTask.world,
          entries: ["@ref:05-2·多方对峙、错位交锋与出人意料的破局·正文单章"]
        }
      }
    ]);
    expect(contexts).toHaveLength(0);
    expect(materialMiss.text).toContain(
      "修仙初圣·正文单章写法分类素材 · 05-2·多方对峙、错位交锋与出人意料的破局"
    );
    expect(materialMiss.text).toContain("共 34 个");
    const materialSection = materialMiss.text.slice(
      materialMiss.text.indexOf("已关联素材名：")
    );
    expect(materialSection).toMatch(
      /^已关联素材名：修仙初圣·正文单章写法分类素材 · 05-2·多方对峙、错位交锋与出人意料的破局/u
    );

    const docMiss = await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, rules: ["@ref:文档35章"] }
      }
    ]);
    expect(docMiss.text).toMatch(/当前作品可引用的文档标题：文档35、/u);
  });

  const wemedia = (body: string) => {
    const workspace = article(body);
    const state = createWeMediaWorkspaceToolSharedState(workspace);
    return {
      tools: buildWeMediaWorkspaceTools({
        workspace,
        sharedState: state,
        includeAskUserQuestion: false
      }),
      targets: weMediaReferenceTargets(state)
    };
  };

  it("resolves wemedia stage and AGENTS.md references without losing the first paragraph", async () => {
    for (const body of ["只有一段正文。", "首段正文。\n\n第二段正文。"]) {
      const { tools, targets } = wemedia(body);
      const { tool, contexts } = harnessWithTargets(targets, tools);
      await run(tool, [
        {
          ...baseTask,
          world: {
            ...baseTask.world,
            previous: ["@ref:正文", "@ref:AGENTS.md"]
          }
        }
      ]);
      const pack = contexts[0]!.messages.at(-1)!.content as string;
      expect(pack).toContain(body);
      expect(pack).toContain("尽量使用作者的第一人称叙述。");
    }
  });

  it("resolves a wemedia stage tail reference", async () => {
    const { tools, targets } = wemedia("前文一二三四五六七八九十。");
    const { tool, contexts } = harnessWithTargets(targets, tools);
    await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, previous: ["@ref:正文#tail=5"] }
      }
    ]);
    const pack = contexts[0]!.messages.at(-1)!.content as string;
    expect(pack).toContain("七八九十。");
    expect(pack).not.toContain("前文一二三");
  });

  it("fails a wemedia reference instead of truncating a stage over 50000 characters", async () => {
    const { tools, targets } = wemedia("字".repeat(50_001));
    const { tool, contexts } = harnessWithTargets(targets, tools);
    const { text, progress } = await run(tool, [
      {
        ...baseTask,
        world: { ...baseTask.world, previous: ["@ref:正文"] }
      }
    ]);
    expect(contexts).toHaveLength(0);
    expect(text).toContain("引用「正文」读取失败");
    expect(progress.at(-1)).toMatchObject({ status: "error" });
  });

  it("builds the read tools only when a reference needs them", async () => {
    const { tool, buildChildTools } = harness();
    await run(tool, [baseTask]);
    expect(buildChildTools).not.toHaveBeenCalled();
  });
});

describe("DW preset draw", () => {
  it("compares deliveries and returns the selected candidate's whole result", async () => {
    const replies = ["甲", "乙"].map((word, index) =>
      fauxAssistantMessage(
        `<推演>推演${word}</推演><交付>交付${word}${"文".repeat(index)}</交付>`
      )
    );
    const member = presetMember({
      draw: {
        enabled: true,
        count: 2,
        selection: "manual",
        evaluator: { modelMode: "inherit" }
      }
    });
    const faux = fauxProvider({
      api: "dw-preset-draw",
      provider: "dw-preset-draw",
      models: [{ id: "m", name: "M", reasoning: true }],
      tokensPerSecond: 0
    });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses(replies);
    const requests: {
      draw?: { candidates: { id: string; text: string }[] };
    }[] = [];
    const tool = buildSpawnSubagentTool({
      parentSessionId: "parent-session",
      model: faux.getModel("m") as Model<Api>,
      thinkingLevel: "off",
      streamFn: models.streamSimple.bind(models) as StreamFn,
      definitions: [member],
      buildChildTools: () => [],
      requestUserInput: vi.fn(async (request) => {
        requests.push(request as never);
        return {
          sessionId: "parent-session",
          runId: "parent-run",
          requestId: "request_1",
          answers: [{ id: "draw", selectedOptionIds: ["c2"] }]
        };
      })
    });
    const { text } = await run(tool!, [baseTask]);
    const candidates = requests[0]!.draw!.candidates;
    expect(candidates.map((candidate) => candidate.text)).toEqual([
      "交付甲",
      "交付乙文"
    ]);
    expect(text).toContain("【推演】\n推演乙");
    expect(text).toContain("【交付】\n交付乙文");
    expect(text).not.toContain("交付甲");
  });
});

describe("DW preset parent prompt", () => {
  type Parent = Parameters<typeof dwPresetParentPrompt>[0];
  const team = (
    ...definitions: RuntimeSubagentDefinition[]
  ): NonNullable<Parent["subagentDefinitions"]> =>
    definitions.map((definition) => ({
      ...definition,
      agentMode: definition.agentMode ?? "standard"
    }));
  it("appears only when a runnable preset member and spawn_subagent exist", () => {
    const definitions = team(presetMember());
    expect(
      dwPresetParentPrompt({ subagentDefinitions: definitions }, [
        "spawn_subagent"
      ])
    ).toContain("掌世者");
    expect(
      dwPresetParentPrompt(
        { subagentDefinitions: definitions, promptLocale: "en-US" },
        ["spawn_subagent"]
      )
    ).toContain("world keepers");
    expect(
      dwPresetParentPrompt({ subagentDefinitions: definitions }, [
        "spawn_subagent"
      ])
    ).toMatch(/@ref:人物设计[\s\S]*不要写分条的剧情规划[\s\S]*交付原样使用/u);
    expect(
      dwPresetParentPrompt(
        { subagentDefinitions: definitions, promptLocale: "en-US" },
        ["spawn_subagent"]
      )
    ).toMatch(/Do not write itemized plot plans[\s\S]*Use it as delivered/u);
    expect(
      dwPresetParentPrompt({ subagentDefinitions: definitions }, ["read"])
    ).toBe("");
    expect(
      dwPresetParentPrompt(
        { subagentDefinitions: team(presetMember({ enabled: false })) },
        ["spawn_subagent"]
      )
    ).toBe("");
    expect(
      dwPresetParentPrompt({ subagentDefinitions: team(plainMember) }, [
        "spawn_subagent"
      ])
    ).toBe("");
  });
});

describe("DW preset events", () => {
  it("carries the preset info through the event schemas", () => {
    const dwPreset = {
      presetName: "冷面掌世者",
      personaName: "掌世者甲",
      modeName: "写正文",
      variants: [
        { group: "文笔", variant: "冷白描" },
        { group: "基调", variant: null }
      ],
      world: "### 规则\n内容",
      deduction: "推演",
      delivery: "交付",
      warnings: ["提示"]
    };
    const base = {
      parentToolCallId: "call",
      subagentRunId: "run",
      subagentId: "keeper",
      name: "掌世者",
      runtime: { provider: "p", model: "m", mode: "provider" as const },
      type: "started" as const,
      task: "写"
    };
    const source = { sessionId: "s", runId: "r" };
    const [started] = toSubagentRuntimeEvents(
      { ...base, dwPreset },
      source as never,
      base.runtime,
      "message"
    );
    expect(
      SubagentStartedPayloadSchema.parse({
        ...started!.payload,
        ...source
      }).dwPreset
    ).toEqual(dwPreset);
    const [completed] = toSubagentRuntimeEvents(
      {
        ...base,
        type: "completed",
        status: "completed",
        summary: "摘要",
        dwPreset
      },
      source as never,
      base.runtime,
      "message"
    );
    expect(
      SubagentCompletedPayloadSchema.parse({
        ...completed!.payload,
        ...source
      }).dwPreset
    ).toEqual(dwPreset);
  });
});

import {
  describeDwPresetForRoster,
  isGatewayTimeout524Error,
  SUBAGENT_CHILD_RUN_MAX_CONCURRENCY,
  SUBAGENT_DRAW_MAX_COUNT,
  SUBAGENT_DRAW_MIN_COUNT,
  SUBAGENT_DRAW_VARIANT_MAX_LENGTH,
  SUBAGENT_PARALLEL_MAX_CONCURRENCY,
  SUBAGENT_TASK_BATCH_MAX_COUNT
} from "@deepwrite/contracts";
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { isRecord } from "@deepwrite/shared";
import { StringEnum } from "./string-enum";
import { Type, type Static } from "typebox";
import { piStrictToolSampling } from "./pi-tool-schema";
import {
  childRuntime,
  reportUnstartedSubagentTask,
  runSubagentTask,
  type SubagentTaskContext
} from "./subagent-child";
import { runSubagentDrawTask } from "./subagent-draw";
import { textResult } from "./subagent-helpers";
import {
  subagentAgentMode,
  subagentDrawLabel,
  subagentDrawSettings,
  subagentModeLabel,
  subagentsAcceptDrawVariants
} from "./subagent-mode";
import { createConcurrencyLimiter } from "./concurrency-limiter";
import { runSubagentTasks } from "./subagent-scheduler";
import {
  planSubagentTasks,
  SUBAGENT_TASK_MAX_LENGTH
} from "./subagent-task-plan";
import { createSubagentWriteLock } from "./subagent-write-lock";
import { DW_REF_PREFIX, emptyDwPresetFields } from "./subagent-dw-preset-world";
import type {
  BuildSpawnSubagentToolInput,
  RuntimeSubagentDefinition,
  SubagentTaskOutcome,
  SubagentTaskRequest,
  SubagentToolDetails
} from "./subagent-types";
export * from "./subagent-types";
export { buildSubagentSystemPrompt } from "./subagent-helpers";
export { DEFAULT_SUBAGENT_TIMEOUT_MS } from "./subagent-timeout";

const BATCH_RESULT_MAX_LENGTH = 40_000;
// 60 tasks × 600 characters stays within BATCH_RESULT_MAX_LENGTH.
const BATCH_RESULT_MIN_PER_TASK = 600;
const STATUS_LABELS: Record<SubagentTaskOutcome["status"], string> = {
  completed: "已完成",
  error: "失败",
  aborted: "已中止",
  skipped: "已跳过"
};

const worldItems = (description: string) =>
  Type.Optional(Type.Array(Type.String({ minLength: 1 }), { description }));

function dwPresetParameters() {
  return {
    mode: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 120,
        description:
          "仅用于［DW 预设］成员：本次使用的搭配（名称或 id）。不填用成员的默认搭配。"
      })
    ),
    variants: Type.Optional(
      Type.Array(
        Type.Object({
          group: Type.String({ minLength: 1, maxLength: 120 }),
          variant: Type.Union([Type.String({ maxLength: 120 }), Type.Null()])
        }),
        {
          description:
            "仅用于［DW 预设］成员：临时替换某组部件的版本。group 是部件组名或 id，variant 是版本名或 id，null 表示这次不用该组。没写的组按搭配和成员设置。"
        }
      )
    ),
    world: Type.Optional(
      Type.Object(
        {
          rules: worldItems("世界规则。"),
          characters: worldItems("本次涉及的人物。"),
          entries: worldItems("本次涉及的条目（地点、势力、物品等）。"),
          state: worldItems("当前进度：由你从作品现有文档里整理，可选。"),
          previous: worldItems("前文。")
        },
        {
          description: `仅用于［DW 预设］成员的世界包。每个字段是字符串数组，每项是一段文字，或引用 ${DW_REF_PREFIX}文档标题或素材名：运行时会读出原文交给成员，例如 ${DW_REF_PREFIX}人物设计、${DW_REF_PREFIX}第一节#head=3000（只取开头 3000 字）、${DW_REF_PREFIX}第一节#tail=3000（只取末尾 3000 字）；片段后缀仅支持 #head=字数、#tail=字数，或不加后缀读取全文。标题须与作品里的文档标题完全一致，也可写已关联素材的名称；同名时会报错，按提示改。需要原文的地方用引用，不要转述。兼容写法：read 工具的定位 kind/id[/document]；read 没有 kind 参数时写 id[/document]。`
        }
      )
    )
  };
}

function spawnParameters(definitions: readonly RuntimeSubagentDefinition[]) {
  const taskKey = Type.String({
    minLength: 1,
    maxLength: 40,
    pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$"
  });
  // Only teams with an auto-count draw member see the field at all.
  const drawVariants = subagentsAcceptDrawVariants(definitions)
    ? {
        draw_variants: Type.Optional(
          Type.Array(
            Type.String({
              minLength: 1,
              maxLength: SUBAGENT_DRAW_VARIANT_MAX_LENGTH
            }),
            {
              description: `仅用于标有［按需抽卡］的成员。每条写一份候选相对 task 的差异要求，条数就是抽卡份数，${SUBAGENT_DRAW_MIN_COUNT} 到 ${SUBAGENT_DRAW_MAX_COUNT} 条。各份共同的背景和要求写在 task 里，这里只写差异。不需要多个版本时不填，任务只运行一次。`
            }
          )
        )
      }
    : {};
  const plain = definitions
    .filter((member) => !member.dwPreset)
    .map((member) => member.id);
  const presets = definitions
    .filter((member) => member.dwPreset)
    .map((member) => member.id);
  const task = (ids: string[], preset: boolean) =>
    Type.Object(
      {
        key: Type.Optional(
          Type.String({
            ...taskKey,
            description:
              "任务标识，供 depends_on 引用；不填时按位置自动编为 t1、t2……"
          })
        ),
        subagent_id: StringEnum(ids),
        task: Type.String({
          minLength: 1,
          maxLength: SUBAGENT_TASK_MAX_LENGTH
        }),
        depends_on: Type.Optional(
          Type.Array(taskKey, { description: "必须先完成的任务 key。" })
        ),
        ...drawVariants,
        ...(preset ? dwPresetParameters() : {})
      },
      { additionalProperties: false }
    );
  // Keep preset-only fields out of the ordinary task schema, even if a
  // gateway makes every property of an object mandatory.
  const items =
    plain.length && presets.length
      ? Type.Union([task(plain, false), task(presets, true)])
      : presets.length
        ? task(presets, true)
        : task(plain, false);
  const parameters = Type.Object({
    tasks: Type.Array(
      items,
      // The count limit is checked at execution (planSubagentTasks): a schema
      // `maxItems` would reject the whole call before any task ran.
      { minItems: 1 }
    )
  });
  return { parameters, plainIds: new Set(plain) };
}

function spawnDescription(
  definitions: readonly RuntimeSubagentDefinition[],
  parallel: boolean,
  workspaceWrites: boolean,
  maxConcurrency: number
): string {
  return [
    parallel
      ? `调用预先配置的子智能体完成明确、边界清晰的子任务。当前团队已开启并行：互不依赖的任务同时运行，最多 ${maxConcurrency} 个。调用会阻塞到全部任务结束，只返回各任务的最终交接摘要。`
      : "调用预先配置的子智能体完成明确、边界清晰的子任务。tasks 按依赖关系和列表顺序逐个执行；调用会阻塞到全部任务结束，只返回各任务的最终交接摘要。单个委派只需提交一个任务。",
    `单次调用最多 ${SUBAGENT_TASK_BATCH_MAX_COUNT} 个任务；任务多于可同时运行的数量时会自动排队，无需自行分批。`,
    "depends_on 填写必须先完成的任务 key：前置任务失败时本任务跳过，前置交接摘要会自动提供给本任务。每个任务都要独立写清背景与要求，子智能体看不到彼此的过程。",
    ...(parallel && workspaceWrites
      ? [
          "把前后无关的子任务放进同一次调用，让它们并行。并行任务的写入由系统逐个执行，但先后顺序和是否冲突由你安排：不要让并行任务修改同一对象；某任务要读取或接着改另一任务的成果，用 depends_on 排在它后面；新增、删除对象和提交连续性记录要按需要的顺序用 depends_on 串起来。后写的任务发现对象已被改动会被拒绝并要求重读。"
        ]
      : []),
    ...(definitions.some(
      (definition) => subagentAgentMode(definition) !== "standard"
    )
      ? [
          "带［纯净］标记的成员是受限运行模式：只读成员不能修改作品，无工具成员既看不到作品与素材也不能调用任何工具，需要写入时交给常规成员，或自行根据它们的交接摘要写入。"
        ]
      : []),
    ...(subagentsAcceptDrawVariants(definitions)
      ? [
          `带［按需抽卡］标记的成员由你决定每次抽几份：用户指明了份数或差异方向，就照用户的写；只说了份数，由你拟定互不相同、贴合任务的方向；用户没提但任务明显值得多试（标题、开头、关键段落的不同处理），可以自行决定份数，宁少勿多。用户要的份数超过 ${SUBAGENT_DRAW_MAX_COUNT}，按 ${SUBAGENT_DRAW_MAX_COUNT} 份执行，并在回复里告诉用户。draw_variants 写的是同一任务的不同处理方向（语气、节奏、视角、切入点、篇幅），不同的任务拆成多个 task；不要在 task 里要求成员给几个版本。`
        ]
      : []),
    ...(definitions.some((definition) => definition.dwPreset)
      ? [
          "只有带［DW 预设］标记的成员可以使用 world、mode、variants。给普通成员派任务时省略这三个字段，把背景和要求写进 task。"
        ]
      : []),
    "用户消息里写作 #成员名 的是点名：对应工作必须交给该成员，不要自己做或改派他人。",
    "可用子智能体：",
    ...definitions.map((definition) => {
      const draw = subagentDrawSettings(definition);
      const drawLabel = draw ? subagentDrawLabel(draw) : "";
      if (definition.dwPreset) {
        return `- ${definition.name} (${definition.id})${describeDwPresetForRoster(definition.dwPreset.preset, { defaultMode: definition.dwPreset.defaultMode, ...(definition.dwPreset.enabledModes ? { enabledModes: definition.dwPreset.enabledModes } : {}) })}${drawLabel}\n  ${definition.description}`;
      }
      const label = subagentModeLabel(subagentAgentMode(definition));
      return `- ${definition.name} (${definition.id})${label ?? ""}${drawLabel}：${definition.description}`;
    })
  ].join("\n");
}

function normalizeSpawnTask(value: unknown, plainIds: ReadonlySet<string>) {
  if (!isRecord(value)) return value;
  const { write_scope: _legacy, ...task } = value;
  if (
    typeof task.subagent_id === "string" &&
    plainIds.has(task.subagent_id) &&
    emptyDwPresetFields(task)
  ) {
    delete task.mode;
    delete task.variants;
    delete task.world;
  }
  if (isRecord(task.world)) {
    task.world = Object.fromEntries(
      Object.entries(task.world).map(([field, entry]) => [
        field,
        typeof entry === "string" ? [entry] : entry
      ])
    );
  }
  return task;
}

/** Older conversations called the tool with one flat task or `write_scope`. */
function normalizeSpawnArguments(
  args: unknown,
  plainIds: ReadonlySet<string>
): unknown {
  if (typeof args !== "object" || args === null) return args;
  if ("tasks" in args) {
    return {
      ...args,
      tasks: Array.isArray(args.tasks)
        ? args.tasks.map((task: unknown) => normalizeSpawnTask(task, plainIds))
        : args.tasks
    };
  }
  const legacy = args as Record<string, unknown>;
  if (legacy.subagent_id === undefined) return args;
  return {
    tasks: [
      {
        subagent_id: legacy.subagent_id,
        task: legacy.task,
        ...(legacy.library_id !== undefined
          ? { library_id: legacy.library_id }
          : {})
      }
    ]
  };
}

function formatSpawnResult(
  tasks: readonly SubagentTaskRequest[],
  outcomes: ReadonlyMap<string, SubagentTaskOutcome>
): string {
  if (tasks.length === 1) return outcomes.get(tasks[0]!.key)!.summary;
  const counts = new Map<SubagentTaskOutcome["status"], number>();
  for (const outcome of outcomes.values()) {
    counts.set(outcome.status, (counts.get(outcome.status) ?? 0) + 1);
  }
  const perTask = Math.max(
    BATCH_RESULT_MIN_PER_TASK,
    Math.floor(BATCH_RESULT_MAX_LENGTH / tasks.length)
  );
  return [
    `子智能体任务已全部结束：共 ${tasks.length} 个，完成 ${counts.get("completed") ?? 0} 个，失败 ${counts.get("error") ?? 0} 个，中止 ${counts.get("aborted") ?? 0} 个，跳过 ${counts.get("skipped") ?? 0} 个。`,
    ...tasks.map((task) => {
      const outcome = outcomes.get(task.key)!;
      const summary =
        outcome.summary.length > perTask
          ? `${outcome.summary.slice(0, perTask)}…（已截断）`
          : outcome.summary;
      return `【${task.key}｜${task.definition.name}｜${STATUS_LABELS[outcome.status]}】\n${summary}`;
    })
  ].join("\n\n");
}

/**
 * Builds the sole delegation capability exposed to a parent creative-workspace
 * agent. One call submits a task list; every task runs in a fresh, uncached
 * child Agent, concurrently only when the team enables parallel mode.
 */
export function buildSpawnSubagentTool(
  input: BuildSpawnSubagentToolInput
): AgentTool | undefined {
  const definitions = input.definitions.filter(
    (definition) => definition.enabled
  );
  if (definitions.length === 0 || (input.depth ?? 0) > 0) return undefined;
  const parallel = input.parallel === true;
  const maxConcurrency = parallel
    ? (input.maxConcurrency ?? SUBAGENT_PARALLEL_MAX_CONCURRENCY)
    : 1;
  const workspaceWrites = input.workspaceAccess !== "none";
  const { parameters, plainIds } = spawnParameters(definitions);

  const tool: AgentTool<typeof parameters, SubagentToolDetails> = {
    name: "spawn_subagent",
    label: "调用子智能体",
    description: spawnDescription(
      definitions,
      parallel,
      workspaceWrites,
      maxConcurrency
    ),
    parameters,
    ...piStrictToolSampling(parameters),
    prepareArguments: (args) =>
      normalizeSpawnArguments(args, plainIds) as Static<typeof parameters>,
    executionMode: "sequential",
    execute: async (
      parentToolCallId: string,
      params,
      signal?: AbortSignal,
      onUpdate?: (partialResult: AgentToolResult<SubagentToolDetails>) => void
    ): Promise<AgentToolResult<SubagentToolDetails>> => {
      signal = input.parentSignal
        ? AbortSignal.any([input.parentSignal, ...(signal ? [signal] : [])])
        : signal;
      signal?.throwIfAborted();
      if ((input.depth ?? 0) !== 0) {
        throw new Error("子智能体不允许递归调用 spawn_subagent。");
      }
      const normalized = normalizeSpawnArguments(params, plainIds) as {
        tasks?: unknown;
      };
      const tasks = planSubagentTasks(normalized.tasks, definitions);
      if (tasks.length > 1) {
        // Queued cards show member names and final ordering at once.
        onUpdate?.(
          textResult(`已排定 ${tasks.length} 个子任务。`, {
            kind: "subagent-progress",
            progress: {
              type: "planned",
              parentToolCallId,
              tasks: tasks.map((request) => ({
                index: request.index,
                key: request.key,
                dependsOn: [...request.dependsOn],
                subagentId: request.definition.id,
                name: request.definition.name,
                task: request.task,
                runtime: childRuntime(input, request),
                ...(request.draw ? { drawCount: request.draw.count } : {})
              }))
            }
          })
        );
      }
      const writeLock = createSubagentWriteLock();
      const limiter = createConcurrencyLimiter(
        SUBAGENT_CHILD_RUN_MAX_CONCURRENCY
      );
      const contextFor = (
        request: SubagentTaskRequest
      ): SubagentTaskContext => ({
        parentToolCallId,
        request,
        ...(tasks.length > 1
          ? {
              batchTask: {
                index: request.index,
                key: request.key,
                dependsOn: [...request.dependsOn]
              }
            }
          : {}),
        ...(signal ? { signal } : {}),
        writeLock,
        ...(onUpdate ? { onUpdate } : {})
      });
      const outcomes = await runSubagentTasks({
        tasks,
        maxConcurrency,
        ...(signal ? { signal } : {}),
        shouldDegradeConcurrency: (outcome) =>
          outcome.status === "error" &&
          isGatewayTimeout524Error(outcome.summary),
        onConcurrencyDegraded: () => limiter.setCapacity(1),
        runTask: (request, handoffs) => {
          const settings = subagentDrawSettings(request.definition);
          return request.draw && settings
            ? runSubagentDrawTask(
                input,
                contextFor(request),
                handoffs,
                settings,
                request.draw,
                limiter
              )
            : limiter.run(() =>
                runSubagentTask(input, contextFor(request), handoffs)
              );
        },
        settleUnstarted: (request, outcome) =>
          reportUnstartedSubagentTask(input, contextFor(request), outcome)
      });
      return textResult(formatSpawnResult(tasks, outcomes), {
        kind: "subagent-result"
      });
    }
  };
  return tool;
}

import {
  Agent,
  type AgentMessage,
  type StreamFn
} from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  type AssistantMessage,
  type UserMessage
} from "@earendil-works/pi-ai";
import {
  DW_PRESET_TEST_RAW_MAX_CHARACTERS,
  SUBAGENT_DW_PRESET_TEXT_MAX_LENGTH,
  compileDwPreset,
  parseDwPresetOutput,
  resolveDwPresetSelection,
  type AgentDwPresetTestRunPayload,
  type AgentUsage,
  type CompiledDwPreset,
  type DwPresetTestRunResult,
  type DwPresetOutputValue,
  type SubagentDwPreset
} from "@deepwrite/contracts";
import { DEEPWRITE_FAUX_RUNTIME } from "./faux-local";
import { buildProviderRuntime, toPiThinkingLevel } from "./provider-runtime";
import { traceSubagentStream } from "./subagent-call-trace";
import {
  runtimeFromConfig,
  SUBAGENT_SUMMARY_MAX_LENGTH
} from "./subagent-helpers";
import {
  runSubagentLifecycle,
  type SubagentLifecycleInput,
  type SubagentResultShape
} from "./subagent-lifecycle";
import {
  resolveSubagentModel,
  withoutProviderRetries,
  type ResolvedSubagentModel
} from "./subagent-model";
import { resolveDwPresetWorld } from "./subagent-dw-preset-world";
import type {
  BuildSpawnSubagentToolInput,
  SubagentProgressBase,
  SubagentTaskOutcome,
  SubagentToolProgress
} from "./subagent-types";
import type { SubagentTaskContext } from "./subagent-child";

const RAW_REPLY_PREVIEW_LENGTH = 2_000;
const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
};

const SUMMARY_TEXT = {
  "zh-CN": {
    deduction: "【推演】",
    delivery: "【交付】",
    deductionCut: "…（推演已截断，完整推演见运行记录）",
    deductionOmitted: "（因篇幅省略，完整推演见运行记录）",
    deliveryCut: "…（交付已截断，完整交付见运行记录）",
    missingDelivery:
      "掌世者的输出里没有 <交付> 段，没有拿到可用的交付，可以重试。",
    rawReply: "原文前 2000 字："
  },
  "en-US": {
    deduction: "[Deduction]",
    delivery: "[Delivery]",
    deductionCut:
      "…(deduction truncated; see the run record for the full text)",
    deductionOmitted: "(omitted for length; see the run record)",
    deliveryCut: "…(delivery truncated; see the run record for the full text)",
    missingDelivery:
      "The reply has no <交付> segment, so there is no usable delivery. Retrying may help.",
    rawReply: "First 2000 characters of the reply:"
  }
} as const;

/** Over the summary limit the delivery stays whole and the deduction gives way. */
export function formatDwPresetSummary(
  value: DwPresetOutputValue,
  english: boolean,
  limit = SUBAGENT_SUMMARY_MAX_LENGTH
): string {
  const text = SUMMARY_TEXT[english ? "en-US" : "zh-CN"];
  const head = `${text.deduction}\n`;
  const middle = `\n\n${text.delivery}\n`;
  const frame = head.length + middle.length;
  const { deduction, delivery } = value;
  if (frame + deduction.length + delivery.length <= limit)
    return `${head}${deduction}${middle}${delivery}`;
  const deductionRoom = limit - frame - delivery.length;
  if (deductionRoom >= 0) {
    const cut =
      deductionRoom >= text.deductionCut.length
        ? `${deduction.slice(0, deductionRoom - text.deductionCut.length)}${text.deductionCut}`
        : "";
    return `${head}${cut}${middle}${delivery}`;
  }
  const room = limit - frame - text.deductionOmitted.length;
  return `${head}${text.deductionOmitted}${middle}${delivery.slice(0, room - text.deliveryCut.length)}${text.deliveryCut}`;
}

function clipForEvent(text: string): string {
  return text.length > SUBAGENT_DW_PRESET_TEXT_MAX_LENGTH
    ? `${text.slice(0, SUBAGENT_DW_PRESET_TEXT_MAX_LENGTH - 20)}\n…（已截断）`
    : text;
}

type DwPresetIdentity = Pick<
  SubagentDwPreset,
  "presetName" | "personaName" | "modeName" | "variants"
>;

export interface DwPresetRunOptions {
  input: SubagentLifecycleInput;
  compiled: Pick<CompiledDwPreset, "system" | "messages">;
  resolved: ResolvedSubagentModel;
  base: SubagentProgressBase;
  emitProgress: (progress: SubagentToolProgress, text: string) => void;
  identity: DwPresetIdentity;
  notes?: readonly string[];
  english?: boolean;
  signal?: AbortSignal;
  fauxReply?: string;
  evaluationMode?: boolean;
}

export interface DwPresetRunResult extends SubagentTaskOutcome {
  parsed?: DwPresetOutputValue & { warnings: string[] };
  raw?: string;
}

function dialogueMessages(
  messages: CompiledDwPreset["messages"],
  resolved: ResolvedSubagentModel
): AgentMessage[] {
  return messages.map((message) =>
    message.role === "user"
      ? ({
          role: "user",
          content: message.content,
          timestamp: Date.now()
        } satisfies UserMessage)
      : ({
          role: "assistant",
          content: [{ type: "text", text: message.content }],
          api: resolved.model.api,
          provider: resolved.model.provider,
          model: resolved.model.id,
          usage: EMPTY_USAGE,
          stopReason: "stop",
          timestamp: Date.now()
        } satisfies AssistantMessage)
  );
}

function fauxStream(resolved: ResolvedSubagentModel, reply: string): StreamFn {
  const models = createModels();
  const faux = fauxProvider({
    api: resolved.model.api,
    provider: resolved.model.provider,
    models: [
      { id: resolved.model.id, name: resolved.model.name, reasoning: true }
    ],
    tokensPerSecond: 0
  });
  models.setProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage([fauxText(reply)])]);
  return models.streamSimple.bind(models) as StreamFn;
}

export async function runDwPresetOnce(
  options: DwPresetRunOptions
): Promise<DwPresetRunResult> {
  const { compiled, resolved, base, identity } = options;
  const english = options.english === true;
  const text = SUMMARY_TEXT[english ? "en-US" : "zh-CN"];
  const last = compiled.messages.at(-1);
  if (!last || last.role !== "user")
    throw new Error("编译结果缺少世界包消息。");
  const streamFn = options.fauxReply
    ? fauxStream(resolved, options.fauxReply)
    : resolved.streamFn;
  const child = new Agent({
    initialState: {
      systemPrompt: compiled.system,
      model: resolved.model,
      thinkingLevel: resolved.thinkingLevel,
      messages: dialogueMessages(compiled.messages.slice(0, -1), resolved),
      tools: []
    },
    streamFn: traceSubagentStream(
      withoutProviderRetries(streamFn),
      (activity) =>
        options.emitProgress(
          { ...base, type: "activity", activity },
          "模型调用记录"
        ),
      ...(options.evaluationMode ? [{ captureSnapshot: true }] : [])
    ),
    sessionId: `${options.input.parentSessionId}:${base.subagentRunId}`,
    toolExecution: "sequential"
  });

  let parsed: DwPresetRunResult["parsed"];
  let raw: string | undefined;
  const shapeResult = (reply: string): SubagentResultShape => {
    const result = parseDwPresetOutput(reply);
    if (!result.ok) {
      raw = reply;
      return {
        ok: false,
        message: `${text.missingDelivery}\n${text.rawReply}\n${reply.slice(0, RAW_REPLY_PREVIEW_LENGTH)}`,
        dwPreset: {
          ...identity,
          ...(options.notes?.length ? { warnings: [...options.notes] } : {})
        }
      };
    }
    const warnings = [...(options.notes ?? []), ...result.warnings].slice(
      0,
      10
    );
    parsed = { ...result.value, warnings };
    return {
      ok: true,
      summary: formatDwPresetSummary(result.value, english),
      delivery: result.value.delivery,
      dwPreset: {
        ...identity,
        deduction: clipForEvent(result.value.deduction),
        delivery: clipForEvent(result.value.delivery),
        ...(warnings.length > 0 ? { warnings } : {})
      }
    };
  };

  const outcome = await runSubagentLifecycle(
    child,
    options.input,
    base,
    last.content,
    base.runtime!,
    options.emitProgress,
    options.signal,
    undefined,
    undefined,
    shapeResult
  );
  return {
    ...outcome,
    ...(parsed ? { parsed } : {}),
    ...(raw !== undefined ? { raw } : {})
  };
}

function fauxReplyFor(
  modeName: string,
  task: string,
  english: boolean
): string {
  const brief = task.replace(/\s+/gu, " ").slice(0, 60);
  return english
    ? `<推演>Local Faux deduction for "${modeName}": a real model answers here in the persona's own voice.</推演>\n<交付>Local Faux delivery: received the task "${brief}".</交付>`
    : `<推演>本地 Faux 推演（搭配「${modeName}」）：真实模型会在这里以掌世者的口吻判断世界的下一步。</推演>\n<交付>本地 Faux 交付：已收到需求「${brief}」。</交付>`;
}

export async function runDwPresetTask(
  input: BuildSpawnSubagentToolInput,
  context: SubagentTaskContext,
  base: SubagentProgressBase,
  emitProgress: (progress: SubagentToolProgress, text: string) => void
): Promise<SubagentTaskOutcome> {
  const { request, signal } = context;
  const definition = request.definition;
  const member = definition.dwPreset!;
  const call = request.dwPreset ?? { world: {} };
  const english = input.promptLocale === "en-US";
  let started = false;
  const start = (dwPreset?: SubagentDwPreset): void => {
    started = true;
    emitProgress(
      {
        ...base,
        type: "started",
        task: request.task,
        ...(dwPreset ? { dwPreset } : {})
      },
      `子智能体「${definition.name}」已开始执行。`
    );
  };
  const fail = (
    message: string,
    identity?: DwPresetIdentity
  ): SubagentTaskOutcome => {
    if (!started) start();
    const status = signal?.aborted ? "aborted" : "error";
    const summary =
      `${status === "aborted" ? "子智能体执行已中止" : "子智能体执行失败"}：${message}`.slice(
        0,
        SUBAGENT_SUMMARY_MAX_LENGTH
      );
    emitProgress(
      {
        ...base,
        type: "completed",
        status,
        summary,
        errorMessage: message.slice(0, 4_000),
        ...(identity ? { dwPreset: identity } : {})
      },
      summary
    );
    return { status, summary };
  };

  let prepared;
  try {
    const selection = resolveDwPresetSelection(member.preset, {
      ...(call.mode ? { mode: call.mode } : {}),
      memberDefaultMode: member.defaultMode,
      ...(member.enabledModes
        ? { memberEnabledModes: member.enabledModes }
        : {}),
      memberOverrides: member.variantOverrides,
      ...(call.variants ? { callVariants: call.variants } : {})
    });
    if (!selection.ok) return fail(selection.error.message);
    const identity: DwPresetIdentity = {
      presetName: member.preset.name.slice(0, 200),
      personaName: member.preset.persona.name.slice(0, 200),
      modeName: selection.value.modeName.slice(0, 200),
      variants: selection.value.groups
        .filter(
          (group) => group.variantName !== null || group.source === "call"
        )
        .map((group) => ({
          group: group.groupName.slice(0, 200),
          variant: group.variantName?.slice(0, 200) ?? null
        }))
        .slice(0, 100)
    };

    const world = await resolveDwPresetWorld(call.world, input, signal);
    if (!world.ok) return fail(world.message, identity);
    // Only the child sees its draw's requirement; progress keeps the shared task.
    const task =
      context.draw?.role === "candidate" && context.draw.variant
        ? `${request.task}\n\n【本份侧重】在满足上面全部要求的前提下，这一份按以下方向处理：${context.draw.variant}`
        : request.task;
    const compiled = compileDwPreset(
      member.preset,
      selection.value,
      { ...world.pack, task },
      { locale: english ? "en-US" : "zh-CN", dialogueMode: "messages" }
    );
    if (!compiled.ok) return fail(compiled.error.message, identity);
    const resolved = resolveSubagentModel(
      input,
      definition,
      `子智能体「${definition.name}」`
    );
    start({
      ...identity,
      world: world.snapshot,
      ...(compiled.value.notes.length > 0
        ? { warnings: compiled.value.notes.slice(0, 10) }
        : {})
    });
    prepared = { identity, compiled: compiled.value, resolved };
  } catch (error: unknown) {
    return fail(
      error instanceof Error ? error.message : "子智能体初始化失败。"
    );
  }
  return runDwPresetOnce({
    input,
    compiled: prepared.compiled,
    resolved: prepared.resolved,
    base,
    emitProgress,
    identity: prepared.identity,
    notes: prepared.compiled.notes,
    english,
    ...(signal ? { signal } : {}),
    ...(input.parentRuntime?.mode === "local-faux"
      ? {
          fauxReply: fauxReplyFor(
            prepared.identity.modeName,
            request.task,
            english
          )
        }
      : {}),
    ...(input.evaluationMode ? { evaluationMode: true } : {})
  });
}

function fauxTestModel(): ResolvedSubagentModel {
  const models = createModels();
  const faux = fauxProvider({
    api: "deepwrite-faux",
    provider: DEEPWRITE_FAUX_RUNTIME.provider,
    models: [{ id: DEEPWRITE_FAUX_RUNTIME.model, reasoning: true }]
  });
  models.setProvider(faux.provider);
  const model = faux.getModel(DEEPWRITE_FAUX_RUNTIME.model);
  if (!model) throw new Error("DeepWrite faux model is unavailable.");
  return {
    model,
    streamFn: models.streamSimple.bind(models) as StreamFn,
    thinkingLevel: "medium"
  };
}

export async function runDwPresetTest(
  request: AgentDwPresetTestRunPayload,
  signal?: AbortSignal
): Promise<DwPresetTestRunResult> {
  const startedAt = Date.now();
  const english = request.locale === "en-US";
  const finish = (
    result: Omit<DwPresetTestRunResult, "durationMs" | "warnings"> & {
      warnings?: string[];
    }
  ): DwPresetTestRunResult => ({
    warnings: [],
    ...result,
    durationMs: Date.now() - startedAt
  });
  const fail = (message: string): DwPresetTestRunResult =>
    finish({ ok: false, error: { message } });

  const { preset, runtimeConfig } = request;
  const selection = resolveDwPresetSelection(preset, {
    ...(request.mode ? { mode: request.mode } : {}),
    callVariants: request.variants
  });
  if (!selection.ok) return fail(selection.error.message);
  const compiled = compileDwPreset(preset, selection.value, request.world, {
    locale: request.locale,
    dialogueMode: "messages"
  });
  if (!compiled.ok) return fail(compiled.error.message);

  let resolved: ResolvedSubagentModel;
  try {
    if (runtimeConfig) {
      const thinking =
        request.thinkingLevel ?? runtimeConfig.defaultThinkingLevel;
      const built = buildProviderRuntime(
        runtimeConfig,
        thinking === "off" ? runtimeConfig.temperatureOptions[1] : undefined,
        thinking
      );
      resolved = {
        model: built.model,
        streamFn: built.streamFn,
        thinkingLevel: toPiThinkingLevel(thinking)
      };
    } else resolved = fauxTestModel();
  } catch (error: unknown) {
    return fail(error instanceof Error ? error.message : "模型初始化失败。");
  }

  const runtime = runtimeConfig
    ? runtimeFromConfig(runtimeConfig)
    : DEEPWRITE_FAUX_RUNTIME;
  const usage: AgentUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0
  };
  let usageSeen = false;
  const run = await runDwPresetOnce({
    input: {
      promptLocale: request.locale,
      parentSessionId: `dw-preset-test:${request.requestId}`
    },
    compiled: compiled.value,
    resolved,
    base: {
      parentToolCallId: request.requestId,
      subagentRunId: request.requestId,
      subagentId: "dw-preset-test",
      name: preset.name,
      runtime
    },
    emitProgress: (progress) => {
      if (progress.type !== "usage_observed") return;
      usageSeen = true;
      for (const key of Object.keys(usage) as (keyof AgentUsage)[])
        usage[key] += progress.usage[key];
    },
    identity: {
      presetName: preset.name,
      personaName: preset.persona.name,
      modeName: selection.value.modeName,
      variants: []
    },
    notes: compiled.value.notes,
    english,
    ...(signal ? { signal } : {}),
    ...(runtimeConfig
      ? {}
      : {
          fauxReply: fauxReplyFor(
            selection.value.modeName,
            request.world.task,
            english
          )
        })
  });
  const modelLabel = runtimeConfig?.label ?? "DeepWrite Faux";
  const common = { modelLabel, ...(usageSeen ? { usage } : {}) };
  if (run.parsed) {
    const { deduction, delivery, warnings } = run.parsed;
    return finish({ ok: true, deduction, delivery, warnings, ...common });
  }
  return finish({
    ok: false,
    error: {
      message:
        run.raw !== undefined
          ? SUMMARY_TEXT[english ? "en-US" : "zh-CN"].missingDelivery
          : run.summary.slice(0, 4_000)
    },
    ...(run.raw !== undefined
      ? { raw: run.raw.slice(0, DW_PRESET_TEST_RAW_MAX_CHARACTERS) }
      : {}),
    warnings: compiled.value.notes.slice(0, 10),
    ...common
  });
}

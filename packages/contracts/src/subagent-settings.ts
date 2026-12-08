import { z } from "zod";
import {
  TemperatureSchema,
  ThinkingLevelSchema,
  type ThinkingLevel
} from "./models";

export const SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH = 120;

/**
 * How much of the work a subagent sees. `standard` is the full working
 * surface; the pure modes shrink it: `pure-read` keeps context injection and
 * read tools but no write tools, `pure-bare` has no context and no tools.
 */
export const SubagentAgentModeSchema = z.enum([
  "standard",
  "pure-read",
  "pure-bare"
]);
export type SubagentAgentMode = z.infer<typeof SubagentAgentModeSchema>;

/**
 * Whether a member may search the web: `inherit` follows the main agent's
 * switch for the run, `on` and `off` ignore it. A bare member has no tools,
 * so it never searches whatever this says.
 */
export const SubagentWebSearchModeSchema = z.enum(["inherit", "on", "off"]);
export type SubagentWebSearchMode = z.infer<typeof SubagentWebSearchModeSchema>;

/** The member's search permission once the main agent's switch is known. */
export function subagentWebSearchAllowed(
  mode: SubagentWebSearchMode | undefined,
  mainEnabled: boolean
): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;
  return mainEnabled;
}

/** True when a member that can use tools asks for search on its own. */
export function subagentsNeedWebSearch(
  definitions:
    | readonly {
        webSearchMode?: SubagentWebSearchMode | undefined;
        agentMode?: SubagentAgentMode | undefined;
      }[]
    | undefined
): boolean {
  return (definitions ?? []).some(
    (definition) =>
      definition.webSearchMode === "on" && definition.agentMode !== "pure-bare"
  );
}

export const ShortAgentSubagentModelModeSchema = z.enum(["inherit", "custom"]);
export type ShortAgentSubagentModelMode = z.infer<
  typeof ShortAgentSubagentModelModeSchema
>;

/**
 * Execution channels that can hold an independent subagent model override slot.
 * Structured as a keyed map so future channels (such as `official-agent`) can
 * be added without altering existing slots.
 */
export const SUBAGENT_MODEL_CHANNELS = ["base", "antigravity"] as const;
export type SubagentModelChannel = (typeof SUBAGENT_MODEL_CHANNELS)[number];

/**
 * Empirically verified against Antigravity CLI 1.5.25 (`agy acp`):
 * `.agents/agents/<slug>.md` `model:` and `invoke_subagent.Model` only accept
 * native capability tiers (`inherit`, `flash_lite`, `flash`, `pro`), not exact
 * catalog model IDs or frontmatter `thought_level`.
 */
export const ANTIGRAVITY_SUBAGENT_MODEL_TIERS = [
  "flash_lite",
  "flash",
  "pro"
] as const;
export const AntigravitySubagentModelTierSchema = z.enum(
  ANTIGRAVITY_SUBAGENT_MODEL_TIERS
);
export type AntigravitySubagentModelTier = z.infer<
  typeof AntigravitySubagentModelTierSchema
>;

export const SubagentBaseModelOverrideSchema = z
  .object({
    channel: z.literal("base"),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH),
    thinkingLevel: ThinkingLevelSchema,
    temperature: TemperatureSchema.optional()
  })
  .superRefine((value, context) => {
    if (value.thinkingLevel === "off" && value.temperature === undefined) {
      context.addIssue({
        code: "custom",
        path: ["temperature"],
        message: "思考等级关闭时必须选择温度。"
      });
    }
  });
export type SubagentBaseModelOverride = z.infer<
  typeof SubagentBaseModelOverrideSchema
>;

export const SubagentAntigravityModelOverrideSchema = z.object({
  channel: z.literal("antigravity"),
  tier: AntigravitySubagentModelTierSchema
});
export type SubagentAntigravityModelOverride = z.infer<
  typeof SubagentAntigravityModelOverrideSchema
>;

export const SubagentChannelModelOverrideSchema = z.discriminatedUnion(
  "channel",
  [SubagentBaseModelOverrideSchema, SubagentAntigravityModelOverrideSchema]
);
export type SubagentChannelModelOverride = z.infer<
  typeof SubagentChannelModelOverrideSchema
>;

export const SubagentModelOverridesSchema = z.object({
  base: SubagentBaseModelOverrideSchema.optional(),
  antigravity: SubagentAntigravityModelOverrideSchema.optional()
});
export type SubagentModelOverrides = z.infer<
  typeof SubagentModelOverridesSchema
>;

export interface SubagentChannelModelSettings {
  modelMode: ShortAgentSubagentModelMode;
  modelId?: string | undefined;
  thinkingLevel?: ThinkingLevel | undefined;
  temperature?: number | undefined;
  modelOverrides?: SubagentModelOverrides | undefined;
}

export type ResolvedSubagentChannelModel<
  Channel extends SubagentModelChannel = SubagentModelChannel
> = Channel extends "base"
  ? | { kind: "inherit"; channel: "base" }
    | { kind: "override"; channel: "base"; override: SubagentBaseModelOverride }
  : Channel extends "antigravity"
    ? | { kind: "inherit"; channel: "antigravity" }
      | {
          kind: "override";
          channel: "antigravity";
          override: SubagentAntigravityModelOverride;
        }
    : never;

/**
 * Resolves the effective base-channel override for a subagent, supporting both
 * the structured `modelOverrides.base` slot and legacy flat `modelId` fields.
 */
export function resolveSubagentBaseModelOverride(
  settings: SubagentChannelModelSettings
): SubagentBaseModelOverride | undefined {
  if (settings.modelMode !== "custom") return undefined;
  const slot = settings.modelOverrides?.base;
  if (slot) return slot;
  const legacyModelId = settings.modelId?.trim();
  if (!legacyModelId || settings.thinkingLevel === undefined) return undefined;
  return {
    channel: "base",
    modelId: legacyModelId,
    thinkingLevel: settings.thinkingLevel,
    ...(settings.thinkingLevel === "off" && settings.temperature !== undefined
      ? { temperature: settings.temperature }
      : {})
  };
}

/**
 * Resolves the effective Antigravity-channel override for a subagent.
 * Strictly scoped: never reads `base` slot or legacy `modelId`.
 */
export function resolveSubagentAntigravityModelOverride(
  settings: SubagentChannelModelSettings
): SubagentAntigravityModelOverride | undefined {
  if (settings.modelMode !== "custom") return undefined;
  return settings.modelOverrides?.antigravity;
}

/**
 * Pure scoped-inheritance resolver for a subagent under an active channel.
 * Returns `override` only when that exact channel has an explicit slot;
 * otherwise returns `inherit` so the child follows the active channel's main agent.
 */
export function resolveSubagentChannelModel(
  settings: SubagentChannelModelSettings,
  channel: "base"
): ResolvedSubagentChannelModel<"base">;
export function resolveSubagentChannelModel(
  settings: SubagentChannelModelSettings,
  channel: "antigravity"
): ResolvedSubagentChannelModel<"antigravity">;
export function resolveSubagentChannelModel(
  settings: SubagentChannelModelSettings,
  channel: SubagentModelChannel
): ResolvedSubagentChannelModel {
  if (channel === "base") {
    const override = resolveSubagentBaseModelOverride(settings);
    return override
      ? { kind: "override", channel: "base", override }
      : { kind: "inherit", channel: "base" };
  }
  const override = resolveSubagentAntigravityModelOverride(settings);
  return override
    ? { kind: "override", channel: "antigravity", override }
    : { kind: "inherit", channel: "antigravity" };
}

export function hasSubagentCustomModel(
  settings: SubagentChannelModelSettings
): boolean {
  if (settings.modelMode !== "custom") return false;
  return Boolean(
    settings.modelOverrides?.base ||
    settings.modelOverrides?.antigravity ||
    settings.modelId?.trim()
  );
}

interface SubagentModelSettings {
  modelMode: ShortAgentSubagentModelMode;
  modelId?: string | undefined;
  thinkingLevel?: string | undefined;
  temperature?: number | undefined;
}

/** Shared by base-only targets (draw evaluators, academic main agent). */
export function validateSubagentCustomModel(
  value: SubagentModelSettings,
  context: z.core.$RefinementCtx<unknown>
): void {
  if (value.modelMode !== "custom") return;
  if (!value.modelId) {
    context.addIssue({
      code: "custom",
      path: ["modelId"],
      message: "单独配置模型时必须选择模型。"
    });
  }
  if (value.thinkingLevel === undefined) {
    context.addIssue({
      code: "custom",
      path: ["thinkingLevel"],
      message: "单独配置模型时必须选择思考等级。"
    });
  } else if (value.thinkingLevel === "off" && value.temperature === undefined) {
    context.addIssue({
      code: "custom",
      path: ["temperature"],
      message: "思考等级关闭时必须选择温度。"
    });
  }
}

/**
 * Validates multi-channel team member model settings while remaining backward
 * compatible with legacy flat `{ modelMode: "custom", modelId, thinkingLevel }`.
 */
export function validateSubagentChannelModelConfig(
  value: SubagentChannelModelSettings,
  context: z.core.$RefinementCtx<unknown>
): void {
  if (value.modelMode !== "custom") return;
  const hasBaseSlot = Boolean(value.modelOverrides?.base);
  const hasAntigravitySlot = Boolean(value.modelOverrides?.antigravity);
  const hasLegacyBaseFields = Boolean(
    value.modelId ||
    value.thinkingLevel !== undefined ||
    value.temperature !== undefined
  );
  if (!hasBaseSlot && !hasAntigravitySlot && !hasLegacyBaseFields) {
    context.addIssue({
      code: "custom",
      path: ["modelId"],
      message: "单独配置模型时必须至少为一个通道选择模型。"
    });
    return;
  }
  if (!hasBaseSlot && hasLegacyBaseFields) {
    validateSubagentCustomModel(value, context);
  }
}

export const SUBAGENT_DRAW_MIN_COUNT = 2;
export const SUBAGENT_DRAW_MAX_COUNT = 10;
export const SUBAGENT_DRAW_DEFAULT_COUNT = 3;
export const SUBAGENT_DRAW_EVALUATOR_PROMPT_MAX_LENGTH = 20_000;
/** One per-draw requirement the parent writes for an auto-count draw. */
export const SUBAGENT_DRAW_VARIANT_MAX_LENGTH = 1_000;
/**
 * Upper bound of child runs (ordinary tasks, draws and evaluators) one
 * `spawn_subagent` call keeps running at the same time.
 */
export const SUBAGENT_CHILD_RUN_MAX_CONCURRENCY = 10;

export const DEFAULT_SUBAGENT_DRAW_EVALUATOR_PROMPT = [
  "你是抽卡评估助手。同一个子任务被独立执行了多次，你要从这些候选结果里选出最适合交给主智能体的一份。",
  "",
  "评估步骤：",
  "1. 先读懂任务：明确硬性要求（字数、格式、视角、必须包含或不得出现的内容）和任务想达到的效果。",
  "2. 排除不合格的候选：偏离任务、遗漏硬性要求、设定或事实前后矛盾、明显没写完的，优先排除。",
  "3. 在剩余候选中比较：任务完成度、内容质量（准确、具体、有新意）、文字表达（通顺、有节奏、风格符合任务要求）。",
  "4. 几份都不理想时，选问题最少、最容易修改的一份，并在理由里写明它的主要缺点。",
  "",
  "理由要具体，指出选中的候选胜在哪里，不要泛泛而谈。"
].join("\n");

const SubagentDrawSelectionSchema = z.enum(["manual", "auto"]);
export type SubagentDrawSelection = z.infer<typeof SubagentDrawSelectionSchema>;

/**
 * `fixed` draws `count` identical copies of every task. `auto` lets the parent
 * decide per task: one draw for each requirement it lists, up to
 * `SUBAGENT_DRAW_MAX_COUNT`, and a single ordinary run when it lists none.
 */
const SubagentDrawCountModeSchema = z.enum(["fixed", "auto"]);

/** How auto draw selection judges candidates. Absent means large-model eval. */
const SubagentDrawEvaluationMethodSchema = z.enum(["llm", "jev"]);
export type SubagentDrawEvaluationMethod = z.infer<
  typeof SubagentDrawEvaluationMethodSchema
>;

export function resolveDrawEvaluationMethod(evaluator: {
  evaluationMethod?: SubagentDrawEvaluationMethod | undefined;
}): SubagentDrawEvaluationMethod {
  return evaluator.evaluationMethod === "jev" ? "jev" : "llm";
}

function validateDrawEvaluator(
  value: {
    evaluationMethod?: SubagentDrawEvaluationMethod | undefined;
    modelMode: ShortAgentSubagentModelMode;
    modelId?: string | undefined;
    thinkingLevel?: string | undefined;
    temperature?: number | undefined;
  },
  context: z.core.$RefinementCtx<unknown>
): void {
  if (resolveDrawEvaluationMethod(value) === "jev") {
    if (!value.modelId?.trim()) {
      context.addIssue({
        code: "custom",
        path: ["modelId"],
        message: "JEV 模型评估必须选择已配置的 JEV 模型。"
      });
    }
    return;
  }
  validateSubagentCustomModel(value, context);
}

const SubagentDrawEvaluatorSchema = z
  .object({
    /** Absent: `DEFAULT_SUBAGENT_DRAW_EVALUATOR_PROMPT`. */
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(SUBAGENT_DRAW_EVALUATOR_PROMPT_MAX_LENGTH)
      .optional(),
    /** Absent: large-model evaluation (`llm`). */
    evaluationMethod: SubagentDrawEvaluationMethodSchema.optional(),
    modelMode: ShortAgentSubagentModelModeSchema.default("inherit"),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH)
      .optional(),
    thinkingLevel: ThinkingLevelSchema.optional(),
    temperature: TemperatureSchema.optional()
  })
  .superRefine((value, context) => validateDrawEvaluator(value, context));
export type SubagentDrawEvaluator = z.infer<typeof SubagentDrawEvaluatorSchema>;

/**
 * Draw mode: a pure member runs every task several times in the background
 * and only the selected result goes back to the parent. Ignored for
 * `standard` members, whose write tools would apply every draw.
 */
export const SubagentDrawSettingsSchema = z.object({
  enabled: z.boolean(),
  /**
   * Absent means `fixed`, and `fixed` is not stored. A separate field rather
   * than `count: "auto"`, so older clients drop it and draw `count` copies.
   */
  countMode: SubagentDrawCountModeSchema.optional(),
  /** Draws per task in `fixed` mode; kept but unused in `auto` mode. */
  count: z
    .number()
    .int()
    .min(SUBAGENT_DRAW_MIN_COUNT)
    .max(SUBAGENT_DRAW_MAX_COUNT)
    .default(SUBAGENT_DRAW_DEFAULT_COUNT),
  selection: SubagentDrawSelectionSchema.default("manual"),
  evaluator: SubagentDrawEvaluatorSchema.default({ modelMode: "inherit" })
});
export type SubagentDrawSettings = z.infer<typeof SubagentDrawSettingsSchema>;

/** The draw settings that take effect: enabled on a pure member. */
export function activeSubagentDraw(definition: {
  agentMode?: SubagentAgentMode | undefined;
  draw?: SubagentDrawSettings | undefined;
}): SubagentDrawSettings | undefined {
  const pure = (definition.agentMode ?? "standard") !== "standard";
  return pure && definition.draw?.enabled ? definition.draw : undefined;
}

/**
 * Base-channel model config ids a team needs resolved before a base run:
 * members with a base-channel custom model and the custom evaluators of their
 * active auto draws. Antigravity-only overrides are excluded.
 */
export function subagentCustomModelIds(
  definitions: readonly {
    modelMode: ShortAgentSubagentModelMode;
    modelId?: string | undefined;
    thinkingLevel?: ThinkingLevel | undefined;
    temperature?: number | undefined;
    modelOverrides?: SubagentModelOverrides | undefined;
    agentMode?: SubagentAgentMode | undefined;
    draw?: SubagentDrawSettings | undefined;
  }[]
): string[] {
  const ids = new Set<string>();
  for (const definition of definitions) {
    const baseOverride = resolveSubagentBaseModelOverride(definition);
    if (baseOverride) {
      ids.add(baseOverride.modelId);
    } else if (
      definition.modelMode === "custom" &&
      definition.modelId?.trim()
    ) {
      ids.add(definition.modelId.trim());
    }
    const draw = activeSubagentDraw(definition);
    if (draw?.selection !== "auto") continue;
    const evaluator = draw.evaluator;
    if (resolveDrawEvaluationMethod(evaluator) === "jev" && evaluator.modelId) {
      ids.add(evaluator.modelId);
      continue;
    }
    if (evaluator.modelMode === "custom" && evaluator.modelId) {
      ids.add(evaluator.modelId);
    }
  }
  return [...ids];
}

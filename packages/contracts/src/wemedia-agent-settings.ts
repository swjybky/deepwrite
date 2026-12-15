import { z } from "zod";
import {
  BUILTIN_AGENT_METADATA,
  DEFAULT_WEMEDIA_AGENT_WELCOME_SHORTCUTS
} from "./builtin-agent-metadata";
import { EnvelopeBaseSchema } from "./envelope";
import { TemperatureSchema, ThinkingLevelSchema } from "./models";
import {
  SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH,
  ShortAgentSubagentModelModeSchema,
  validateSubagentCustomModel
} from "./agent-team";

export const WEMEDIA_AGENT_IDS = ["wemedia"] as const;
export const WeMediaAgentIdSchema = z.enum(WEMEDIA_AGENT_IDS);
export type WeMediaAgentId = z.infer<typeof WeMediaAgentIdSchema>;

const WEMEDIA_AGENT_WELCOME_SHORTCUT_MAX_LENGTH = 120;
const WeMediaWelcomeShortcutItemSchema = z
  .string()
  .trim()
  .min(1)
  .max(WEMEDIA_AGENT_WELCOME_SHORTCUT_MAX_LENGTH);

const WeMediaAgentWelcomeShortcutsSchema = z.tuple([
  WeMediaWelcomeShortcutItemSchema,
  WeMediaWelcomeShortcutItemSchema,
  WeMediaWelcomeShortcutItemSchema
]);

export const WeMediaAgentProfileSchema = z
  .object({
    workspaceType: z.literal("wemedia"),
    id: WeMediaAgentIdSchema,
    label: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(320),
    systemPrompt: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH),
    welcomeShortcuts: WeMediaAgentWelcomeShortcutsSchema.default(
      () =>
        [...DEFAULT_WEMEDIA_AGENT_WELCOME_SHORTCUTS] as [string, string, string]
    ),
    modelMode: ShortAgentSubagentModelModeSchema.default("inherit"),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH)
      .optional(),
    thinkingLevel: ThinkingLevelSchema.optional(),
    temperature: TemperatureSchema.optional(),
    builtin: z.literal(true).optional()
  })
  .strict()
  .superRefine((value, context) => validateSubagentCustomModel(value, context));
export type WeMediaAgentProfile = z.infer<typeof WeMediaAgentProfileSchema>;

function validateCompleteWeMediaAgentSet(
  agents: readonly { id: WeMediaAgentId }[],
  context: z.core.$RefinementCtx<unknown>
): void {
  const ids = agents.map((agent) => agent.id);
  for (const id of WEMEDIA_AGENT_IDS) {
    if (!ids.includes(id)) {
      context.addIssue({
        code: "custom",
        path: ["agents"],
        message: `Missing wemedia workspace agent profile: ${id}`
      });
    }
  }
}

function validateImmutableWeMediaAgentFields(
  agents: readonly WeMediaAgentProfile[],
  context: z.core.$RefinementCtx<unknown>
): void {
  agents.forEach((agent, index) => {
    const builtin = BUILTIN_AGENT_METADATA[agent.id];
    if (
      agent.label !== builtin.label ||
      agent.description !== builtin.description
    ) {
      context.addIssue({
        code: "custom",
        path: ["agents", index],
        message: `WeMedia agent identity metadata is immutable: ${agent.id}`
      });
    }
  });
}

export const WeMediaAgentSettingsSchema = z
  .object({
    workspaceType: z.literal("wemedia"),
    agents: z.array(WeMediaAgentProfileSchema).length(WEMEDIA_AGENT_IDS.length)
  })
  .strict()
  .superRefine((value, context) => {
    validateCompleteWeMediaAgentSet(value.agents, context);
    validateImmutableWeMediaAgentFields(value.agents, context);
  });
export type WeMediaAgentSettings = z.infer<typeof WeMediaAgentSettingsSchema>;

const WeMediaAgentSettingsInputAgentSchema = z
  .object({
    id: WeMediaAgentIdSchema,
    systemPrompt: WeMediaAgentProfileSchema.shape.systemPrompt,
    welcomeShortcuts: WeMediaAgentWelcomeShortcutsSchema,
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
  .strict()
  .superRefine((value, context) => validateSubagentCustomModel(value, context));
export type WeMediaAgentSettingsInputAgent = z.infer<
  typeof WeMediaAgentSettingsInputAgentSchema
>;

export const WeMediaAgentSettingsInputSchema = z
  .object({
    workspaceType: z.literal("wemedia"),
    agents: z
      .array(WeMediaAgentSettingsInputAgentSchema)
      .length(WEMEDIA_AGENT_IDS.length),
    baseAgents: z
      .array(WeMediaAgentSettingsInputAgentSchema)
      .length(WEMEDIA_AGENT_IDS.length)
      .optional()
  })
  .strict()
  .superRefine((value, context) => {
    validateCompleteWeMediaAgentSet(value.agents, context);
    if (value.baseAgents) {
      validateCompleteWeMediaAgentSet(value.baseAgents, context);
    }
  });
export type WeMediaAgentSettingsInput = z.infer<
  typeof WeMediaAgentSettingsInputSchema
>;

export const WeMediaAgentsListCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("wemediaAgents.list"),
    payload: z.object({}).strict()
  }
);

export const WeMediaAgentsSaveCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("wemediaAgents.save"),
    payload: WeMediaAgentSettingsInputSchema
  }
);

export const WeMediaAgentsResetCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("wemediaAgents.reset"),
    payload: z
      .object({
        agentId: WeMediaAgentIdSchema.optional()
      })
      .strict()
  });

import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { LibraryManagementScopeSchema } from "./library-management-scope";
import { AgentTeamProfileIdSchema } from "./agent-team-book-binding";
import {
  AgentTeamUsageInstructionsSchema,
  SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH,
  ShortAgentSubagentDefinitionSchema,
  ShortAgentSubagentModelModeSchema,
  SubagentAgentModeSchema,
  SubagentDrawSettingsSchema,
  SubagentModelOverridesSchema,
  SubagentWebSearchModeSchema
} from "./agent-team";
import { TemperatureSchema, ThinkingLevelSchema } from "./model-configuration";

export const TEAM_MANAGEMENT_INVOCATION_POLICY =
  "仅在用户主动要求查看、管理或调整当前作品实际生效的团队、团队使用说明或分工习惯时调用团队管理工具。普通写作不触发，历史中已完成的请求不构成本次授权。先列出生效团队，修改成员时再读取对应成员。目标不明确时询问用户。有作品团队绑定时使用绑定团队，没有绑定时使用该写作类型当前启用的团队，不要求用户先绑定。可以编辑供主智能体使用的团队使用说明，修改成员的名称、说明、提示词、启用状态、运行模式、联网、模型、思考等级、温度与抽卡设置，也可以新增、删除成员或切换团队并行。不得修改内置团队、新建、删除或切换团队、修改作品绑定。每次提交在审阅卡上逐项展示差异，用户明确接受后才保存。自动审批设置不能跳过团队审阅。没有可用的生效团队时说明当前团队配置不可用，不得猜测其他团队。";

export const TeamManagementRuntimeContextSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    description: z.string().trim().min(1).max(1_000)
  })
  .strict();
export type TeamManagementRuntimeContext = z.infer<
  typeof TeamManagementRuntimeContextSchema
>;

export const AGENT_TEAM_CHANGE_MAX_OPERATIONS = 20;
export const AGENT_TEAM_READ_MAX_MEMBERS = 10;
const ParentAgentIdSchema = z.string().trim().min(1).max(120);
const MemberIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH);
const PromptSchema = z
  .string()
  .trim()
  .min(1)
  .max(SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH);

/** Every member field except the prompt, as the team list shows it. */
const { systemPrompt: _prompt, ...memberSummaryShape } =
  ShortAgentSubagentDefinitionSchema.shape;
const AgentTeamMemberSummarySchema = z.object({
  ...memberSummaryShape,
  parentAgentId: ParentAgentIdSchema
});

const AgentTeamModelChoiceSchema = z
  .object({
    id: z.string().min(1).max(SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH),
    label: z.string().min(1).max(240),
    kind: z.enum(["llm", "jev"]),
    reasoning: z.boolean(),
    thinkingLevelOptions: z.array(z.string().min(1).max(40)).max(16),
    temperatureOptions: z.array(z.number()).max(16)
  })
  .strict();
export type AgentTeamModelChoice = z.infer<typeof AgentTeamModelChoiceSchema>;

// An explicit empty string clears the instructions. A missing operation leaves them alone.
const UsageInstructionsSchema = AgentTeamUsageInstructionsSchema.unwrap();
export const ActiveAgentTeamListSchema = z
  .object({
    teams: z.array(
      z
        .object({
          id: AgentTeamProfileIdSchema,
          name: z.string().min(1).max(80),
          boundBookCount: z.number().int().nonnegative(),
          enabledAsDefault: z.boolean(),
          isBuiltin: z.boolean().optional(),
          usageInstructions: UsageInstructionsSchema.default(""),
          parallelSubagents: z.boolean(),
          parentAgentIds: z.array(ParentAgentIdSchema),
          revision: z.string().regex(/^[a-f0-9]{32}$/),
          members: z.array(AgentTeamMemberSummarySchema)
        })
        .strict()
    ),
    models: z.array(AgentTeamModelChoiceSchema).max(500)
  })
  .strict();

const AgentTeamMemberTargetSchema = z
  .object({ parentAgentId: ParentAgentIdSchema, memberId: MemberIdSchema })
  .strict();

export const AgentTeamMembersReadInputSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    teamId: AgentTeamProfileIdSchema,
    members: z
      .array(AgentTeamMemberTargetSchema)
      .min(1)
      .max(AGENT_TEAM_READ_MAX_MEMBERS)
  })
  .strict();
export type AgentTeamMembersReadInput = z.infer<
  typeof AgentTeamMembersReadInputSchema
>;

export const AgentTeamMembersReadResultSchema = z
  .object({
    teamId: AgentTeamProfileIdSchema,
    teamName: z.string().min(1).max(80),
    revision: z.string().regex(/^[a-f0-9]{32}$/),
    members: z.array(
      ShortAgentSubagentDefinitionSchema.extend({
        parentAgentId: ParentAgentIdSchema
      })
    )
  })
  .strict();

const MemberFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH),
    description: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH),
    enabled: z.boolean(),
    agentMode: SubagentAgentModeSchema,
    webSearchMode: SubagentWebSearchModeSchema,
    modelMode: ShortAgentSubagentModelModeSchema,
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(SHORT_AGENT_SUBAGENT_MODEL_ID_MAX_LENGTH),
    thinkingLevel: ThinkingLevelSchema,
    temperature: TemperatureSchema,
    modelOverrides: SubagentModelOverridesSchema,
    draw: SubagentDrawSettingsSchema
  })
  .partial()
  .strict();

const PromptReplacementSchema = z
  .object({
    originalText: z.string().min(1).max(2_400),
    newText: z.string().max(20_000)
  })
  .strict();

const UpdateMemberSchema = z.strictObject({
  action: z.literal("update-member"),
  parentAgentId: ParentAgentIdSchema,
  memberId: MemberIdSchema,
  set: MemberFieldsSchema.optional(),
  /** Whole new prompt; excludes promptReplacements. */
  systemPrompt: PromptSchema.optional(),
  promptReplacements: z.array(PromptReplacementSchema).min(1).max(20).optional()
});
const NewMemberFields = {
  id: MemberIdSchema.optional(),
  systemPrompt: PromptSchema
};
const AddMemberSchema = z.strictObject({
  action: z.literal("add-member"),
  parentAgentId: ParentAgentIdSchema,
  member: MemberFieldsSchema.extend(NewMemberFields).required({
    name: true,
    description: true
  })
});
const RemoveMemberSchema = z.strictObject({
  action: z.literal("remove-member"),
  parentAgentId: ParentAgentIdSchema,
  memberId: MemberIdSchema
});

const SetUsageInstructionsSchema = z.strictObject({
  action: z.literal("set-usage-instructions"),
  usageInstructions: UsageInstructionsSchema
});

/** Main turns these operations into exact before/after values. */
const AgentTeamChangeOperationSchema = z.discriminatedUnion("action", [
  UpdateMemberSchema,
  AddMemberSchema,
  RemoveMemberSchema,
  SetUsageInstructionsSchema,
  z.object({ action: z.literal("set-parallel"), enabled: z.boolean() }).strict()
]);
export type AgentTeamChangeOperation = z.infer<
  typeof AgentTeamChangeOperationSchema
>;

const ToggleStatusSchema = z.enum(["enabled", "disabled"]);
const ToolMemberFieldsSchema = MemberFieldsSchema.omit({
  enabled: true
}).extend({
  status: ToggleStatusSchema.optional(),
  draw: SubagentDrawSettingsSchema.omit({ enabled: true })
    .extend({ status: ToggleStatusSchema })
    .strict()
    .transform(({ status, ...draw }) => ({
      ...draw,
      enabled: status === "enabled"
    }))
    .optional()
});

function memberFieldsForCommand<
  T extends z.output<typeof ToolMemberFieldsSchema>
>({ status, ...fields }: T) {
  return {
    ...fields,
    ...(status === undefined ? {} : { enabled: status === "enabled" })
  };
}

export const AgentTeamToolChangeOperationSchema = z
  .discriminatedUnion("action", [
    UpdateMemberSchema.extend({
      set: ToolMemberFieldsSchema.transform(memberFieldsForCommand).optional()
    }),
    AddMemberSchema.extend({
      member: ToolMemberFieldsSchema.extend(NewMemberFields)
        .required({ name: true, description: true })
        .transform(memberFieldsForCommand)
    }),
    RemoveMemberSchema,
    SetUsageInstructionsSchema,
    z.strictObject({
      action: z.literal("set-parallel"),
      mode: z.enum(["parallel", "sequential"])
    })
  ])
  .transform((operation): AgentTeamChangeOperation =>
    operation.action === "set-parallel"
      ? { action: operation.action, enabled: operation.mode === "parallel" }
      : operation
  );

export function agentTeamChangeOperationJsonSchema() {
  return z.toJSONSchema(AgentTeamToolChangeOperationSchema, {
    target: "draft-7",
    io: "input"
  });
}

export const AgentTeamChangePreviewInputSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    teamId: AgentTeamProfileIdSchema,
    baseRevision: z.string().regex(/^[a-f0-9]{32}$/),
    summary: z.string().trim().min(1).max(1_000),
    operations: z
      .array(AgentTeamChangeOperationSchema)
      .min(1)
      .max(AGENT_TEAM_CHANGE_MAX_OPERATIONS)
  })
  .strict();
export type AgentTeamChangePreviewInput = z.infer<
  typeof AgentTeamChangePreviewInputSchema
>;

const MemberDefinitionSchema = ShortAgentSubagentDefinitionSchema;
/** One reviewed member: absent before means added, absent after removed. */
const AgentTeamMemberChangeSchema = z
  .object({
    parentAgentId: ParentAgentIdSchema,
    memberId: MemberIdSchema,
    before: MemberDefinitionSchema.optional(),
    after: MemberDefinitionSchema.optional()
  })
  .strict()
  .refine((value) => value.before || value.after, "Empty member change.");

/** The exact change saved on acceptance; Main re-checks it against consent. */
export const AgentTeamChangeSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    teamId: AgentTeamProfileIdSchema,
    baseRevision: z.string().regex(/^[a-f0-9]{32}$/),
    summary: z.string().trim().min(1).max(1_000),
    usageInstructions: z
      .strictObject({
        before: UsageInstructionsSchema,
        after: UsageInstructionsSchema
      })
      .optional(),
    parallelSubagents: z
      .object({ before: z.boolean(), after: z.boolean() })
      .strict()
      .optional(),
    members: z
      .array(AgentTeamMemberChangeSchema)
      .max(AGENT_TEAM_CHANGE_MAX_OPERATIONS)
  })
  .strict();
export type AgentTeamChange = z.infer<typeof AgentTeamChangeSchema>;

export const AgentTeamChangeReviewSchema = AgentTeamChangeSchema.extend({
  teamName: z.string().min(1).max(80),
  boundBookCount: z.number().int().nonnegative(),
  enabledAsDefault: z.boolean()
}).strict();
export type AgentTeamChangeReview = z.infer<typeof AgentTeamChangeReviewSchema>;

/** Internal Agent-to-Main commands, intercepted before reaching Core. */
export const TeamManagementCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("agentTeams.listActive"),
    payload: z.object({ scope: LibraryManagementScopeSchema }).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agentTeams.readActiveMembers"),
    payload: AgentTeamMembersReadInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agentTeams.previewActiveChange"),
    payload: AgentTeamChangePreviewInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agentTeams.applyActiveChange"),
    payload: AgentTeamChangeSchema.extend({
      reviewRequestId: z.string().min(1).max(512)
    }).strict()
  })
] as const;

export const AgentTeamPromptSavedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("agentTeams.prompt_saved"),
    payload: z.object({ teamId: AgentTeamProfileIdSchema }).strict()
  });

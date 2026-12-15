import { z } from "zod";
import {
  WEMEDIA_AGENT_IDS,
  WeMediaAgentIdSchema,
  type WeMediaAgentId
} from "./wemedia-agent-settings";
import {
  AgentTeamParallelSubagentsSchema,
  AgentTeamUsageInstructionsSchema,
  ShortAgentSubagentDefinitionSchema,
  type ShortAgentSubagentDefinition
} from "./agent-team";

export const WEMEDIA_AGENT_SUBAGENT_MAX_COUNT = 60;

function validateUniqueWeMediaSubagents(
  subagents: readonly ShortAgentSubagentDefinition[],
  context: z.core.$RefinementCtx<unknown>
): void {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  subagents.forEach((subagent, index) => {
    if (seenIds.has(subagent.id)) {
      context.addIssue({
        code: "custom",
        path: [index, "id"],
        message: `Duplicate subagent id: ${subagent.id}`
      });
    }
    seenIds.add(subagent.id);

    const normalizedName = subagent.name.toLocaleLowerCase();
    if (seenNames.has(normalizedName)) {
      context.addIssue({
        code: "custom",
        path: [index, "name"],
        message: `Duplicate subagent name: ${subagent.name}`
      });
    }
    seenNames.add(normalizedName);
  });
}

function validateCompleteWeMediaAgentTeams(
  teams: readonly { parentAgentId: WeMediaAgentId }[],
  context: z.core.$RefinementCtx<unknown>
): void {
  const seen = new Set<WeMediaAgentId>();
  teams.forEach((team, index) => {
    if (seen.has(team.parentAgentId)) {
      context.addIssue({
        code: "custom",
        path: ["teams", index, "parentAgentId"],
        message: `Duplicate subagent team for parent agent: ${team.parentAgentId}`
      });
    }
    seen.add(team.parentAgentId);
  });
  for (const parentAgentId of WEMEDIA_AGENT_IDS) {
    if (!seen.has(parentAgentId)) {
      context.addIssue({
        code: "custom",
        path: ["teams"],
        message: `Missing subagent team for parent agent: ${parentAgentId}`
      });
    }
  }
}

const WeMediaAgentTeamSchema = z.object({
  parentAgentId: WeMediaAgentIdSchema,
  subagents: z
    .array(ShortAgentSubagentDefinitionSchema)
    .max(WEMEDIA_AGENT_SUBAGENT_MAX_COUNT)
    .superRefine(validateUniqueWeMediaSubagents)
});

export const WeMediaAgentTeamSettingsSchema = z
  .object({
    workspaceType: z.literal("wemedia"),
    usageInstructions: AgentTeamUsageInstructionsSchema,
    parallelSubagents: AgentTeamParallelSubagentsSchema,
    teams: z.array(WeMediaAgentTeamSchema).length(WEMEDIA_AGENT_IDS.length)
  })
  .strict()
  .superRefine((value, context) => {
    validateCompleteWeMediaAgentTeams(value.teams, context);
  });
export type WeMediaAgentTeamSettings = z.infer<
  typeof WeMediaAgentTeamSettingsSchema
>;

export const WeMediaAgentTeamSettingsInputSchema =
  WeMediaAgentTeamSettingsSchema;
export type WeMediaAgentTeamSettingsInput = z.infer<
  typeof WeMediaAgentTeamSettingsInputSchema
>;

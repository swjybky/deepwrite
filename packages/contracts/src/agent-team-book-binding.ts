import { z } from "zod";
import type { ActiveAgentTeams } from "./renderer-primitives";

export const AGENT_TEAM_BOOK_BINDING_MAX_TEAMS = 20;

export const AgentTeamProfileIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

export const LinkedAgentTeamIdsSchema = z
  .array(AgentTeamProfileIdSchema)
  .max(AGENT_TEAM_BOOK_BINDING_MAX_TEAMS)
  .refine((ids) => new Set(ids).size === ids.length, "绑定的团队不能重复");
export type LinkedAgentTeamIds = z.infer<typeof LinkedAgentTeamIdsSchema>;

export const AgentTeamBookIdSchema = z.string().trim().min(1).max(512);

/** Book id → bound teams, in the order the user bound them. */
export const AgentTeamBookBindingsSchema = z.record(
  AgentTeamBookIdSchema,
  LinkedAgentTeamIdsSchema.min(1)
);
export type AgentTeamBookBindings = z.infer<typeof AgentTeamBookBindingsSchema>;

export const AgentTeamBookBindingDiskSchema = z.object({
  version: z.literal(1),
  bindings: AgentTeamBookBindingsSchema
});

export {
  activeAgentTeamMembers,
  activeAgentTeams,
  type ActiveAgentTeams
} from "./renderer-primitives";

/** Runs in parallel only when every active team allows it. */
export function activeAgentTeamsParallel(active: ActiveAgentTeams): boolean {
  return (
    active.teams.length > 0 &&
    active.teams.every((team) => team.settings.parallelSubagents)
  );
}

export function agentTeamBoundBookCount(
  bindings: AgentTeamBookBindings | undefined,
  teamId: string
): number {
  return Object.values(bindings ?? {}).filter((ids) => ids.includes(teamId))
    .length;
}

/** Drops a deleted team; a book left with no teams returns to the default. */
export function withoutAgentTeamBindings(
  bindings: AgentTeamBookBindings,
  teamId: string
): AgentTeamBookBindings {
  const next: AgentTeamBookBindings = {};
  for (const [bookId, ids] of Object.entries(bindings)) {
    const remaining = ids.filter((id) => id !== teamId);
    if (remaining.length > 0) next[bookId] = remaining;
  }
  return next;
}

import {
  AgentTeamProfileSchema,
  type AgentTeamProfile
} from "@deepwrite/contracts";
import basicLongDefaultTeamData from "./basic-long-default-team.json";
import longPresetCompanionTeamData from "./long-preset-companion-team.json";

const BUILTIN_AGENT_TEAMS: readonly AgentTeamProfile[] = [
  basicLongDefaultTeamData,
  longPresetCompanionTeamData
].map((data) => AgentTeamProfileSchema.parse({ ...data, isBuiltin: true }));

export function getBuiltinAgentTeams(): AgentTeamProfile[] {
  return structuredClone([...BUILTIN_AGENT_TEAMS]);
}

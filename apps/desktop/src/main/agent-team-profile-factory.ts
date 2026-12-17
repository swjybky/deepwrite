import { randomUUID } from "node:crypto";
import {
  DEFAULT_WEMEDIA_AGENT_TEAM_SETTINGS,
  DEFAULT_ACADEMIC_AGENT_TEAM_SETTINGS,
  DEFAULT_AGENT_TEAM_SETTINGS,
  DEFAULT_LONG_AGENT_TEAM_SETTINGS,
  DEFAULT_MYSTERY_AGENT_TEAM_SETTINGS,
  DEFAULT_SCRIPT_AGENT_TEAM_SETTINGS,
  type AgentTeamProfile,
  type AgentTeamProfileSaveInput,
  type AgentTeamWorkspaceType
} from "@deepwrite/contracts";

function createTeamId(): string {
  return `team_${randomUUID().replaceAll("-", "")}`;
}

export function defaultAgentTeamId(type: AgentTeamWorkspaceType): string {
  return `team_default_${type}`;
}

export function defaultAgentTeamName(
  workspaceType: AgentTeamWorkspaceType
): string {
  return workspaceType === "short"
    ? "默认短篇团队"
    : workspaceType === "script"
      ? "默认剧本团队"
      : workspaceType === "wemedia"
        ? "默认自媒体团队"
        : workspaceType === "academic"
          ? "默认学术团队"
          : workspaceType === "mystery"
            ? "默认剧本杀团队"
            : "默认长篇团队";
}

export function createAgentTeamProfile(
  workspaceType: AgentTeamWorkspaceType,
  name?: string,
  settings?: AgentTeamProfileSaveInput["settings"]
): AgentTeamProfile {
  // Only the factory seeds share an identity across installations. An explicit
  // name (including a reused default name) always creates an independent team.
  const base = {
    id:
      name === undefined &&
      settings === undefined &&
      workspaceType !== "academic" &&
      workspaceType !== "mystery"
        ? defaultAgentTeamId(workspaceType)
        : createTeamId(),
    name: name ?? defaultAgentTeamName(workspaceType)
  };
  if (workspaceType === "short") {
    return {
      ...base,
      workspaceType,
      settings: structuredClone(
        settings?.workspaceType === "short"
          ? settings
          : DEFAULT_AGENT_TEAM_SETTINGS
      )
    };
  }
  if (workspaceType === "script") {
    return {
      ...base,
      workspaceType,
      settings: structuredClone(
        settings?.workspaceType === "script"
          ? settings
          : DEFAULT_SCRIPT_AGENT_TEAM_SETTINGS
      )
    };
  }
  if (workspaceType === "wemedia") {
    return {
      ...base,
      workspaceType,
      settings: structuredClone(
        settings?.workspaceType === "wemedia"
          ? settings
          : DEFAULT_WEMEDIA_AGENT_TEAM_SETTINGS
      )
    };
  }
  if (workspaceType === "academic") {
    return {
      ...base,
      workspaceType,
      settings: structuredClone(
        settings?.workspaceType === "academic"
          ? settings
          : DEFAULT_ACADEMIC_AGENT_TEAM_SETTINGS
      )
    };
  }
  if (workspaceType === "mystery") {
    return {
      ...base,
      workspaceType,
      settings: structuredClone(
        settings?.workspaceType === "mystery"
          ? settings
          : DEFAULT_MYSTERY_AGENT_TEAM_SETTINGS
      )
    };
  }
  return {
    ...base,
    workspaceType,
    settings: structuredClone(
      settings?.workspaceType === "long"
        ? settings
        : DEFAULT_LONG_AGENT_TEAM_SETTINGS
    )
  };
}

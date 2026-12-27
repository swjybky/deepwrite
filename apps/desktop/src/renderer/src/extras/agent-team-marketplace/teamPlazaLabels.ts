import { wm } from "../../i18n/weMedia";
import type {
  AgentTeamWorkspaceType,
  MarketplaceStatus,
  SubagentAgentMode
} from "@deepwrite/contracts";
import { academicAgentT } from "../../components/academic/academicAgentLabels";
import { registerFeatureMessages } from "../../i18n";
import agentTeamMarketplaceZh from "../../i18n/messages/extras/agent-team-marketplace/zh-CN";
import agentTeamMarketplaceEn from "../../i18n/messages/extras/agent-team-marketplace/en-US";

export const teamPlazaT = registerFeatureMessages(
  "extras.agentTeamMarketplace",
  {
    "zh-CN": agentTeamMarketplaceZh,
    "en-US": agentTeamMarketplaceEn
  }
);
const t = teamPlazaT;

/** The server refuses teams of any other writing type. */
export const TEAM_PLAZA_WORKSPACE_TYPES: readonly AgentTeamWorkspaceType[] = [
  "short",
  "script",
  "long"
];

export function workspaceTypeLabel(type: AgentTeamWorkspaceType): string {
  return type === "short"
    ? t("short")
    : type === "script"
      ? t("script")
      : type === "long"
        ? t("long")
        : type === "wemedia"
          ? wm("type")
          : academicAgentT("tabLabel");
}

export function statusLabel(status: MarketplaceStatus): string {
  switch (status) {
    case "draft":
      return t("draft");
    case "pending":
      return t("pending");
    case "published":
      return t("published");
    case "rejected":
      return t("rejected");
    case "archived":
      return t("archived");
    case "deleted":
      return t("deleted");
  }
}

export function agentModeLabel(mode: SubagentAgentMode): string {
  return mode === "pure-read"
    ? t("modePureRead")
    : mode === "pure-bare"
      ? t("modePureBare")
      : t("modeStandard");
}

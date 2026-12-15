import { wm } from "../i18n/weMedia";
import { createScopedTranslator } from "../i18n";
import { academicTreeT } from "./academic/academicTreeLabels";
import type {
  AcademicAgentId,
  BuiltInReasoningLevel,
  SubagentAgentMode,
  SubagentWebSearchMode,
  WorkspaceAgentId
} from "@deepwrite/contracts";

const t = createScopedTranslator("components.agentTeamSettingsMeta");

export interface ParentAgentMeta {
  id: WorkspaceAgentId | AcademicAgentId | "wemedia";
  label: string;
}

export const WEMEDIA_PARENT_AGENT = {
  id: "wemedia",
  get label() {
    return wm("agent");
  }
} as const satisfies ParentAgentMeta;
export const ACADEMIC_PARENT_AGENT = {
  id: "academic",
  get label() {
    return academicTreeT("academicAgent");
  }
} as const satisfies ParentAgentMeta;

export const SHORT_PARENT_AGENT = {
  id: "short",
  get label() {
    return t("shortStoryAgent");
  }
} as const satisfies ParentAgentMeta;

export const SCRIPT_PARENT_AGENTS = [
  {
    id: "script",
    get label() {
      return t("screenplayAgent");
    }
  }
] as const satisfies readonly ParentAgentMeta[];

export const BUILT_IN_THINKING_LABELS: Record<BuiltInReasoningLevel, string> = {
  get minimal() {
    return t("minimal");
  },
  get low() {
    return t("low");
  },
  get medium() {
    return t("medium");
  },
  get high() {
    return t("high");
  },
  get xhigh() {
    return t("extraHigh");
  },
  get max() {
    return t("maximum");
  }
};

export const SUBAGENT_WEB_SEARCH_LABELS: Record<SubagentWebSearchMode, string> =
  {
    get inherit() {
      return t("webSearchInherit");
    },
    get on() {
      return t("webSearchOn");
    },
    get off() {
      return t("webSearchOff");
    }
  };

export const SUBAGENT_AGENT_MODE_LABELS: Record<SubagentAgentMode, string> = {
  get standard() {
    return t("agentModeStandard");
  },
  get "pure-read"() {
    return t("agentModePureRead");
  },
  get "pure-bare"() {
    return t("agentModePureBare");
  }
};

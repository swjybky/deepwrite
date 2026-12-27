import type { LocalAgentProvider } from "@deepwrite/contracts/renderer";
import { localNames } from "../composables/localAgentProviders";
import { createScopedTranslator } from "../i18n";

const webSearchT = createScopedTranslator("components.webSearchSettings");
const externalControlT = createScopedTranslator("extras.externalControl");
const t = createScopedTranslator("components.settingsPage");

export type CustomModelTab = "llm" | "asr" | "tts" | "image";
export type ExternalProviderTab = "antigravity" | LocalAgentProvider;
export type SettingsTarget =
  | { category: "custom-models"; tab?: CustomModelTab }
  | { category: "external-providers"; tab?: ExternalProviderTab }
  | { category: "site-official-models"; tab?: "models" | "agent" }
  | {
      category: Exclude<
        CategoryId,
        "custom-models" | "external-providers" | "site-official-models"
      >;
    };

export interface SettingsTab<T extends string> {
  id: T;
  label: string;
  keywords: string;
}

export const customModelTabs: SettingsTab<CustomModelTab>[] = [
  {
    id: "llm",
    get label() {
      return t("llmTab");
    },
    keywords: "LLM JEV DeepSeek OpenAI"
  },
  {
    id: "asr",
    get label() {
      return t("asrTab");
    },
    get keywords() {
      return t("asrKeywords");
    }
  },
  {
    id: "tts",
    get label() {
      return t("ttsTab");
    },
    get keywords() {
      return t("ttsKeywords");
    }
  },
  {
    id: "image",
    get label() {
      return t("imageTab");
    },
    get keywords() {
      return t("imageKeywords");
    }
  }
];

export const externalProviderTabs: SettingsTab<ExternalProviderTab>[] = [
  {
    id: "antigravity",
    label: "Antigravity",
    keywords: "反重力 ACP Google Gemini"
  },
  { id: "codex", label: localNames.codex, keywords: "GPT OpenAI ChatGPT" },
  {
    id: "claude-code",
    label: localNames["claude-code"],
    keywords: "Anthropic"
  },
  {
    id: "pi",
    label: localNames.pi,
    keywords: "Pi Code Agent pi-coding-agent pi-subagents ChatGPT OpenAI"
  }
];

export interface SettingsCategory {
  id: string;
  label: string;
  keywords?: string;
  icon?:
    | "directory"
    | "sparkles"
    | "globe"
    | "model"
    | "ledger"
    | "brain"
    | "settings"
    | "wand"
    | "archive"
    | "terminal";
}

export interface SettingsSection {
  id: string;
  label: string;
  categories: readonly SettingsCategory[];
}

export const settingsSections = [
  {
    id: "personal",
    get label() {
      return t("personal");
    },
    categories: [
      {
        id: "general",
        get label() {
          return t("general");
        },
        icon: "settings"
      },
      {
        id: "directory",
        get label() {
          return t("storage");
        },
        icon: "directory",
        get keywords() {
          return t("storageUserDataHistoryDefaultLocationWorkspaceFolder");
        }
      },
      {
        id: "body-text",
        get label() {
          return t("manuscriptText");
        },
        get keywords() {
          return t("manuscriptTextKeywords");
        },
        icon: "wand"
      },
      {
        id: "appearance",
        get label() {
          return t("appearance");
        },
        icon: "sparkles"
      },
      {
        id: "configuration",
        get label() {
          return t("contextSettings");
        },
        icon: "model"
      },
      {
        id: "web-search",
        get label() {
          return webSearchT("title");
        },
        get keywords() {
          return webSearchT("keywords");
        },
        icon: "globe"
      },
      {
        id: "external-control",
        get label() {
          return externalControlT("title");
        },
        get keywords() {
          return externalControlT("keywords");
        },
        icon: "brain"
      }
    ]
  },
  {
    id: "models-and-usage",
    get label() {
      return t("modelsAndUsage");
    },
    categories: [
      {
        id: "usage",
        get label() {
          return t("usage");
        },
        icon: "ledger"
      },
      {
        id: "free-models",
        get label() {
          return t("freeModels");
        },
        icon: "model"
      },
      {
        id: "custom-models",
        get label() {
          return t("customModelSettings");
        },
        icon: "model"
      },
      {
        id: "external-providers",
        get label() {
          return t("externalProviders");
        },
        icon: "terminal"
      },
      {
        id: "site-official-models",
        get label() {
          return t("officialSiteModels");
        },
        get keywords() {
          return t("officialSiteKeywords");
        },
        icon: "model"
      }
    ]
  },
  {
    id: "creation",
    get label() {
      return t("writing");
    },
    categories: [
      {
        id: "short-agents",
        get label() {
          return t("workspaceSettings");
        },
        icon: "brain"
      },
      {
        id: "skill-library-agent",
        get label() {
          return t("skillLibrarySettings");
        },
        icon: "wand"
      },
      {
        id: "material-library-agent",
        get label() {
          return t("materialLibrarySettings");
        },
        icon: "archive"
      },
      {
        id: "more-features",
        get label() {
          return t("moreFeaturesSettings");
        },
        get keywords() {
          return t("moreFeaturesKeywords");
        },
        icon: "settings"
      }
    ]
  },
  {
    id: "archived",
    get label() {
      return t("archived");
    },
    categories: [
      {
        id: "archived-conversations",
        get label() {
          return t("archivedConversations");
        },
        icon: "archive"
      }
    ]
  },
  {
    id: "experimental",
    get label() {
      return t("experimentalFeatures");
    },
    categories: [
      {
        id: "virtual-directory",
        get label() {
          return t("vdir.title");
        },
        get keywords() {
          return t("vdir.keywords");
        },
        icon: "directory"
      }
    ]
  }
] as const satisfies readonly SettingsSection[];

type CategoryId = (typeof settingsSections)[number]["categories"][number]["id"];

export function searchSettingsTarget(
  category: SettingsCategory & { id: CategoryId },
  search: string
): SettingsTarget | undefined {
  const query = search.trim().toLocaleLowerCase();
  const matches = (item: { label: string; keywords?: string }) =>
    `${item.label} ${item.keywords ?? ""}`.toLocaleLowerCase().includes(query);
  const { id } = category;
  if (query && id === "custom-models") {
    const tab = customModelTabs.find(matches);
    if (tab) return { category: id, tab: tab.id };
  }
  if (query && id === "external-providers") {
    const tab = externalProviderTabs.find(matches);
    if (tab) return { category: id, tab: tab.id };
  }
  return matches(category) ? { category: id } : undefined;
}

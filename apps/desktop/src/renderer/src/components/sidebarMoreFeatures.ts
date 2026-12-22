import { createScopedTranslator } from "../i18n";
import type { IconName } from "../types/workspace";
import type { MoreFeatureId, MoreFeaturesSettings } from "@deepwrite/contracts";

const t = createScopedTranslator("components.sidebarMoreFeatures");
const identityT = createScopedTranslator("extras.bookIdentity");
const packT = createScopedTranslator("extras.longMaterialPack");
const rankT = createScopedTranslator("extras.rankRadar");
export const moreFeatures: Array<{
  id: MoreFeatureId;
  label: string;
  description: string;
  icon: IconName;
}> = [
  {
    id: "chat-assistant",
    get label() {
      return t("chat");
    },
    get description() {
      return t("openStandaloneChatAssistant");
    },
    icon: "message"
  },
  {
    id: "skill-marketplace",
    get label() {
      return t("marketplace");
    },
    get description() {
      return t("discoverSkillsAndTeams");
    },
    icon: "globe"
  },
  {
    id: "rank-radar",
    get label() {
      return rankT("title");
    },
    get description() {
      return rankT("sidebarDescription");
    },
    icon: "trending-up"
  },
  {
    id: "short-book-analysis",
    get label() {
      return t("shortStoryAnalysis");
    },
    get description() {
      return t("analyzeFullWorksCombiningUpTo10Books");
    },
    icon: "book"
  },
  {
    id: "long-book-analysis",
    get label() {
      return t("novelAnalysis");
    },
    get description() {
      return t("extractNovelPlotCharactersAndStyleInBatches");
    },
    icon: "book"
  },
  {
    id: "device-sync",
    get label() {
      return t("deviceSync");
    },
    get description() {
      return t("continueWritingUsingYourOwnCloudDrive");
    },
    icon: "archive"
  },
  {
    id: "long-book-decomposition",
    get label() {
      return t("longBookDecompositionTitle");
    },
    get description() {
      return t("longBookDecompositionDescription");
    },
    icon: "book"
  },
  {
    id: "long-material-pack",
    get label() {
      return packT("title");
    },
    get description() {
      return packT("sidebarDescription");
    },
    icon: "library"
  },
  {
    id: "revision-analysis",
    get label() {
      return t("revisionAnalysis");
    },
    get description() {
      return t("learnReusableSkillsFromManuscriptRevisions");
    },
    icon: "file"
  },
  {
    id: "style-comparison",
    get label() {
      return t("styleComparison");
    },
    get description() {
      return t("compareTheStyleAndSimilarityOfTwoTexts");
    },
    icon: "file"
  },
  {
    id: "book-identity",
    get label() {
      return identityT("title");
    },
    get description() {
      return identityT("description");
    },
    icon: "image"
  },
  {
    id: "cloud-backup",
    get label() {
      return t("cloudBackup");
    },
    get description() {
      return t("backUpTheWorkspaceAndReferences");
    },
    icon: "archive"
  },
  {
    id: "zhuque-detection",
    get label() {
      return t("aITextDetection");
    },
    get description() {
      return t("detectAIGeneratedText");
    },
    icon: "globe"
  },
  {
    id: "dw-preset-workbench",
    get label() {
      return t("dwPresetWorkbench");
    },
    get description() {
      return t("writePersonasPartsAndModesForDwPresets");
    },
    icon: "wand"
  }
];

const featureById = new Map(
  moreFeatures.map((feature) => [feature.id, feature])
);

export function configuredMoreFeatures(
  settings: MoreFeaturesSettings,
  { dwPresetEnabled = false }: { dwPresetEnabled?: boolean } = {}
) {
  const marketplaceVisible = settings.some(
    ({ id, visible }) =>
      (id === "skill-marketplace" || id === "agent-team-marketplace") && visible
  );
  let marketplaceAdded = false;
  return settings.flatMap((preference) => {
    if (preference.id === "cloud-backup") return [];
    if (preference.id === "dw-preset-workbench" && !dwPresetEnabled) return [];
    if (
      preference.id === "skill-marketplace" ||
      preference.id === "agent-team-marketplace"
    ) {
      if (marketplaceAdded) return [];
      marketplaceAdded = true;
      return [
        {
          id: "skill-marketplace" as const,
          visible: marketplaceVisible,
          feature: featureById.get("skill-marketplace")!
        }
      ];
    }
    const feature = featureById.get(preference.id);
    return feature ? [{ ...preference, feature }] : [];
  });
}

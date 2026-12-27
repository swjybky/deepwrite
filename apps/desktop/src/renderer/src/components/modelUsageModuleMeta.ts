import { wm } from "../i18n/weMedia";
import { createScopedTranslator } from "../i18n";
import { academicTreeT } from "./academic/academicTreeLabels";
import { mysteryLabels } from "../features/mystery/mysterySharedLabels";
import type { ModelUsageModule } from "@deepwrite/contracts";

const t = createScopedTranslator("components.modelUsageModuleMeta");
const moreFeaturesT = createScopedTranslator("components.sidebarMoreFeatures");
const identityT = createScopedTranslator("extras.bookIdentity");
const packT = createScopedTranslator("extras.longMaterialPack");

export const MODULE_META: Record<ModelUsageModule, { label: string }> = {
  "work-graph-auto-update": {
    get label() {
      return t("workGraphs");
    }
  },
  "book-identity": {
    get label() {
      return identityT("title");
    }
  },
  "long-book-decomposition": {
    get label() {
      return moreFeaturesT("longBookDecompositionTitle");
    }
  },
  "long-material-pack": {
    get label() {
      return packT("title");
    }
  },
  "short-writing": {
    get label() {
      return t("shortStoryWriting");
    }
  },
  "script-writing": {
    get label() {
      return t("screenplayWriting");
    }
  },
  "long-writing": {
    get label() {
      return t("novelWriting");
    }
  },
  "wemedia-writing": {
    get label() {
      return wm("type");
    }
  },
  "academic-writing": {
    get label() {
      return academicTreeT("academicWritingModule");
    }
  },
  "mystery-writing": {
    get label() {
      return mysteryLabels("mysteryWriting");
    }
  },
  "skill-library": {
    get label() {
      return t("skillLibrary");
    }
  },
  "material-library": {
    get label() {
      return t("materialLibrary");
    }
  },
  "learning-imitation": {
    get label() {
      return t("learnAndImitateRetired");
    }
  },
  "style-comparison": {
    get label() {
      return t("styleComparison");
    }
  },
  "revision-analysis": {
    get label() {
      return t("revisionAnalysis");
    }
  },
  "short-book-analysis": {
    get label() {
      return t("shortStoryAnalysis");
    }
  },
  "long-book-analysis": {
    get label() {
      return t("novelAnalysis");
    }
  },
  "subagent-authoring": {
    get label() {
      return t("subagent");
    }
  },
  "assistant-chat": {
    get label() {
      return t("chatAssistant");
    }
  },
  "model-test": {
    get label() {
      return t("modelTesting");
    }
  },
  "dw-preset-test": {
    get label() {
      return t("dwPresetTestRun");
    }
  },
  unknown: {
    get label() {
      return t("other");
    }
  }
};

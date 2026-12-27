import type {
  PlazaModelProvider,
  PlazaScores,
  PlazaWritingMetric,
  PlazaWritingModel
} from "@deepwrite/contracts/renderer";
import { registerFeatureMessages } from "../../../i18n";
import writingEn from "../../../i18n/messages/extras/plaza-writing/en-US";
import writingZh from "../../../i18n/messages/extras/plaza-writing/zh-CN";
import type { PopupSelectOption } from "../../../types/popupSelect";

export const writingT = registerFeatureMessages("extras.plazaWriting", {
  "zh-CN": writingZh,
  "en-US": writingEn
});

export const WRITING_METRICS: readonly {
  key: keyof PlazaScores;
  sort: PlazaWritingMetric;
  low: "aiFlavorLow" | "fluencyLow" | "appealLow";
  high: "aiFlavorHigh" | "fluencyHigh" | "appealHigh";
}[] = [
  {
    key: "aiFlavor",
    sort: "ai_flavor",
    low: "aiFlavorLow",
    high: "aiFlavorHigh"
  },
  { key: "fluency", sort: "fluency", low: "fluencyLow", high: "fluencyHigh" },
  { key: "appeal", sort: "appeal", low: "appealLow", high: "appealHigh" }
];

/** The site stores the unnamed level of every model as `default`. */
export const levelLabel = (level: string) =>
  level === "default" ? writingT("defaultLevel") : level;

export const modelLabel = (
  model: Pick<PlazaWritingModel, "model" | "thinkingLevel">
) => [model.model, levelLabel(model.thinkingLevel)].filter(Boolean).join(" · ");

export const modelOptions = (
  providers: readonly PlazaModelProvider[]
): PopupSelectOption[] =>
  providers.flatMap((provider) =>
    provider.models.map((model) => ({
      value: model.id,
      label: model.name,
      group: { key: provider.id, label: provider.name }
    }))
  );

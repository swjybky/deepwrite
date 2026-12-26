import type { BuiltInReasoningLevel } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../i18n";

const t = createScopedTranslator("workspace.conversationModelOptions");

export const builtInThinkingLabels: Record<BuiltInReasoningLevel, string> = {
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

export function externalThoughtOption({
  id,
  name
}: {
  id: string;
  name: string;
}) {
  if (Object.hasOwn(builtInThinkingLabels, id))
    return {
      value: id,
      label: builtInThinkingLabels[id as BuiltInReasoningLevel]
    };
  return {
    value: id,
    label: id === "off" || id === "ultra" || id === "persistent" ? t(id) : name
  };
}

import { registerFeatureMessages } from "../../i18n";
import zh from "../../i18n/messages/components/workGraphs/zh-CN";
import en from "../../i18n/messages/components/workGraphs/en-US";
import type { WorkGraphKind } from "@deepwrite/contracts/renderer";
export const t = registerFeatureMessages("components.workGraphs", {
  "zh-CN": zh,
  "en-US": en
});
export const kindName = (kind: WorkGraphKind, type?: string) =>
  t(
    kind !== "world_map"
      ? kind
      : type === "script"
        ? "scriptMap"
        : type === "short"
          ? "shortMap"
          : "world_map"
  );

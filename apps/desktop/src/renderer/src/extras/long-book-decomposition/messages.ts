import { registerFeatureMessages } from "../../i18n";
import longBookDecompositionZh from "../../i18n/messages/extras/long-book-decomposition/zh-CN";
import longBookDecompositionEn from "../../i18n/messages/extras/long-book-decomposition/en-US";

export const decompositionT = registerFeatureMessages(
  "extras.longBookDecomposition",
  {
    "zh-CN": longBookDecompositionZh,
    "en-US": longBookDecompositionEn
  }
);

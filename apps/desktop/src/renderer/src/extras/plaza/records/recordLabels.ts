import { registerFeatureMessages } from "../../../i18n";
import recordsEn from "../../../i18n/messages/extras/plaza-records/en-US";
import recordsZh from "../../../i18n/messages/extras/plaza-records/zh-CN";

export const recordsT = registerFeatureMessages("extras.plazaRecords", {
  "zh-CN": recordsZh,
  "en-US": recordsEn
});

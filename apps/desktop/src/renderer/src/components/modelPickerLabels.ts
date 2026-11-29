import { registerFeatureMessages } from "../i18n";
import zh from "../i18n/messages/components/conversationModelConfigSelect/zh-CN";
import en from "../i18n/messages/components/conversationModelConfigSelect/en-US";

export const modelPickerT = registerFeatureMessages(
  "components.conversationModelConfigSelect",
  { "zh-CN": zh, "en-US": en }
);

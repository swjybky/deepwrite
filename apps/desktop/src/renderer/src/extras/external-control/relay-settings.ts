import type {
  ExternalRelayOverview,
  ExternalRelaySettingsIntent
} from "@deepwrite/contracts/renderer";
import { shallowRef } from "vue";
import zh from "../../../../localization/external-relay/zh-CN";
import en from "../../../../localization/external-relay/en-US";
import { deepwriteApi } from "../../api/deepwrite";
import { locale, registerFeatureMessages } from "../../i18n";

export const relayText = registerFeatureMessages("extras.externalRelay", {
  "zh-CN": zh,
  "en-US": en
});
export const relayState = shallowRef<ExternalRelayOverview | null>(null);

export function formatRelayDate(value: string): string {
  return new Date(value).toLocaleString(locale.value);
}

export async function relaySettings(
  intent: ExternalRelaySettingsIntent
): Promise<void> {
  const before = relayState.value;
  const api = deepwriteApi()?.externalControl;
  if (!api) throw new Error(relayText("unavailable"));
  const snapshot = await api.relaySettings(intent);
  // Main can deliver a newer event while the command response is in transit.
  if (relayState.value === before) relayState.value = snapshot;
}

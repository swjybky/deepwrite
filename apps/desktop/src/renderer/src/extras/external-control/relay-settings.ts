import type {
  ExternalRelayOverview,
  ExternalRelaySettingsIntent,
  OfficialMcpIntent,
  OfficialMcpOverview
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
export const officialState = shallowRef<OfficialMcpOverview | null>(null);

export function formatRelayDate(value: string): string {
  return new Date(value).toLocaleString(locale.value);
}

function api() {
  const value = deepwriteApi()?.externalControl;
  if (!value)
    throw Object.assign(new Error("unavailable"), {
      code: "officialMcp.unavailable"
    });
  return value;
}

export async function relaySettings(
  intent: ExternalRelaySettingsIntent
): Promise<void> {
  const before = relayState.value;
  const snapshot = await api().relaySettings(intent);
  // Main can deliver a newer event while the command response is in transit.
  if (relayState.value === before) relayState.value = snapshot;
}

export async function officialMcp(intent: OfficialMcpIntent): Promise<void> {
  officialState.value = await api().officialMcp(intent);
}

export async function officialMcpToken(): Promise<string> {
  return (await api().officialMcpToken()).token;
}

const errorKeys = new Set(
  Object.keys(zh).filter((key) => key.startsWith("error_"))
);
/** Main only sends fixed `officialMcp.<code>` codes; anything else is generic. */
export function officialMcpErrorText(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code).replace(/^officialMcp\./u, "")
      : "";
  const key = "error_" + code;
  return relayText(
    (errorKeys.has(key) ? key : "error_unavailable") as keyof typeof zh
  );
}

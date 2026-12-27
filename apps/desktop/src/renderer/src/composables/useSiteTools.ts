import { shallowRef } from "vue";
import type {
  SiteOfficialQuota,
  SiteToolCatalog,
  SiteToolMeter,
  SiteToolService
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { registerFeatureMessages } from "../i18n";
import en from "../i18n/messages/components/siteTools/en-US";
import zh from "../i18n/messages/components/siteTools/zh-CN";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";

export const siteToolsT = registerFeatureMessages("components.siteTools", {
  "zh-CN": zh,
  "en-US": en
});
const t = siteToolsT;
const catalog = shallowRef<SiteToolCatalog | null>(null);
let loading: Promise<SiteToolCatalog | null> | undefined;

function refreshCatalog() {
  const api = deepwriteApi()?.models;
  if (!api?.querySiteTools) return Promise.resolve(null);
  loading ??= api
    .querySiteTools()
    .then((value) => (catalog.value = value))
    .catch(() => (catalog.value = null))
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

function item(id: SiteToolMeter) {
  return catalog.value?.tools.find((entry) => entry.id === id);
}

function siteToolPrice(service: SiteToolService) {
  if (!catalog.value) return t("unavailable");
  if (service !== "web") {
    return t(service === "asr" ? "hour" : "characters", {
      price: item(service)!.priceMicros / 1_000_000
    });
  }
  const perCall = (meter: "search" | "fetch") =>
    t("calls", {
      price: Number((item(meter)!.priceMicros / 1_000_000_000).toFixed(9))
    });
  const search = perCall("search");
  const fetch = perCall("fetch");
  return search === fetch
    ? t("both", { price: search })
    : t("separate", { search, fetch });
}

function blockedReason(
  service: SiteToolService,
  quota: SiteOfficialQuota | null
) {
  const available =
    service === "web"
      ? item("search")?.available && item("fetch")?.available
      : item(service)?.available;
  if (!available) return t("unavailable");
  if (!quota) return t("invalid");
  if (!quota.allowedTools?.includes(service)) return t("forbidden");
  if (quota.remaining === 0) return t("exhausted");
  return "";
}

async function confirmSiteTool(
  service: SiteToolService
): Promise<string | undefined> {
  const api = deepwriteApi();
  if (!api) return;
  try {
    const [latest, quota, search] = await Promise.all([
      refreshCatalog(),
      api.models.querySiteOfficialQuota(),
      service === "web" ? api.webSearch.getSettings() : undefined
    ]);
    const reason = blockedReason(service, quota);
    if (!latest || reason) {
      uiMessage.warning(reason || t("invalid"));
      return;
    }
    const confirmed = await uiConfirm({
      message: t(
        service === "asr"
          ? "consentAsr"
          : service === "tts"
            ? "consentTts"
            : "consentWeb",
        {
          price: siteToolPrice(service),
          state: t(search?.enabled ? "webOn" : "webOff")
        }
      ),
      confirmLabel: t("use")
    });
    return confirmed ? latest.version : undefined;
  } catch {
    uiMessage.warning(t("invalid"));
    return;
  }
}

export function useSiteTools() {
  void refreshCatalog();
  return {
    catalog,
    refreshCatalog,
    siteToolPrice,
    blockedReason,
    confirmSiteTool
  };
}

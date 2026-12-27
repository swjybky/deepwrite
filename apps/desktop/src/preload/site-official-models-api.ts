import type {
  ModelSettings,
  SiteOfficialQuota,
  SiteOfficialQuotaMergeInput,
  SiteOfficialQuotaMergeResult,
  SiteToolCatalog,
  SiteToolUsage
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export async function saveSiteOfficialModelToken(
  rawApiKey: string
): Promise<ModelSettings> {
  const apiKey = rawApiKey.trim();
  if (!apiKey || apiKey.length > 16_000) {
    throw new Error("请输入有效的官方小站模型密钥。");
  }
  return callCommand<ModelSettings>("models.saveSiteOfficialToken", { apiKey });
}

export function clearSiteOfficialModelToken(): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.clearSiteOfficialToken");
}

export function refreshSiteOfficialModels(): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.refreshSiteOfficial");
}

export function querySiteOfficialQuota(): Promise<SiteOfficialQuota> {
  return callCommand<SiteOfficialQuota>("models.querySiteOfficialQuota");
}

export function setSiteOfficialModelEnabled(
  modelId: string,
  enabled: boolean
): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.setSiteOfficialModelEnabled", {
    modelId,
    enabled
  });
}

export function mergeSiteOfficialQuota(
  input: SiteOfficialQuotaMergeInput
): Promise<SiteOfficialQuotaMergeResult> {
  return callCommand<SiteOfficialQuotaMergeResult>(
    "models.mergeSiteOfficialQuota",
    input
  );
}

export const siteOfficialModelsApi = {
  saveSiteOfficialToken: saveSiteOfficialModelToken,
  clearSiteOfficialToken: clearSiteOfficialModelToken,
  refreshSiteOfficial: refreshSiteOfficialModels,
  querySiteOfficialQuota,
  querySiteTools: () => callCommand<SiteToolCatalog>("models.querySiteTools"),
  querySiteToolUsage: () =>
    callCommand<SiteToolUsage>("models.querySiteToolUsage"),
  mergeSiteOfficialQuota,
  setSiteOfficialModelEnabled
};

import { randomUUID } from "node:crypto";
import type { VoiceSettings, VoiceTtsSettings } from "@deepwrite/contracts";
import type { SiteToolAccess } from "../deepwrite-site-tools";

export async function withSiteKeyStatus<
  T extends VoiceSettings | VoiceTtsSettings
>(settings: T, access: SiteToolAccess | undefined): Promise<T> {
  if (settings.activeProfileId === "official-site" && access) {
    const profile = settings.profiles.find(
      (entry) => entry.id === "official-site"
    )!;
    profile.hasApiKey = await access.hasKey().catch(() => false);
  }
  return settings;
}

export async function resolveSiteVoice(
  access: SiteToolAccess | undefined,
  service: "asr" | "tts",
  settings: VoiceSettings | VoiceTtsSettings
) {
  const version = settings.sitePriceVersion;
  if (!access) throw new Error("官方小站语音服务暂不可用。");
  if (settings.activeProfileId !== "official-site" || !version)
    throw new Error("请在语音设置中确认官方小站价格。");
  const credentials = await access.resolve(service, version).catch(() => {
    throw new Error("请检查官方小站密钥。");
  });
  return { ...credentials, version };
}

export function siteVoiceHeaders(
  request:
    | { version: string; groupId: string }
    | { version: string; requestId: string }
) {
  return {
    "X-Price-Version": request.version,
    "Idempotency-Key":
      "requestId" in request ? request.requestId : randomUUID(),
    ...("groupId" in request ? { "X-Tool-Group": request.groupId } : {})
  };
}

export async function siteVoiceError(response: Response): Promise<string> {
  if (response.status === 409) {
    const body = await response.json().catch(() => null);
    return body?.error?.code === "price_changed"
      ? "官方小站价格已更新，请在语音设置中重新确认。"
      : "这次请求已提交，请查看官方小站用量明细。";
  }
  await response.body?.cancel().catch(() => undefined);
  switch (response.status) {
    case 401:
      return "官方小站 Key 无效，请重新设置。";
    case 402:
      return "官方小站余额不足。";
    case 403:
      return "当前官方小站 Key 无权使用此服务。";
    case 429:
      return "官方小站请求过于频繁，请稍后重试。";
    default:
      return "官方小站语音服务暂不可用，请稍后重试。";
  }
}

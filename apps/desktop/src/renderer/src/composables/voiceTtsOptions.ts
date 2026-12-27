import type {
  VoiceTtsLocalStatus,
  VoiceTtsProfileId
} from "@deepwrite/contracts";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import type { PopupSelectOption } from "../types/popupSelect";

const t = registerFeatureMessages("components.voiceTtsSettings", {
  "zh-CN": voiceTtsSettingsZh,
  "en-US": voiceTtsSettingsEn
});

export type VoiceTtsCloudProvider =
  "mimo" | "aliyun" | "deepseek" | "openai-compatible";
export type VoiceTtsAccessMode = "token-plan" | "api";

export const VOICE_TTS_PROVIDER_OPTIONS: PopupSelectOption[] = [
  {
    value: "mimo",
    get label() {
      return t("providerMimo");
    }
  },
  {
    value: "aliyun",
    get label() {
      return t("providerAliyun");
    }
  },
  {
    value: "deepseek",
    get label() {
      return t("providerDeepSeek");
    }
  },
  {
    value: "openai-compatible",
    get label() {
      return t("providerOpenAICompatible");
    }
  }
];

export const VOICE_TTS_ACCESS_OPTIONS: PopupSelectOption[] = [
  {
    value: "token-plan",
    get label() {
      return t("accessTokenPlan");
    }
  },
  {
    value: "api",
    get label() {
      return t("accessApi");
    }
  }
];

export const VOICE_TTS_PROFILE_LABELS: Record<VoiceTtsProfileId, string> = {
  get "mimo-token-plan"() {
    return t("profileMimoTokenPlan");
  },
  get "mimo-api"() {
    return t("profileMimoApi");
  },
  get "aliyun-token-plan"() {
    return t("profileAliyunTokenPlan");
  },
  get "aliyun-api"() {
    return t("profileAliyunApi");
  },
  get "deepseek-api"() {
    return t("profileDeepSeekApi");
  },
  get "official-site"() {
    return t("profileOfficialSite");
  },
  get "openai-compatible"() {
    return t("profileOpenAICompatible");
  },
  get "local-kokoro"() {
    return t("profileLocalKokoro");
  }
};

const MIMO_VOICES = [
  "mimo_default",
  "冰糖",
  "茉莉",
  "苏打",
  "白桦",
  "Mia",
  "Chloe",
  "Milo",
  "Dean"
];
const ALIYUN_VOICES = [
  "Cherry",
  "Serena",
  "Ethan",
  "Chelsie",
  "Dylan",
  "Jada",
  "Sunny"
];
const OPENAI_VOICES = [
  "alloy",
  "ash",
  "coral",
  "echo",
  "fable",
  "nova",
  "onyx",
  "sage",
  "shimmer"
];

export interface TtsVoicePreset {
  value: string;
  label: string;
  description?: string;
}

function literalVoicePresets(values: readonly string[]): TtsVoicePreset[] {
  return values.map((value) => ({ value, label: value }));
}

export const MIMO_VOICE_PRESETS = literalVoicePresets(MIMO_VOICES);
export const ALIYUN_VOICE_PRESETS = literalVoicePresets(ALIYUN_VOICES);
export const DEEPSEEK_VOICE_PRESETS: TtsVoicePreset[] = [
  {
    value: "stella",
    get label() {
      return t("voiceDeepSeekStella");
    }
  },
  {
    value: "tide",
    get label() {
      return t("voiceDeepSeekTide");
    }
  }
];
export const OPENAI_VOICE_PRESETS = literalVoicePresets(OPENAI_VOICES);

export const LOCAL_KOKORO_VOICE_PRESETS: TtsVoicePreset[] = [
  {
    value: "3",
    get label() {
      return t("voiceZf001");
    }
  },
  {
    value: "4",
    get label() {
      return t("voiceZf002");
    }
  },
  {
    value: "10",
    get label() {
      return t("voiceZf008");
    }
  },
  {
    value: "58",
    get label() {
      return t("voiceZm001");
    }
  },
  {
    value: "65",
    get label() {
      return t("voiceZm008");
    }
  },
  {
    value: "0",
    get label() {
      return t("voiceAfHeart");
    }
  },
  {
    value: "2",
    get label() {
      return t("voiceBfEmma");
    }
  }
];

export const TTS_CUSTOM_VOICE_VALUE = "__custom__";
export const LOCAL_KOKORO_MAX_SID = 102;

export function ttsVoicePresets(
  provider: VoiceTtsCloudProvider
): TtsVoicePreset[] {
  switch (provider) {
    case "mimo":
      return MIMO_VOICE_PRESETS;
    case "aliyun":
      return ALIYUN_VOICE_PRESETS;
    case "deepseek":
      return DEEPSEEK_VOICE_PRESETS;
    case "openai-compatible":
      return OPENAI_VOICE_PRESETS;
  }
}

export function ttsCloudProviderForProfile(
  profileId: VoiceTtsProfileId
): VoiceTtsCloudProvider | null {
  if (profileId === "deepseek-api" || profileId === "official-site")
    return "deepseek";
  if (profileId === "openai-compatible") return "openai-compatible";
  if (profileId.startsWith("mimo")) return "mimo";
  if (profileId.startsWith("aliyun")) return "aliyun";
  return null;
}

export function ttsProfileIdForProvider(
  provider: VoiceTtsCloudProvider,
  accessMode: VoiceTtsAccessMode
): VoiceTtsProfileId {
  if (provider === "deepseek") return "deepseek-api";
  if (provider === "openai-compatible") return "openai-compatible";
  return `${provider}-${accessMode}` as VoiceTtsProfileId;
}

export const TTS_SPEED_PRESETS = [0.85, 1.0, 1.25, 1.5, 2.0] as const;

export function formatTtsSpeed(speed: number): string {
  const fixed = Number.isInteger(speed) ? speed.toFixed(1) : String(speed);
  return `${fixed}×`;
}

export const TTS_SPEED_OPTIONS: PopupSelectOption[] = TTS_SPEED_PRESETS.map(
  (speed) => ({
    value: speed,
    label: formatTtsSpeed(speed)
  })
);

export function isLoopbackHttp(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function isTtsProfileReady(
  profile: { id: VoiceTtsProfileId; hasApiKey: boolean; baseUrl: string },
  localStatus: VoiceTtsLocalStatus | null | undefined
): boolean {
  if (profile.id === "local-kokoro") return localStatus?.state === "installed";
  if (profile.id === "openai-compatible")
    return profile.hasApiKey || isLoopbackHttp(profile.baseUrl);
  return profile.hasApiKey;
}

export function isTtsVoicePreset(
  provider: VoiceTtsCloudProvider,
  voice: string
): boolean {
  return ttsVoicePresets(provider).some((preset) => preset.value === voice);
}

export function isLocalKokoroPreset(voice: string): boolean {
  return LOCAL_KOKORO_VOICE_PRESETS.some((preset) => preset.value === voice);
}

export function isValidLocalSid(value: string): boolean {
  if (!/^\d+$/u.test(value)) return false;
  const sid = Number(value);
  return Number.isInteger(sid) && sid >= 0 && sid <= LOCAL_KOKORO_MAX_SID;
}

import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { HttpsBaseUrlSchema } from "./https-base-url";

export const VOICE_TTS_MAX_TEXT_LENGTH = 200_000;

export const VoiceTtsProfileIdSchema = z.enum([
  "mimo-token-plan",
  "mimo-api",
  "aliyun-token-plan",
  "aliyun-api",
  "deepseek-api",
  "openai-compatible",
  "local-kokoro",
  "official-site"
]);
export type VoiceTtsProfileId = z.infer<typeof VoiceTtsProfileIdSchema>;

const PROFILE_COUNT = VoiceTtsProfileIdSchema.options.length;

function isHttpsBaseUrl(value: string): boolean {
  return HttpsBaseUrlSchema.safeParse(value).success;
}

function isLoopbackHttpBaseUrl(value: string): boolean {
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

function isValidProfileBaseUrl(id: VoiceTtsProfileId, value: string): boolean {
  if (id === "local-kokoro" || id === "official-site") return value === "";
  if (id === "openai-compatible")
    return isHttpsBaseUrl(value) || isLoopbackHttpBaseUrl(value);
  return isHttpsBaseUrl(value);
}

const ProfileFields = {
  id: VoiceTtsProfileIdSchema,
  baseUrl: z.string().trim().max(2048),
  model: z.string().trim().min(1).max(160),
  voice: z.string().trim().min(1).max(160)
};

const VoiceTtsProfileSchema = z
  .object({
    ...ProfileFields,
    hasApiKey: z.boolean()
  })
  .strict();
const VoiceTtsProfileInputSchema = z
  .object({
    ...ProfileFields,
    apiKey: z.string().trim().max(4096).optional(),
    clearApiKey: z.boolean().optional()
  })
  .strict();

type VoiceTtsProfileShape = {
  id: VoiceTtsProfileId;
  baseUrl: string;
  model: string;
  voice: string;
  apiKey?: string | undefined;
  clearApiKey?: boolean | undefined;
};

function refineProfiles(
  profiles: readonly VoiceTtsProfileShape[],
  ctx: z.RefinementCtx
): void {
  if (new Set(profiles.map((profile) => profile.id)).size !== profiles.length) {
    ctx.addIssue({
      code: "custom",
      message: "朗读配置必须包含全部独立接入方式。",
      path: ["profiles"]
    });
  }
  profiles.forEach((profile, index) => {
    if (
      profile.id === "official-site" &&
      (profile.apiKey ||
        profile.clearApiKey ||
        profile.model !== "deepseek-tts" ||
        !["stella", "tide"].includes(profile.voice))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "官方小站朗读仅可选择预设音色。",
        path: [index]
      });
    }
    if (!isValidProfileBaseUrl(profile.id, profile.baseUrl)) {
      ctx.addIssue({
        code: "custom",
        message:
          profile.id === "local-kokoro"
            ? "本地朗读无需填写接口地址。"
            : profile.id === "openai-compatible"
              ? "请填写 HTTPS 地址，或本机 http://127.0.0.1 / http://localhost 地址。"
              : "请填写不含密钥或查询参数的 HTTPS 接口地址。",
        path: ["profiles", index, "baseUrl"]
      });
    }
  });
}

const SettingsFields = {
  activeProfileId: VoiceTtsProfileIdSchema,
  sitePriceVersion: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]{1,128}$/u)
    .optional(),
  editorButtonEnabled: z.boolean(),
  readSelectionOnly: z.boolean(),
  speed: z.number().finite().min(0.5).max(2.0),
  localMirrorBaseUrl: z.string().trim().max(512),
  localCustomDir: z.string().trim().max(1024)
};

function refineLocalMirrorBaseUrl(value: string, ctx: z.RefinementCtx): void {
  if (value !== "" && !isHttpsBaseUrl(value)) {
    ctx.addIssue({
      code: "custom",
      message: "请填写不含密钥或查询参数的 HTTPS 镜像地址。",
      path: ["localMirrorBaseUrl"]
    });
  }
}

export const VoiceTtsSettingsSchema = z
  .object({
    ...SettingsFields,
    profiles: z
      .array(VoiceTtsProfileSchema)
      .length(PROFILE_COUNT)
      .superRefine((profiles, ctx) => refineProfiles(profiles, ctx))
  })
  .strict()
  .superRefine((settings, ctx) =>
    refineLocalMirrorBaseUrl(settings.localMirrorBaseUrl, ctx)
  );
export type VoiceTtsSettings = z.infer<typeof VoiceTtsSettingsSchema>;

export const VoiceTtsSettingsInputSchema = z
  .object({
    ...SettingsFields,
    profiles: z
      .array(VoiceTtsProfileInputSchema)
      .length(PROFILE_COUNT)
      .superRefine((profiles, ctx) => refineProfiles(profiles, ctx))
  })
  .strict()
  .superRefine((settings, ctx) =>
    refineLocalMirrorBaseUrl(settings.localMirrorBaseUrl, ctx)
  );
export type VoiceTtsSettingsInput = z.infer<typeof VoiceTtsSettingsInputSchema>;

const VOICE_TTS_PROFILE_DEFAULTS = [
  {
    id: "mimo-token-plan",
    baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
    model: "mimo-v2.5-tts",
    voice: "mimo_default"
  },
  {
    id: "mimo-api",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "mimo-v2.5-tts",
    voice: "mimo_default"
  },
  {
    id: "aliyun-token-plan",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com",
    model: "qwen3-tts-flash",
    voice: "Cherry"
  },
  {
    id: "aliyun-api",
    baseUrl: "https://dashscope.aliyuncs.com",
    model: "qwen3-tts-flash",
    voice: "Cherry"
  },
  {
    id: "deepseek-api",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-tts",
    voice: "stella"
  },
  {
    id: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini-tts",
    voice: "alloy"
  },
  {
    id: "local-kokoro",
    baseUrl: "",
    model: "kokoro-int8-multi-lang-v1_1",
    voice: "3"
  },
  { id: "official-site", baseUrl: "", model: "deepseek-tts", voice: "stella" }
] as const satisfies readonly {
  id: VoiceTtsProfileId;
  baseUrl: string;
  model: string;
  voice: string;
}[];

export function createDefaultVoiceTtsSettings(): VoiceTtsSettings {
  return {
    activeProfileId: "mimo-token-plan",
    editorButtonEnabled: false,
    readSelectionOnly: true,
    speed: 1.0,
    localMirrorBaseUrl: "",
    localCustomDir: "",
    profiles: VOICE_TTS_PROFILE_DEFAULTS.map((profile) => ({
      ...profile,
      hasApiKey: false
    }))
  };
}

const TtsRequestIdSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/u);

export const VoiceTtsSpeakStreamInputSchema = z
  .object({
    requestId: TtsRequestIdSchema,
    text: z.string().trim().min(1).max(VOICE_TTS_MAX_TEXT_LENGTH),
    startSegmentIndex: z.number().int().nonnegative().optional(),
    profileId: VoiceTtsProfileIdSchema.optional(),
    voice: z.string().trim().min(1).max(160).optional(),
    speed: z.number().finite().min(0.5).max(2.0).optional()
  })
  .strict();
export type VoiceTtsSpeakStreamInput = z.infer<
  typeof VoiceTtsSpeakStreamInputSchema
>;

export const VoiceTtsSpeakStreamResultSchema = z
  .object({
    requestId: TtsRequestIdSchema,
    totalSegments: z.number().int().nonnegative()
  })
  .strict();
export type VoiceTtsSpeakStreamResult = z.infer<
  typeof VoiceTtsSpeakStreamResultSchema
>;

export const VoiceTtsCancelInputSchema = z
  .object({ requestId: TtsRequestIdSchema })
  .strict();

export const VoiceTtsSetPausedInputSchema = z
  .object({
    requestId: TtsRequestIdSchema,
    paused: z.boolean()
  })
  .strict();
export type VoiceTtsSetPausedInput = z.infer<
  typeof VoiceTtsSetPausedInputSchema
>;

export const VoiceTtsLocalProgressSchema = z
  .object({
    phase: z.enum([
      "downloading-runtime",
      "extracting-runtime",
      "downloading-model",
      "extracting-model",
      "verifying"
    ]),
    percent: z.number().min(0).max(100),
    downloadedBytes: z.number().nonnegative(),
    totalBytes: z.number().nonnegative()
  })
  .strict();

export const VoiceTtsLocalStatusSchema = z
  .object({
    state: z.enum(["not-installed", "installing", "installed", "error"]),
    platformSupported: z.boolean(),
    runtimeInstalled: z.boolean(),
    modelInstalled: z.boolean(),
    installDir: z.string(),
    runtimeVersion: z.string(),
    modelId: z.string(),
    progress: VoiceTtsLocalProgressSchema.optional(),
    errorMessage: z.string().optional()
  })
  .strict();
export type VoiceTtsLocalStatus = z.infer<typeof VoiceTtsLocalStatusSchema>;

export const VoiceTtsInstallLocalInputSchema = z
  .object({
    mirrorBaseUrl: z.string().trim().max(512).optional()
  })
  .strict();
export type VoiceTtsInstallLocalInput = z.infer<
  typeof VoiceTtsInstallLocalInputSchema
>;

export type VoiceTtsStreamEvent =
  | {
      kind: "tts-start";
      requestId: string;
      totalSegments: number;
      sampleRate: number;
    }
  | {
      kind: "tts-chunk";
      /** UTF-16 offset in the trimmed request text. */
      paragraphStart: number;
      requestId: string;
      segmentIndex: number;
      totalSegments: number;
      pcm16Base64: string;
      sampleRate: number;
    }
  | {
      kind: "tts-segment-done";
      requestId: string;
      segmentIndex: number;
      totalSegments: number;
    }
  | { kind: "tts-done"; requestId: string; totalSegments: number }
  | { kind: "tts-error"; requestId: string; message: string; cancelled?: true }
  | { kind: "local-status"; status: VoiceTtsLocalStatus };

export const VoiceTtsCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.getSettings"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.saveSettings"),
    payload: VoiceTtsSettingsInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.speakStream"),
    payload: VoiceTtsSpeakStreamInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.cancel"),
    payload: VoiceTtsCancelInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.setPaused"),
    payload: VoiceTtsSetPausedInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.getLocalStatus"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.installLocal"),
    payload: VoiceTtsInstallLocalInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.cancelLocalInstall"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.uninstallLocal"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.tts.chooseLocalDirectory"),
    payload: z.object({}).strict()
  })
] as const;

export interface VoiceTtsApi {
  getSettings(): Promise<VoiceTtsSettings>;
  saveSettings(input: VoiceTtsSettingsInput): Promise<VoiceTtsSettings>;
  speakStream(
    input: VoiceTtsSpeakStreamInput
  ): Promise<VoiceTtsSpeakStreamResult>;
  cancel(input: { requestId: string }): Promise<void>;
  setPaused?(input: VoiceTtsSetPausedInput): Promise<void>;
  getLocalStatus(): Promise<VoiceTtsLocalStatus>;
  installLocal(input?: VoiceTtsInstallLocalInput): Promise<VoiceTtsLocalStatus>;
  cancelLocalInstall(): Promise<VoiceTtsLocalStatus>;
  uninstallLocal(): Promise<VoiceTtsLocalStatus>;
  chooseLocalDirectory(): Promise<VoiceTtsLocalStatus | null>;
  subscribe(listener: (event: VoiceTtsStreamEvent) => void): () => void;
}

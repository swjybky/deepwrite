import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { HttpsBaseUrlSchema } from "./https-base-url";
import type { VoiceTtsApi } from "./voice-tts";

export const VOICE_MAX_DURATION_MS = 600_000;
export const DEEPSEEK_ASR_MAX_DURATION_MS = 120_000;
// Ten minutes of 16 kHz mono PCM16 WAV is about 25.6 million base64 characters.
export const VOICE_MAX_BASE64_LENGTH = 26_000_000;
const VoiceProfileIdSchema = z.enum([
  "mimo-token-plan",
  "mimo-api",
  "aliyun-token-plan",
  "aliyun-api",
  "deepseek-api",
  "official-site"
]);
export type VoiceProfileId = z.infer<typeof VoiceProfileIdSchema>;
const VoiceLanguageSchema = z.enum(["auto", "zh", "en"]);
export type VoiceLanguage = z.infer<typeof VoiceLanguageSchema>;

const ProfileFields = {
  id: VoiceProfileIdSchema,
  baseUrl: HttpsBaseUrlSchema.or(z.literal("")),
  model: z.string().trim().min(1).max(160)
};
function validEndpoint(profile: {
  id: VoiceProfileId;
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  clearApiKey?: boolean | undefined;
}) {
  return profile.id === "official-site"
    ? profile.baseUrl === "" &&
        profile.model === "deepseek-asr" &&
        !profile.apiKey &&
        !profile.clearApiKey
    : profile.baseUrl !== "";
}
const VoiceProfileSchema = z
  .object({
    ...ProfileFields,
    hasApiKey: z.boolean()
  })
  .strict()
  .refine(validEndpoint);
const VoiceProfileInputSchema = z
  .object({
    ...ProfileFields,
    apiKey: z.string().trim().max(4096).optional(),
    clearApiKey: z.boolean().optional()
  })
  .strict()
  .refine(validEndpoint);
const SettingsFields = {
  activeProfileId: VoiceProfileIdSchema,
  sitePriceVersion: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]{1,128}$/u)
    .optional(),
  language: VoiceLanguageSchema,
  microphoneId: z.string().max(512)
};
const PROFILE_COUNT = VoiceProfileIdSchema.options.length;
const uniqueProfiles = (profiles: { id: VoiceProfileId }[]) =>
  new Set(profiles.map((profile) => profile.id)).size === PROFILE_COUNT;
export const VoiceSettingsSchema = z
  .object({
    ...SettingsFields,
    profiles: z
      .array(VoiceProfileSchema)
      .length(PROFILE_COUNT)
      .refine(uniqueProfiles, "语音配置必须包含全部独立接入方式。")
  })
  .strict();
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>;
export const VoiceSettingsInputSchema = z
  .object({
    ...SettingsFields,
    profiles: z
      .array(VoiceProfileInputSchema)
      .length(PROFILE_COUNT)
      .refine(uniqueProfiles, "语音配置必须包含全部独立接入方式。")
  })
  .strict();
export type VoiceSettingsInput = z.infer<typeof VoiceSettingsInputSchema>;

const VOICE_PROFILE_DEFAULTS = [
  {
    id: "mimo-token-plan",
    baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
    model: "mimo-v2.5-asr"
  },
  {
    id: "mimo-api",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "mimo-v2.5-asr"
  },
  {
    id: "aliyun-token-plan",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com",
    model: "qwen-audio-3.0-asr-flash"
  },
  {
    id: "aliyun-api",
    baseUrl: "https://dashscope.aliyuncs.com",
    model: "qwen-audio-3.0-asr-flash"
  },
  {
    id: "deepseek-api",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-asr"
  },
  { id: "official-site", baseUrl: "", model: "deepseek-asr" }
] as const;
export function createDefaultVoiceSettings(): VoiceSettings {
  return {
    activeProfileId: "mimo-token-plan",
    language: "auto",
    microphoneId: "",
    profiles: VOICE_PROFILE_DEFAULTS.map((profile) => ({
      ...profile,
      hasApiKey: false
    }))
  };
}

const VoiceRequestIdSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/u);
export const VoiceTranscribeInputSchema = z
  .object({
    requestId: VoiceRequestIdSchema,
    profileId: VoiceProfileIdSchema,
    audioBase64: z
      .string()
      .min(60)
      .max(VOICE_MAX_BASE64_LENGTH)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/u),
    durationMs: z.number().finite().positive().max(VOICE_MAX_DURATION_MS)
  })
  .strict()
  .refine(
    (request) =>
      request.profileId !== "official-site" ||
      z.guid().safeParse(request.requestId).success
  );
export type VoiceTranscribeInput = z.infer<typeof VoiceTranscribeInputSchema>;
const VoiceCancelInputSchema = z
  .object({ requestId: VoiceRequestIdSchema })
  .strict();
export const VoiceUsageRecordSchema = z
  .object({
    requestId: VoiceRequestIdSchema,
    profileId: VoiceProfileIdSchema,
    model: z.string().min(1).max(160),
    createdAt: z.string().datetime(),
    durationMs: z.number().finite().nonnegative(),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    totalTokens: z.number().int().nonnegative().optional()
  })
  .strict();
export type VoiceUsageRecord = z.infer<typeof VoiceUsageRecordSchema>;
export const VoiceUsageSchema = z.array(VoiceUsageRecordSchema);
export const VoiceTranscribeResultSchema = z
  .object({
    text: z.string().max(100_000),
    requestId: VoiceRequestIdSchema,
    profileId: VoiceProfileIdSchema,
    usage: VoiceUsageRecordSchema
  })
  .strict();
export type VoiceTranscribeResult = z.infer<typeof VoiceTranscribeResultSchema>;

export const VoiceCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.getSettings"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.saveSettings"),
    payload: VoiceSettingsInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.getUsage"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.transcribe"),
    payload: VoiceTranscribeInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.cancel"),
    payload: VoiceCancelInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("voice.requestMicrophoneAccess"),
    payload: z.object({}).strict()
  })
] as const;

export interface VoiceApi {
  getSettings(): Promise<VoiceSettings>;
  saveSettings(input: VoiceSettingsInput): Promise<VoiceSettings>;
  getUsage(): Promise<VoiceUsageRecord[]>;
  transcribe(input: VoiceTranscribeInput): Promise<VoiceTranscribeResult>;
  cancel(input: { requestId: string }): Promise<void>;
  requestMicrophoneAccess(): Promise<boolean>;
  tts: VoiceTtsApi;
}

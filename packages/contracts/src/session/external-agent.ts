import { z } from "zod";
import { AntigravityRuntimeSchema } from "../antigravity";
import { OfficialAgentRuntimeSchema } from "../official-agent";

import {
  LocalAgentRuntimeSchema,
  LocalAgentProviderSchema
} from "../local-agent";

export const ExternalControlAgentSelectionSchema = z.discriminatedUnion(
  "provider",
  [
    z
      .object({
        provider: z.literal("antigravity"),
        model: z.string().trim().min(1).max(200),
        thoughtLevel: z.string().trim().min(1).max(80).optional()
      })
      .strict(),
    z
      .object({
        provider: z.literal("official-agent"),
        model: z.string().trim().min(1).max(200),
        thoughtLevel: z.string().trim().min(1).max(80).optional()
      })
      .strict()
  ]
);
export const ExternalAgentSelectionSchema = z.discriminatedUnion("provider", [
  ...ExternalControlAgentSelectionSchema.options,
  ExternalControlAgentSelectionSchema.options[0].extend({
    provider: LocalAgentProviderSchema
  })
]);
export type ExternalAgentSelection = z.infer<
  typeof ExternalAgentSelectionSchema
>;

export const ExternalAgentRuntimeSchema = z.discriminatedUnion("provider", [
  AntigravityRuntimeSchema.extend({
    provider: z.literal("antigravity")
  }),
  OfficialAgentRuntimeSchema,
  LocalAgentRuntimeSchema
]);
export type ExternalAgentRuntime = z.infer<typeof ExternalAgentRuntimeSchema>;

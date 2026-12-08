import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";

const id = z.string().min(1).max(512);

export const ExternalRelayOverviewSchema = z
  .object({
    enabled: z.boolean(),
    paired: z.boolean(),
    status: z.enum([
      "disabled",
      "unpaired",
      "disconnected",
      "connecting",
      "online",
      "backoff",
      "conflict",
      "unauthorized",
      "incompatible",
      "draining"
    ]),
    serviceUrl: z.string(),
    deviceId: z.string(),
    mcpUrl: z.string(),
    keyExpiresAt: z.string().optional(),
    heartbeatAt: z.string().optional(),
    retryAt: z.string().optional(),
    activity: z.array(
      z
        .object({
          traceId: id,
          tool: id,
          time: z.string(),
          phase: z.enum([
            "pending",
            "accepted",
            "committed",
            "returned",
            "unknown",
            "denied"
          ])
        })
        .strict()
    ),
    runs: z.array(z.object({ runId: id, grantId: id }).strict()).optional()
  })
  .strict();

const intent = z.discriminatedUnion("action", [
  z.object({ action: z.literal("overview") }).strict(),
  z.object({ action: z.literal("enable"), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("disconnect") }).strict(),
  z.object({ action: z.literal("reconnect") }).strict(),
  z.object({ action: z.literal("forget") }).strict(),
  z.object({ action: z.literal("stopRun"), runId: id }).strict()
]);

export type ExternalRelayOverview = z.infer<typeof ExternalRelayOverviewSchema>;
export type ExternalRelaySettingsIntent = z.infer<typeof intent>;
export const ExternalRelaySettingsCommandSchema = EnvelopeBaseSchema.extend({
  type: z.literal("externalRelay.settings"),
  payload: intent
});
export const ExternalRelayChangedEventSchema = EnvelopeBaseSchema.extend({
  type: z.literal("externalRelay.changed"),
  payload: ExternalRelayOverviewSchema
});

export const OfficialMcpOverviewSchema = z
  .object({
    signedIn: z.boolean(),
    hasSiteKey: z.boolean(),
    available: z.boolean(),
    price: z.string().max(32),
    periodDays: z.number().int().min(0).max(366),
    subscription: z
      .object({
        status: z.enum(["active", "expired", "revoked"]),
        expiresAt: z.string(),
        activated: z.boolean(),
        thisDevice: z.boolean()
      })
      .strict()
      .nullable(),
    bound: z.boolean(),
    mcpUrl: z.string()
  })
  .strict();

const officialIntent = z.discriminatedUnion("action", [
  z.object({ action: z.literal("overview") }).strict(),
  z
    .object({
      action: z.literal("purchase"),
      idempotencyKey: z.string().uuid()
    })
    .strict(),
  z
    .object({ action: z.literal("redeem"), code: z.string().min(1).max(128) })
    .strict(),
  z.object({ action: z.literal("activate") }).strict(),
  z.object({ action: z.literal("unbind") }).strict()
]);

export type OfficialMcpOverview = z.infer<typeof OfficialMcpOverviewSchema>;
export type OfficialMcpIntent = z.infer<typeof officialIntent>;
export const OfficialMcpCommandSchema = EnvelopeBaseSchema.extend({
  type: z.literal("officialMcp.settings"),
  payload: officialIntent
});
export const OfficialMcpTokenCommandSchema = EnvelopeBaseSchema.extend({
  type: z.literal("officialMcp.clientToken"),
  payload: z.object({}).strict()
});

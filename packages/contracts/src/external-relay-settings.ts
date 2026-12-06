import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";

const id = z.string().min(1).max(512);
const client = z.object({ grantId: id, subjectId: id }).strict();
const approval = client.extend({
  nonce: id,
  kind: z.enum(["grant", "operation"]),
  tool: id.optional(),
  force: z.boolean().optional(),
  permanentDelete: z.boolean().optional(),
  sharedStructure: z.boolean().optional(),
  target: z.string().max(4096).optional(),
  expiresAt: z.string(),
  grantExpiresAt: z.string().optional()
});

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
    deviceName: z.string().optional(),
    keySuffix: z.string().max(6).optional(),
    keyExpiresAt: z.string().optional(),
    heartbeatAt: z.string().optional(),
    retryAt: z.string().optional(),
    approvals: z.array(approval),
    clients: z.array(client),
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
  z
    .object({
      action: z.literal("pair"),
      serviceUrl: z.string().min(1).max(2048),
      deviceId: id,
      credential: z.string().min(1).max(4096)
    })
    .strict(),
  z.object({ action: z.literal("disconnect") }).strict(),
  z.object({ action: z.literal("reconnect") }).strict(),
  z.object({ action: z.literal("forget") }).strict(),
  z
    .object({ action: z.literal("decide"), nonce: id, allow: z.boolean() })
    .strict(),
  z.object({ action: z.literal("revoke"), grantId: id }).strict(),
  z.object({ action: z.literal("stopRun"), runId: id }).strict(),
  z
    .object({ action: z.literal("transferRun"), runId: id, grantId: id })
    .strict()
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

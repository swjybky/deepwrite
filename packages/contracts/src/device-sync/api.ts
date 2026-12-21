import { syncDisplayTextSchema } from "./display-text";
import { syncInitializationPreviewSchema } from "./initialization";
import { syncIdSchema } from "./schemas";
import { z } from "zod";
import {
  syncIssueSchema,
  syncConfigSchema,
  syncItemSchema,
  syncSpaceSchema
} from "./schemas";
import type { SyncApi } from "./types";

const syncResolutionSchema = z
  .object({ token: z.string().min(1), item: syncItemSchema.nullable() })
  .strict();
const syncAdoptionSchema = z
  .object({
    side: z.enum(["local", "remote"]),
    keys: z.array(z.string().min(1).max(1024)).min(1)
  })
  .strict();
export const officialSyncOverviewSchema = z
  .object({
    available: z.boolean(),
    signedIn: z.boolean(),
    accountName: z.string().nullable(),
    relayUrl: z.string(),
    spaceId: z.string(),
    devices: z.array(
      z
        .object({
          deviceId: z.string(),
          deviceName: z.string(),
          platform: z.enum(["desktop", "ios", "android", "web"]),
          thisDevice: z.boolean(),
          online: z.boolean(),
          agentRunning: z.boolean().optional(),
          createdAt: z.string(),
          updatedAt: z.string()
        })
        .strict()
    ),
    limits: z
      .object({
        maxDevices: z.number().int().positive(),
        stagingTtlHours: z.number().int().positive(),
        userQuotaBytes: z.number().int().positive(),
        maxObjectBytes: z.number().int().positive(),
        autoSyncIntervalMinutes: z.number().int().positive()
      })
      .strict()
  })
  .strict();

export const syncRequestSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("preview-initialization"),
      deviceId: syncIdSchema,
      ignoreOtherDevices: z.boolean().optional()
    })
    .strict(),
  z
    .object({ operation: z.literal("initialize"), token: syncIdSchema })
    .strict(),
  z.object({ operation: z.literal("status") }).strict(),
  z.object({ operation: z.literal("check") }).strict(),
  z
    .object({
      operation: z.literal("connect"),
      config: syncConfigSchema,
      password: z.string().max(4096)
    })
    .strict(),
  z
    .object({
      operation: z.literal("join"),
      spaceId: z.string().nullable(),
      name: z.string().optional()
    })
    .strict(),
  z
    .object({ operation: z.literal("configure"), config: syncConfigSchema })
    .strict(),
  z.object({ operation: z.literal("code") }).strict(),
  z.object({ operation: z.literal("official-overview") }).strict(),
  z
    .object({
      operation: z.literal("official-enable"),
      deviceName: z.string().trim().min(1).max(80),
      autoSyncOnline: z.boolean().optional()
    })
    .strict(),
  z
    .object({
      operation: z.literal("official-revoke-device"),
      deviceId: syncIdSchema
    })
    .strict(),
  z
    .object({
      operation: z.literal("sync"),
      resolutions: z.array(syncResolutionSchema).optional(),
      confirmFirst: z.boolean().optional(),
      direction: z.enum(["both", "upload", "download"]).optional(),
      adoption: syncAdoptionSchema.optional(),
      forceFullSnapshot: z.boolean().optional()
    })
    .strict(),
  z.object({ operation: z.literal("cancel") }).strict(),
  z.object({ operation: z.literal("restore"), historyId: z.string() }).strict()
]);
const syncStatusSchema = z
  .object({
    config: syncConfigSchema.nullable(),
    credentialSaved: z.boolean(),
    deviceId: z.string(),
    lastSuccessAt: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
    firstSyncConfirmed: z.boolean(),
    progress: z
      .object({
        phase: z.enum([
          "idle",
          "saving",
          "checking",
          "transferring",
          "applying",
          "complete",
          "partial",
          "cancelled",
          "failed"
        ]),
        completed: z.number(),
        total: z.number(),
        title: z.string(),
        titleText: syncDisplayTextSchema.optional(),
        filesCompleted: z.number().optional(),
        filesTotal: z.number().optional()
      })
      .strict(),
    items: z.array(
      z
        .object({
          key: z.string(),
          title: z.string(),
          kind: syncItemSchema.shape.kind,
          included: z.boolean(),
          dirty: z.boolean(),
          remoteDirty: z.boolean()
        })
        .strict()
    ),
    issues: z.array(syncIssueSchema),
    devices: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          updatedAt: z.string(),
          receivedCurrent: z.boolean()
        })
        .strict()
    ),
    history: z.array(
      z
        .object({
          id: z.string(),
          key: z.string(),
          title: z.string(),
          at: z.string(),
          description: z.string(),
          descriptionText: syncDisplayTextSchema.optional(),
          canRestore: z.boolean()
        })
        .strict()
    ),
    channelMode: z
      .enum(["webdav", "official-relay", "official-staging"])
      .optional(),
    stagingExpiresAt: z.string().nullable().optional(),
    onlineDeviceIds: z.array(z.string()).optional(),
    expiredPeers: z
      .array(
        z
          .object({
            deviceId: z.string(),
            deviceName: z.string(),
            expiredAt: z.string()
          })
          .strict()
      )
      .optional(),
    quota: z
      .object({
        usedBytes: z.number(),
        limitBytes: z.number(),
        remainingBytes: z.number(),
        stagingTtlHours: z.number(),
        maxObjectBytes: z.number(),
        maxDevices: z.number()
      })
      .strict()
      .nullable()
      .optional(),
    autoSync: z
      .object({
        enabled: z.boolean(),
        intervalMinutes: z.literal(30),
        state: z.enum([
          "idle",
          "scheduled",
          "waiting_agent_idle",
          "running",
          "paused_conflict",
          "waiting_peer_online",
          "disabled"
        ]),
        waitingAgentSide: z.enum(["local", "remote"]).nullable().optional(),
        nextRunAt: z.string().nullable(),
        lastAutoSyncAt: z.string().nullable(),
        lastSkipReason: z
          .enum([
            "peer-offline",
            "busy",
            "conflict-pending",
            "no-changes",
            "first-sync-unconfirmed",
            "failed"
          ])
          .nullable()
          .optional()
      })
      .strict()
      .nullable()
      .optional(),
    lastTransferSummary: z
      .object({
        mode: z.enum(["delta", "full_snapshot", "relay-delta"]),
        changedFiles: z.number(),
        skippedFiles: z.number(),
        transferredBytes: z.number()
      })
      .strict()
      .nullable()
      .optional(),
    officialSignedIn: z.boolean().optional()
  })
  .strict();
export const syncResponseSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("initialization-preview"),
      preview: syncInitializationPreviewSchema
    })
    .strict(),
  z.object({ kind: z.literal("status"), status: syncStatusSchema }).strict(),
  z
    .object({ kind: z.literal("spaces"), spaces: z.array(syncSpaceSchema) })
    .strict(),
  z.object({ kind: z.literal("code"), code: z.string() }).strict(),
  z
    .object({
      kind: z.literal("official-overview"),
      overview: officialSyncOverviewSchema
    })
    .strict(),
  z.object({ kind: z.literal("cancelled") }).strict()
]);
export type SyncRequest = z.infer<typeof syncRequestSchema>;
export type SyncResponse = z.infer<typeof syncResponseSchema>;
export async function dispatchSyncRequest(
  api: SyncApi,
  raw: SyncRequest
): Promise<SyncResponse> {
  const request = syncRequestSchema.parse(raw);
  switch (request.operation) {
    case "preview-initialization":
      return {
        kind: "initialization-preview",
        preview: await api.previewInitialization(
          request.deviceId,
          request.ignoreOtherDevices ? { ignoreOtherDevices: true } : undefined
        )
      };
    case "initialize":
      return {
        kind: "status",
        status: await api.initializeFromRemote(request.token)
      };
    case "status":
      return { kind: "status", status: await api.status() };
    case "check":
      return { kind: "status", status: await api.check() };
    case "connect":
      return {
        kind: "spaces",
        spaces: await api.connect(request.config, request.password)
      };
    case "join":
      return {
        kind: "status",
        status: await api.join(request.spaceId, request.name)
      };
    case "configure":
      return { kind: "status", status: await api.configure(request.config) };
    case "code":
      return { kind: "code", code: await api.joinCode() };
    case "official-overview":
      return {
        kind: "official-overview",
        overview: await api.officialOverview()
      };
    case "official-enable":
      return {
        kind: "status",
        status: await api.officialEnable({
          deviceName: request.deviceName,
          autoSyncOnline: request.autoSyncOnline
        })
      };
    case "official-revoke-device":
      return {
        kind: "official-overview",
        overview: await api.officialRevokeDevice(request.deviceId)
      };
    case "sync":
      return {
        kind: "status",
        status: await api.sync(
          request.resolutions,
          request.confirmFirst,
          request.direction,
          request.adoption,
          request.forceFullSnapshot
        )
      };
    case "restore":
      return { kind: "status", status: await api.restore(request.historyId) };
    case "cancel":
      api.cancel();
      return { kind: "cancelled" };
  }
}
export { syncErrorMessage } from "../preload";

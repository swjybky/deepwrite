import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type {
  MarketplaceSession,
  OfficialSyncAccountPort,
  OfficialSyncOverview,
  OfficialSyncRegistration
} from "@deepwrite/contracts";
import {
  readPrivateJson,
  writePrivateJson
} from "../external-control/control-state-file";
import type { MarketplaceRequestOptions } from "../../main/marketplace-request";
import { MarketplaceClientError } from "../../main/marketplace-response";
import { officialSyncErrorText } from "./official-pack-stream";

type MarketplaceLike = {
  session(preferCached?: boolean): Promise<MarketplaceSession>;
  request(
    method: string,
    path: string,
    options: MarketplaceRequestOptions
  ): Promise<unknown>;
};

const InstallFile = z.object({ installId: z.string().min(8).max(128) });
const LimitsSchema = z.object({
  max_devices: z.number().int().positive(),
  staging_ttl_hours: z.number().int().positive(),
  user_quota_bytes: z.number().int().positive(),
  max_object_bytes: z.number().int().positive(),
  auto_sync_interval_minutes: z.number().int().positive()
});
const OverviewSchema = z.object({
  available: z.boolean(),
  relay_url: z.string(),
  space_id: z.string(),
  devices: z.array(
    z.object({
      device_id: z.string(),
      device_name: z.string(),
      platform: z.enum(["desktop", "ios", "android", "web"]),
      this_device: z.boolean(),
      created_at: z.string(),
      updated_at: z.string()
    })
  ),
  limits: LimitsSchema
});
const RegisterSchema = z.object({
  relay_url: z.string(),
  space_id: z.string(),
  device_id: z.string(),
  sync_token: z.string(),
  expires_at: z.string(),
  limits: LimitsSchema
});
const RefreshSchema = z.object({
  relay_url: z.string(),
  space_id: z.string(),
  device_id: z.string(),
  sync_token: z.string(),
  expires_at: z.string()
});

function defaultLimits(): OfficialSyncOverview["limits"] {
  return {
    maxDevices: 5,
    stagingTtlHours: 72,
    userQuotaBytes: 200 * 1024 * 1024,
    maxObjectBytes: 20 * 1024 * 1024,
    autoSyncIntervalMinutes: 30
  };
}

function mapError(error: unknown): Error {
  if (error instanceof MarketplaceClientError) {
    if (error.code === "marketplace.unauthorized") {
      return new Error("官方同步登录已失效，请重新登录官方小站。");
    }
    if (error.code === "SYNC_DEVICE_LIMIT") {
      return new Error(officialSyncErrorText("SYNC_DEVICE_LIMIT"));
    }
    if (error.code === "SYNC_CONFLICT_STATE") {
      return new Error(officialSyncErrorText("SYNC_CONFLICT_STATE"));
    }
  }
  return new Error("官方同步服务暂时不可用，请稍后重试。");
}

export function createOfficialSyncAccountClient(options: {
  root: string;
  marketplace(): MarketplaceLike | undefined;
  onlineDeviceIds(): string[];
  peerAgentRunning(deviceId: string): boolean | undefined;
}): OfficialSyncAccountPort {
  const installPath = join(options.root, "device-sync-install.json");
  let installPromise: Promise<string> | undefined;
  const installId = () =>
    (installPromise ??= (async () => {
      const saved = await readPrivateJson(installPath, InstallFile);
      if (saved) return saved.installId;
      const created = randomUUID();
      await writePrivateJson(installPath, { installId: created });
      return created;
    })());

  return {
    async overview(): Promise<OfficialSyncOverview> {
      const client = options.marketplace();
      if (!client) {
        return {
          available: false,
          signedIn: false,
          accountName: null,
          relayUrl: "",
          spaceId: "",
          devices: [],
          limits: defaultLimits()
        };
      }
      const sess = await client.session(true);
      if (!sess.authenticated || !sess.user) {
        return {
          available: true,
          signedIn: false,
          accountName: null,
          relayUrl: "",
          spaceId: "",
          devices: [],
          limits: defaultLimits()
        };
      }
      try {
        const id = await installId();
        const raw = OverviewSchema.parse(
          await client.request(
            "GET",
            `/market/v1/sync/overview?install_id=${encodeURIComponent(id)}`,
            { authenticated: true }
          )
        );
        const onlineSet = new Set(options.onlineDeviceIds());
        return {
          available: raw.available,
          signedIn: true,
          accountName:
            sess.user.displayName ||
            sess.user.username ||
            sess.user.email ||
            null,
          relayUrl: raw.relay_url,
          spaceId: raw.space_id,
          devices: raw.devices.map((d) => ({
            deviceId: d.device_id,
            deviceName: d.device_name,
            platform: d.platform,
            thisDevice: d.this_device,
            online: d.this_device || onlineSet.has(d.device_id),
            agentRunning: options.peerAgentRunning(d.device_id),
            createdAt: d.created_at,
            updatedAt: d.updated_at
          })),
          limits: {
            maxDevices: raw.limits.max_devices,
            stagingTtlHours: raw.limits.staging_ttl_hours,
            userQuotaBytes: raw.limits.user_quota_bytes,
            maxObjectBytes: raw.limits.max_object_bytes,
            autoSyncIntervalMinutes: raw.limits.auto_sync_interval_minutes
          }
        };
      } catch (error) {
        if (
          error instanceof MarketplaceClientError &&
          error.code === "marketplace.unauthorized"
        ) {
          return {
            available: true,
            signedIn: false,
            accountName: null,
            relayUrl: "",
            spaceId: "",
            devices: [],
            limits: defaultLimits()
          };
        }
        throw mapError(error);
      }
    },

    async register(input): Promise<OfficialSyncRegistration> {
      const client = options.marketplace();
      if (!client) throw new Error("官方同步服务暂时不可用，请稍后重试。");
      const sess = await client.session(true);
      if (!sess.authenticated) {
        throw new Error("请先登录官方小站账号后再开启官方同步。");
      }
      try {
        const id = await installId();
        const raw = RegisterSchema.parse(
          await client.request("POST", "/market/v1/sync/register", {
            authenticated: true,
            body: {
              install_id: id,
              device_id: input.deviceId,
              device_name: input.deviceName,
              platform: input.platform
            }
          })
        );
        return {
          relayUrl: raw.relay_url,
          spaceId: raw.space_id,
          deviceId: raw.device_id,
          syncToken: raw.sync_token,
          expiresAt: raw.expires_at,
          limits: {
            maxDevices: raw.limits.max_devices,
            stagingTtlHours: raw.limits.staging_ttl_hours,
            userQuotaBytes: raw.limits.user_quota_bytes,
            maxObjectBytes: raw.limits.max_object_bytes,
            autoSyncIntervalMinutes: raw.limits.auto_sync_interval_minutes
          }
        };
      } catch (error) {
        throw mapError(error);
      }
    },

    async refreshToken() {
      const client = options.marketplace();
      if (!client) throw new Error("官方同步服务暂时不可用，请稍后重试。");
      try {
        const id = await installId();
        const raw = RefreshSchema.parse(
          await client.request("POST", "/market/v1/sync/token/refresh", {
            authenticated: true,
            body: { install_id: id }
          })
        );
        return {
          relayUrl: raw.relay_url,
          spaceId: raw.space_id,
          deviceId: raw.device_id,
          syncToken: raw.sync_token,
          expiresAt: raw.expires_at
        };
      } catch (error) {
        throw mapError(error);
      }
    },

    async revokeDevice(deviceId: string): Promise<void> {
      const client = options.marketplace();
      if (!client) throw new Error("官方同步服务暂时不可用，请稍后重试。");
      try {
        await client.request(
          "POST",
          `/market/v1/sync/devices/${encodeURIComponent(deviceId)}/revoke`,
          { authenticated: true, body: {} }
        );
      } catch (error) {
        throw mapError(error);
      }
    }
  };
}

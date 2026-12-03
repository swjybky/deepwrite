import { z } from "zod";
import {
  syncHashSchema,
  syncIdSchema,
  type SyncItem,
  type SyncMetadata
} from "./schemas";

export const syncInitializationPreviewSchema = z
  .object({
    token: syncIdSchema,
    deviceId: syncIdSchema,
    deviceName: z.string().min(1).max(80),
    remoteUpdatedAt: z.string().datetime(),
    remoteHash: syncHashSchema,
    itemCount: z.number().int().nonnegative(),
    fileCount: z.number().int().nonnegative(),
    localItemCount: z.number().int().nonnegative(),
    expiresAt: z.string().datetime(),
    ignoredDevices: z.array(z.string().min(1).max(80)).optional(),
    skippedUnsupportedCount: z.number().int().nonnegative().optional()
  })
  .strict();
export type SyncInitializationPreview = z.infer<
  typeof syncInitializationPreviewSchema
>;

export interface SyncInitializationWorkspacePort {
  inspect(): Promise<{ fingerprint: string; itemCount: number }>;
  /** Replace all creative data and sync baselines in one recoverable local transaction. */
  replace(
    items: SyncItem[],
    metadata: SyncMetadata,
    expectedFingerprint: string,
    signal: AbortSignal
  ): Promise<void>;
}

export { SYNC_INITIALIZATION_ERRORS } from "../preload";

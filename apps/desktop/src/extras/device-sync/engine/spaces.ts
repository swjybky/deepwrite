import type {
  SyncConfig,
  SyncMetadata,
  SyncServiceOptions
} from "@deepwrite/contracts";

/** A space this device has no record of: nothing is known to be in common yet. */
const FRESH = {
  baselines: {},
  ancestors: {},
  published: null,
  firstSyncConfirmed: false,
  lastSuccessAt: null,
  pendingIssues: [],
  devices: [],
  lastCheckedAt: null
} satisfies Partial<SyncMetadata>;

/**
 * Moves to another connection. The space being left is put aside with its record, and a space used before
 * continues from its own, so switching back and forth never turns synced works into conflicts.
 */
export async function moveToSpace(
  options: SyncServiceOptions,
  metadata: SyncMetadata,
  config: SyncConfig,
  /** The identity the new space assigned to this device, when it assigns one. */
  deviceId?: string
): Promise<SyncMetadata> {
  const { local } = options;
  const id = local.spaceId(config);
  if (
    metadata.config?.spaceId &&
    config.spaceId &&
    local.spaceId(metadata.config) === id
  ) {
    const next = {
      ...metadata,
      config,
      ...(deviceId ? { deviceId } : {})
    };
    await options.metadata.write(next);
    return next;
  }
  await local.downloads.clear();
  if (metadata.config?.spaceId)
    await local.park(metadata, options.runtime.now());
  const parked = config.spaceId ? await local.parkedSpace(id) : null;
  const next: SyncMetadata = parked
    ? {
        ...parked,
        config: { ...config, excludedKeys: parked.config?.excludedKeys ?? [] },
        history: metadata.history,
        ...(deviceId && deviceId !== parked.deviceId
          ? { deviceId, published: null }
          : {})
      }
    : { ...metadata, ...FRESH, config, ...(deviceId ? { deviceId } : {}) };
  await options.metadata.write(next);
  // Only now is the copy put aside earlier no longer needed.
  if (parked) await local.unpark(id);
  return next;
}

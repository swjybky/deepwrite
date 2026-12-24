import {
  clockIncludes,
  hasRemoteSyncChange,
  isSyncKeyExcluded,
  redactSyncIssue,
  sameSyncContent,
  stableSyncJson,
  syncKey,
  syncProblems,
  SYNC_VERSIONS_PER_ITEM,
  type SyncConfig,
  type SyncIssue,
  type SyncMetadata,
  type SyncParkedSpace,
  type SyncProgress,
  type SyncServiceOptions,
  type SyncStatus,
  type SyncVersion
} from "@deepwrite/contracts";
import { indexSyncCandidates } from "./candidates";
import type { SyncCandidate } from "./plan-item";

export async function readSyncStatus(
  options: SyncServiceOptions,
  metadata: SyncMetadata,
  progress: SyncProgress,
  readOptions?: { scanWorkspace?: boolean }
): Promise<SyncStatus> {
  const scanWorkspace = readOptions?.scanWorkspace !== false;
  const local = scanWorkspace
    ? await options.workspace.list()
    : { items: [], issues: [] };
  const known = await options.local.state();
  const localByKey = new Map(local.items.map((item) => [syncKey(item), item]));
  const cloud = indexSyncCandidates(metadata.devices);
  const excludedKeys = metadata.config?.excludedKeys ?? [];
  const keys = new Set([
    ...localByKey.keys(),
    ...Object.keys(metadata.baselines),
    ...cloud.keys()
  ]);
  const items: SyncStatus["items"] = [];
  for (const key of keys) {
    const baseline = metadata.baselines[key];
    // Without a workspace scan, assume each synced item matches its last baseline until the background scan finishes.
    const item = scanWorkspace
      ? (localByKey.get(key) ?? null)
      : (baseline?.item ?? null);
    const entries = cloud.get(key) ?? [];
    const remote = entries.map((entry) => entry.revision);
    const identity = item ?? baseline?.item ?? remote[0];
    if (!identity) continue;
    const dirty = scanWorkspace
      ? !sameSyncContent(baseline?.item ?? null, item)
      : false;
    const remoteDirty = hasRemoteSyncChange(baseline, remote);
    if (!item && !dirty && !remoteDirty) continue;
    const source = remoteDirty
      ? newestChange(entries, baseline, metadata)
      : undefined;
    items.push({
      key,
      title: identity.title,
      kind: identity.kind,
      included: !isSyncKeyExcluded(key, excludedKeys),
      dirty,
      remoteDirty,
      remoteDevice: source?.name ?? null,
      remoteAt: source?.at ?? null
    });
  }
  const currentHash = metadata.published
    ? options.runtime.hash(stableSyncJson(metadata.published.items))
    : null;
  const issues: SyncIssue[] = [
    ...metadata.pendingIssues.filter((issue) => issue.key !== "__agents__"),
    ...local.issues
      .filter(
        (entry) => !metadata.pendingIssues.some((v) => v.key === entry.key)
      )
      .map((entry): SyncIssue => ({
        ...entry,
        token: "",
        reason: "unsupported",
        paths: [],
        local: null,
        versions: []
      }))
  ];
  return {
    config: metadata.config,
    credentialSaved: Boolean(
      await options.credentials.get(
        metadata.config?.provider === "official" ? "official" : "webdav"
      )
    ),
    deviceId: metadata.deviceId,
    firstSyncConfirmed: metadata.firstSyncConfirmed,
    lastSuccessAt: metadata.lastSuccessAt,
    lastCheckedAt: metadata.lastCheckedAt,
    progress,
    items,
    issues: issues.map(redactSyncIssue),
    problems: syncProblems({
      issues,
      devices: metadata.devices,
      deviceId: metadata.deviceId,
      excludedKeys: [
        ...excludedKeys,
        ...issues
          .map((issue) => issue.key)
          .filter((key) => isSyncKeyExcluded(key, excludedKeys))
      ],
      unreadableDevices: known.unreadableDevices,
      ignoredDevices: known.ignoredDevices,
      recoverable: (key) =>
        Boolean(metadata.baselines[key]?.item) ||
        (cloud.get(key) ?? []).some((entry) => entry.revision.files !== null)
    }),
    otherSpaces: usableSpaces(known.parked, metadata.config).map(
      ({ id, config, lastSuccessAt }) => ({
        id,
        provider: config.provider,
        directory: config.provider === "official" ? null : config.directory,
        lastSuccessAt
      })
    ),
    devices: metadata.devices.map(({ commit }) => ({
      id: commit.deviceId,
      name: commit.deviceName,
      updatedAt: commit.createdAt,
      receivedCurrent:
        currentHash !== null &&
        commit.receipts[metadata.deviceId] === currentHash
    })),
    history: await readSyncVersions(options, metadata),
    ...(options.getLiveOverlay?.() ?? {})
  };
}

/** The latest device that changed the item since this device last took it in. */
function newestChange(
  entries: Omit<SyncCandidate, "item">[],
  baseline: SyncMetadata["baselines"][string] | undefined,
  metadata: SyncMetadata
): { name: string; at: string } | undefined {
  return entries
    .filter(
      ({ deviceId, revision }) =>
        deviceId !== metadata.deviceId &&
        !(baseline && clockIncludes(baseline.revision.clock, revision.clock))
    )
    .map(({ deviceId, deviceName }) => ({
      name: deviceName,
      at:
        metadata.devices.find(({ commit }) => commit.deviceId === deviceId)
          ?.commit.createdAt ?? ""
    }))
    .sort((a, b) => b.at.localeCompare(a.at))[0];
}

/** Spaces whose password or sign-in is still stored: there is one slot for WebDAV and one for official sync. */
export function usableSpaces(
  parked: readonly SyncParkedSpace[],
  current: SyncConfig | null
): SyncParkedSpace[] {
  const account = (config: SyncConfig) =>
    stableSyncJson(
      config.provider === "official"
        ? ["official", config.endpoint, config.spaceId]
        : ["webdav", config.endpoint, config.username]
    );
  const slot = (config: SyncConfig) => config.provider === "official";
  return parked.filter((entry) => {
    const owner =
      current && slot(current) === slot(entry.config)
        ? current
        : parked.find((other) => slot(other.config) === slot(entry.config))
            ?.config;
    return owner !== undefined && account(owner) === account(entry.config);
  });
}

/** Versions kept by this version of the app, then the ones earlier versions left in the sync state. */
export async function readSyncVersions(
  options: SyncServiceOptions,
  metadata: SyncMetadata
): Promise<SyncVersion[]> {
  const versions = await options.local.versions();
  const counts = new Map<string, number>();
  for (const { key } of versions) counts.set(key, (counts.get(key) ?? 0) + 1);
  const older = metadata.history.flatMap((entry): SyncVersion[] =>
    entry.item && (counts.get(entry.key) ?? 0) < SYNC_VERSIONS_PER_ITEM
      ? [
          {
            id: entry.id,
            key: entry.key,
            title: entry.title,
            at: entry.at,
            reason:
              entry.descriptionText?.code === "beforeRestore"
                ? "before-restore"
                : "before-sync"
          }
        ]
      : []
  );
  return [...versions, ...older].sort((a, b) => b.at.localeCompare(a.at));
}

/** A scope change only flips `included`, so the last scan of every work stays valid. */
export function withSyncScope(
  status: SyncStatus,
  config: SyncConfig
): SyncStatus {
  return {
    ...status,
    config,
    items: status.items.map((item) => ({
      ...item,
      included: !isSyncKeyExcluded(item.key, config.excludedKeys)
    }))
  };
}

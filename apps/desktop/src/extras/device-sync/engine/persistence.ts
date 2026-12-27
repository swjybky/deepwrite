import {
  AGENT_INDEX,
  AgentIndexWriteError,
  withoutAgentChanges
} from "./agent-index";
import {
  syncIssueMessage,
  syncProgressTitle
} from "../../../localization/sync-display-text";
import {
  clockIncludes,
  isAgentSyncKey,
  isDeviceLocalSyncKey,
  compactSyncMetadata,
  stableSyncJson,
  type LoadedSyncDevice,
  type SyncMetadata,
  type SyncCommit,
  type SyncIssue,
  type SyncRevision,
  type SyncServiceOptions
} from "@deepwrite/contracts";
import type { SyncRemotePort } from "@deepwrite/contracts";

export async function publishSync(
  options: SyncServiceOptions,
  devices: LoadedSyncDevice[],
  issues: SyncIssue[],
  remote: SyncRemotePort,
  metadata: SyncMetadata,
  spaceId: string,
  items: NonNullable<SyncMetadata["published"]>["items"],
  accepted: SyncMetadata["baselines"],
  /** What this device holds of each item, even where its own changes still wait. */
  received: Record<string, SyncRevision>,
  remoteSequence: number
): Promise<void> {
  const receipts = { ...metadata.published?.receipts };
  delete receipts[AGENT_INDEX];
  for (const { commit: source } of devices) {
    if (source.deviceId === metadata.deviceId) continue;
    if (
      Object.entries(source.items).every(([key, revision]) => {
        if (isDeviceLocalSyncKey(key)) return true;
        const incorporated = received[key];
        return (
          incorporated && clockIncludes(incorporated.clock, revision.clock)
        );
      })
    )
      receipts[source.deviceId] = options.runtime.hash(
        stableSyncJson(source.items)
      );
  }
  let commit = {
    schemaVersion: 1 as const,
    spaceId,
    deviceId: metadata.deviceId,
    deviceName: metadata.config?.deviceName ?? "设备",
    sequence: Math.max(metadata.published?.sequence ?? 0, remoteSequence) + 1,
    createdAt: options.runtime.now(),
    items,
    receipts
  };
  const previous = devices.find(
    (entry) => entry.commit.deviceId === metadata.deviceId
  )?.commit;
  const forcePublish = remote.shouldForcePublish?.() === true;
  if (
    !forcePublish &&
    previous &&
    stableSyncJson({ items, receipts, name: commit.deviceName }) ===
      stableSyncJson({
        items: previous.items,
        receipts: previous.receipts,
        name: previous.deviceName
      })
  ) {
    commit = previous;
    remote.adoptPublished?.(previous);
  } else {
    try {
      await remote.publish(commit, previous);
    } catch (error) {
      if (!(error instanceof AgentIndexWriteError)) throw error;
      commit = withoutAgentChanges(commit, previous);
      await remote.publish(commit, previous);
      for (const key of Object.keys(accepted))
        if (isAgentSyncKey(key)) delete accepted[key];
      issues.push({
        key: "__agents_write__",
        ...syncProgressTitle("agentScope"),
        token: "",
        reason: "failed",
        ...syncIssueMessage("agentIndexWriteFailed"),
        paths: [],
        local: null,
        versions: []
      });
    }
  }
  // Compacting here also shrinks sync state written by earlier versions, which kept every version.
  await options.metadata.write(
    compactSyncMetadata({
      ...withSyncBaselines(metadata, accepted),
      published: commit,
      pendingIssues: issues,
      // Items that still need a choice are counted on their own; the run itself finished.
      lastSuccessAt: options.runtime.now()
    })
  );
}
/**
 * Publishes the items a run has finished so far and remembers them here as well, so that a run cut off later
 * neither hides them from other devices nor meets its own uploads as someone else's changes.
 */
export async function publishFinished(
  options: SyncServiceOptions,
  remote: SyncRemotePort,
  metadata: SyncMetadata,
  spaceId: string,
  /** What this device published before the run. */
  published: NonNullable<SyncMetadata["published"]>["items"],
  accepted: SyncMetadata["baselines"]
): Promise<SyncMetadata> {
  const { deviceId } = metadata;
  const previous = metadata.devices.find(
    (entry) => entry.commit.deviceId === deviceId
  )?.commit;
  // Teams have an index of their own, and a deleted library may still be referenced until the run ends.
  const finished = Object.fromEntries(
    Object.entries(accepted).filter(
      ([key, { revision }]) => !isAgentSyncKey(key) && revision.files
    )
  );
  // What other devices still wait to hear about is only known once the run ends.
  const receipts = { ...metadata.published?.receipts };
  delete receipts[AGENT_INDEX];
  const commit: SyncCommit = {
    schemaVersion: 1,
    spaceId,
    deviceId,
    deviceName: metadata.config?.deviceName ?? "设备",
    sequence:
      Math.max(metadata.published?.sequence ?? 0, previous?.sequence ?? 0) + 1,
    createdAt: options.runtime.now(),
    items: {
      ...published,
      ...Object.fromEntries(
        Object.entries(finished).map(([key, { revision }]) => [key, revision])
      )
    },
    receipts
  };
  const hash = await remote.publish(commit, previous);
  const next = {
    ...withSyncBaselines(metadata, finished),
    published: commit,
    devices: [
      ...metadata.devices.filter((entry) => entry.commit.deviceId !== deviceId),
      { hash, commit }
    ]
  };
  await options.metadata.write(compactSyncMetadata(next));
  return next;
}
export function withSyncBaselines(
  metadata: SyncMetadata,
  accepted: SyncMetadata["baselines"]
): SyncMetadata {
  const ancestors = { ...metadata.ancestors };
  for (const [key, next] of Object.entries(accepted)) {
    const previous = metadata.baselines[key];
    if (!previous || next.revision === previous.revision) continue;
    const records = ancestors[key] ?? [];
    if (
      !records.some(
        (entry) =>
          stableSyncJson(entry.revision) === stableSyncJson(previous.revision)
      )
    )
      ancestors[key] = [...records, previous];
  }
  return {
    ...metadata,
    ancestors,
    baselines: { ...metadata.baselines, ...accepted }
  };
}

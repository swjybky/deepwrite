import {
  AGENT_INDEX,
  AgentIndexWriteError,
  withoutAgentChanges
} from "./agent-index";
import {
  syncDisplayText,
  syncIssueMessage,
  syncProgressTitle
} from "../../../localization/sync-display-text";
import type { SyncDisplayText } from "@deepwrite/contracts";
import {
  clockIncludes,
  isAgentSyncKey,
  isDeviceLocalSyncKey,
  compactSyncMetadata,
  stableSyncJson,
  type LoadedSyncDevice,
  type SyncMetadata,
  type SyncItem,
  type SyncIssue,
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
  remoteSequence: number
): Promise<void> {
  const receipts = { ...metadata.published?.receipts };
  const unresolved = devices.find(
    ({ commit }) => commit.deviceId === metadata.deviceId
  )?.commit.receipts[AGENT_INDEX];
  if (unresolved) receipts[AGENT_INDEX] = unresolved;
  else delete receipts[AGENT_INDEX];
  for (const { commit: source } of devices) {
    if (source.deviceId === metadata.deviceId) continue;
    if (
      Object.entries(source.items).every(([key, revision]) => {
        if (isDeviceLocalSyncKey(key)) return true;
        const incorporated = accepted[key]?.revision;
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
      history: metadata.history.map((entry) =>
        entry.descriptionText?.code === "preparedUpload" &&
        (!isAgentSyncKey(entry.key) || accepted[entry.key])
          ? {
              ...entry,
              description: syncDisplayText("uploaded").fallback,
              descriptionText: syncDisplayText("uploaded").text
            }
          : entry
      ),
      pendingIssues: issues,
      lastSuccessAt: issues.length
        ? metadata.lastSuccessAt
        : options.runtime.now()
    })
  );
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

export async function preserveSync(
  options: SyncServiceOptions,
  metadata: SyncMetadata,
  key: string,
  item: SyncItem | null,
  title: string,
  descriptionText: SyncDisplayText
): Promise<SyncMetadata> {
  const next = {
    ...metadata,
    history: [
      {
        id: options.runtime.id(),
        key,
        title,
        at: options.runtime.now(),
        description: syncDisplayText(
          descriptionText.code,
          descriptionText.params
        ).fallback,
        descriptionText,
        item
      },
      ...metadata.history
    ]
  };
  await options.metadata.write(next);
  return next;
}

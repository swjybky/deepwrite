import { syncDisplayText } from "../../../localization/sync-display-text";
import {
  mergeSyncClocks,
  type SyncItem,
  type SyncMetadata,
  type SyncRemotePort,
  type SyncRevision,
  type SyncServiceOptions
} from "@deepwrite/contracts";
import { preserveSync } from "./persistence";

/** Uploads this device's copy afresh, superseding every cloud version of the item. */
export async function repairSyncItem(input: {
  options: SyncServiceOptions;
  remote: SyncRemotePort;
  metadata: SyncMetadata;
  key: string;
  item: SyncItem;
  cloud: SyncRevision[];
  spaceId: string;
}) {
  const { options, remote, metadata, key, item, cloud, spaceId } = input;
  const clocks = mergeSyncClocks([
    metadata.baselines[key]?.revision.clock ?? {},
    ...cloud.map((revision) => revision.clock)
  ]);
  const clock = {
    ...clocks,
    [metadata.deviceId]: (clocks[metadata.deviceId] ?? 0) + 1
  };
  // No earlier file references: they may point at the damaged files.
  const revision = await remote.revision(spaceId, item, item, clock, []);
  return {
    revision,
    metadata: await preserveSync(
      options,
      metadata,
      key,
      item,
      item.title,
      syncDisplayText("preparedUpload").text
    )
  };
}

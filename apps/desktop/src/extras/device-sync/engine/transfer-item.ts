import { syncDisplayText } from "../../../localization/sync-display-text";
import {
  sameSyncContent,
  stableSyncJson,
  type SyncItem,
  type SyncMetadata,
  type SyncServiceOptions
} from "@deepwrite/contracts";
import type { planSyncItem } from "./plan-item";
import type { SyncRemotePort } from "@deepwrite/contracts";
import { preserveSync, withSyncBaselines } from "./persistence";

export async function transferSyncItem(input: {
  options: SyncServiceOptions;
  remote: SyncRemotePort;
  metadata: SyncMetadata;
  key: string;
  initial: SyncItem | null;
  next: SyncItem | null;
  plan: ReturnType<typeof planSyncItem>;
  spaceId: string;
  identity: Pick<SyncItem, "kind" | "id" | "title">;
  signal: AbortSignal;
  applying(): void;
}) {
  const {
    options,
    remote,
    key,
    initial,
    next,
    plan,
    spaceId,
    identity,
    signal
  } = input;
  let metadata = input.metadata;
  const previous = plan.candidates.map((entry) => entry.revision);
  const unchanged = plan.candidates.find(
    (entry) =>
      sameSyncContent(entry.item, plan.item) &&
      stableSyncJson(entry.revision.clock) === stableSyncJson(plan.clocks)
  );
  const clock = unchanged
    ? plan.clocks
    : {
        ...plan.clocks,
        [metadata.deviceId]: (plan.clocks[metadata.deviceId] ?? 0) + 1
      };
  const revision =
    unchanged?.revision ??
    (await remote.revision(spaceId, plan.item, identity, clock, previous));
  if (signal.aborted) throw new Error("同步已取消。");
  const received = !sameSyncContent(initial, next);
  if (received) {
    metadata = await preserveSync(
      options,
      metadata,
      key,
      initial,
      initial?.title ?? identity.title,
      syncDisplayText("beforeSync").text
    );
    input.applying();
    await options.workspace.apply(key, initial, next);
  }
  if (!sameSyncContent(metadata.baselines[key]?.item ?? null, next)) {
    // The downloaded revision already exists remotely. Save its local alias
    // with the history so a later failure to publish cannot turn it into an edit.
    if (received && unchanged && next?.title !== plan.item?.title)
      metadata = withSyncBaselines(metadata, {
        [key]: { revision, item: next }
      });
    const device = plan.candidates.find(
      (entry) => !sameSyncContent(initial, entry.item)
    )?.deviceName;
    metadata = await preserveSync(
      options,
      metadata,
      key,
      next,
      next?.title ?? identity.title,
      received
        ? device
          ? syncDisplayText("receivedChanges", { device }).text
          : syncDisplayText("receivedRemote").text
        : syncDisplayText("preparedUpload").text
    );
  }
  return { metadata, revision };
}

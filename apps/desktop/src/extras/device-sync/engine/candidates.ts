import { syncIssueMessage } from "../../../localization/sync-display-text";
import {
  clockIncludes,
  isDeviceLocalSyncKey,
  syncErrorMessage,
  SyncTransportError,
  type LoadedSyncDevice,
  type SyncIssue
} from "@deepwrite/contracts";
import type { SyncCandidate } from "./plan-item";
import type { SyncRemotePort } from "@deepwrite/contracts";
import {
  SyncContentIntegrityError,
  SyncItemFormatError
} from "./content-store";

export function indexSyncCandidates(
  devices: LoadedSyncDevice[],
  excludedKeys: string[] = []
) {
  const result = new Map<string, Omit<SyncCandidate, "item">[]>();
  for (const { commit } of devices)
    for (const [key, revision] of Object.entries(commit.items)) {
      if (excludedKeys.includes(key) || isDeviceLocalSyncKey(key)) continue;
      const entries = result.get(key) ?? [];
      entries.push({
        revision,
        deviceId: commit.deviceId,
        deviceName: commit.deviceName
      });
      result.set(key, entries);
    }
  return result;
}

export async function readSyncCandidates(
  remote: SyncRemotePort,
  entries: Omit<SyncCandidate, "item">[],
  spaceId: string,
  key: string,
  signal: AbortSignal
): Promise<{
  candidates: SyncCandidate[];
  issues: SyncIssue[];
  /** Set when the cloud did not answer, which concerns every other item too. */
  outage?: SyncTransportError;
}> {
  let outage: SyncTransportError | undefined;
  const candidates: SyncCandidate[] = [];
  const issues: SyncIssue[] = [];
  for (const entry of entries) {
    const { revision } = entry;
    // Superseded revisions cannot affect the merge; avoid fetching their packs.
    if (
      entries.some(
        (other) =>
          clockIncludes(other.revision.clock, revision.clock) &&
          !clockIncludes(revision.clock, other.revision.clock)
      )
    )
      continue;
    try {
      const item = await remote.item(spaceId, revision);
      candidates.push({
        ...entry,
        revision,
        item
      });
    } catch (error) {
      if (signal.aborted) throw new Error("同步已取消。");
      if (error instanceof SyncTransportError && error.unavailable)
        outage = error;
      const remoteFault =
        error instanceof SyncItemFormatError
          ? "format"
          : error instanceof SyncContentIntegrityError
            ? "damaged"
            : undefined;
      issues.push({
        key,
        title: revision.title,
        token: "",
        reason: "failed",
        ...(remoteFault
          ? {
              remoteFault,
              ...syncIssueMessage(
                remoteFault === "format" ? "remoteUnsupported" : "remoteInvalid"
              )
            }
          : syncIssueMessage("remoteReadFailed", {
              reason: syncErrorMessage(error)
            })),
        paths: [],
        local: null,
        versions: []
      });
    }
  }
  return { candidates, issues, ...(outage ? { outage } : {}) };
}

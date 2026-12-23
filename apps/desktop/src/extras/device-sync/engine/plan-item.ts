import { syncIssueMessage } from "../../../localization/sync-display-text";
import {
  clockIncludes,
  mergeSyncClocks,
  mergeSyncItems,
  sameSyncContent,
  type SyncItem,
  type SyncIssue,
  type SyncMetadata,
  type SyncRevision
} from "@deepwrite/contracts";

export interface SyncCandidate {
  deviceId: string;
  revision: SyncRevision;
  item: SyncItem | null;
  deviceName: string;
}
type Baseline = SyncMetadata["baselines"][string];

function commonSyncAncestor(
  baseline: Baseline,
  ancestors: Baseline[],
  candidates: SyncCandidate[]
): SyncItem | null {
  const common = [...ancestors, baseline].filter(
    (entry) =>
      clockIncludes(baseline.revision.clock, entry.revision.clock) &&
      candidates.every((candidate) =>
        clockIncludes(candidate.revision.clock, entry.revision.clock)
      )
  );
  const latest = common.filter(
    (entry) =>
      !common.some(
        (other) =>
          clockIncludes(other.revision.clock, entry.revision.clock) &&
          !clockIncludes(entry.revision.clock, other.revision.clock)
      )
  );
  const first = latest[0];
  // Multiple incomparable common ancestors require explicit conflict handling.
  return first &&
    latest.every((entry) => sameSyncContent(entry.item, first.item))
    ? first.item
    : null;
}
export function latestSyncCandidates(
  entries: SyncCandidate[]
): SyncCandidate[] {
  return entries.filter(
    (entry, index) =>
      !entries.some(
        (other, j) =>
          j !== index &&
          clockIncludes(other.revision.clock, entry.revision.clock) &&
          (!clockIncludes(entry.revision.clock, other.revision.clock) ||
            (j < index && sameSyncContent(entry.item, other.item)))
      )
  );
}
/** What the user picked for one item. `whole` replaces the item instead of settling only its conflicts. */
export interface SyncChoice {
  use: "local" | { deviceId: string };
  whole?: boolean;
}

function chosenCandidate(
  choice: SyncChoice | undefined,
  all: SyncCandidate[],
  latest: SyncCandidate[]
): SyncCandidate | undefined {
  if (!choice || choice.use === "local") return undefined;
  const { deviceId } = choice.use;
  const own = all.find((entry) => entry.deviceId === deviceId);
  // Another device may hold the same version, or already a newer one that contains it.
  return (
    latest.find((entry) => entry.deviceId === deviceId) ??
    (own &&
      latest.find((entry) =>
        clockIncludes(entry.revision.clock, own.revision.clock)
      ))
  );
}

export function planSyncItem(input: {
  key: string;
  local: SyncItem | null;
  baseline: SyncMetadata["baselines"][string] | undefined;
  initialBase?: SyncItem | null;
  ancestors?: Baseline[];
  candidates: SyncCandidate[];
  choice?: SyncChoice | undefined;
}): {
  item: SyncItem | null;
  issue: SyncIssue | null;
  clocks: SyncRevision["clock"];
  candidates: SyncCandidate[];
} {
  const { key, local, baseline } = input;
  const candidates = latestSyncCandidates(input.candidates);
  const incoming = candidates.filter(
    (candidate) =>
      !baseline ||
      !clockIncludes(baseline.revision.clock, candidate.revision.clock)
  );
  const common = baseline
    ? commonSyncAncestor(baseline, input.ancestors ?? [], incoming)
    : (input.initialBase ?? null);
  const clocks = mergeSyncClocks([
    baseline?.revision.clock ?? {},
    ...candidates.map((v) => v.revision.clock)
  ]);
  const choice = input.choice;
  const selected = chosenCandidate(choice, input.candidates, candidates);
  const covered = (candidate: SyncCandidate) =>
    baseline !== undefined &&
    clockIncludes(baseline.revision.clock, candidate.revision.clock);
  if (choice && (choice.use === "local" || selected)) {
    let item = local;
    if (selected)
      item =
        choice.whole || covered(selected) || !selected.item
          ? selected.item
          : mergeSyncItems(common, local, selected.item, {
              preferred: selected.item
            }).item;
    // Everything else that changed still merges; only the conflicting places follow the choice.
    // A deletion has no places: it is either what was chosen or what was turned down.
    if (!choice.whole && item)
      for (const candidate of incoming)
        if (candidate !== selected && candidate.item)
          item = mergeSyncItems(common, item, candidate.item, {
            preferred: item
          }).item;
    return { item, issue: null, clocks, candidates };
  }
  let item = local;
  const conflicts: string[] = [];
  const involved = new Set(incoming);
  for (const candidate of candidates) {
    // A revision already incorporated in the local baseline cannot undo later local edits.
    if (baseline && covered(candidate)) {
      if (
        clockIncludes(candidate.revision.clock, baseline.revision.clock) &&
        !sameSyncContent(baseline.item, candidate.item)
      ) {
        conflicts.push("作品");
        involved.add(candidate);
      }
      continue;
    }
    const merged = mergeSyncItems(common, item, candidate.item);
    conflicts.push(...merged.conflicts);
    if (!merged.conflicts.length) item = merged.item;
  }
  if (!conflicts.length && !(local !== null && item === null))
    return { item, issue: null, clocks, candidates };
  return {
    item: local,
    clocks,
    candidates,
    issue: syncConflict({
      key,
      local,
      base: common,
      title: baseline?.revision.title,
      versions: candidates.filter((candidate) => involved.has(candidate)),
      paths: [...new Set(conflicts)]
    })
  };
}

/** `paths` lists where the sides disagree; an empty list means the cloud deleted the item. */
export function syncConflict(input: {
  key: string;
  local: SyncItem | null;
  base: SyncItem | null;
  title?: string | undefined;
  versions: SyncCandidate[];
  paths: string[];
}): SyncIssue {
  const { key, local, base, versions, paths } = input;
  const conflict = paths.length > 0;
  return {
    key,
    title:
      local?.title ??
      versions.find((entry) => entry.item)?.item?.title ??
      input.title ??
      key,
    token: "",
    reason: conflict ? "conflict" : "delete",
    ...syncIssueMessage(conflict ? "mergeConflict" : "deletionPending"),
    paths,
    local,
    base,
    versions: versions.map((entry) => ({
      deviceName: entry.deviceName,
      item: entry.item,
      clock: entry.revision.clock
    }))
  };
}

import { agentIndexIssues } from "./agent-index";
import { initialTeamItem } from "../agent-workspace";
import {
  localAgentItem,
  sharedAgentBaseline,
  sharedAgentItem
} from "./agent-names";
import {
  syncProgressTitle,
  syncIssueMessage
} from "../../../localization/sync-display-text";
import {
  checkedSyncItem,
  isAgentSyncKey,
  isDeviceLocalSyncKey,
  sameSyncContent,
  syncKey,
  syncDependencyOrder,
  SyncItemValidationError,
  type SyncAdoption,
  type SyncDirection,
  type SyncIssue,
  type SyncItem,
  type SyncProgress,
  type SyncResolution,
  type SyncServiceOptions,
  type SyncMetadata
} from "@deepwrite/contracts";
import { connectedSyncRemote, loadSyncMetadata } from "./connection";
import { indexSyncCandidates, readSyncCandidates } from "./candidates";
import { planSyncItem } from "./plan-item";
import { transferSyncItem } from "./transfer-item";
import { publishSync } from "./persistence";
import { directionConflict, syncItemDirection } from "./direction";
import { adoptSyncItem } from "./adoption";
import { syncDependencyIssue } from "./dependency-guard";
import { repairSyncItem } from "./repair-item";

export interface SyncRunState {
  progress: SyncProgress;
  issues: SyncIssue[];
}
export async function runSync(
  options: SyncServiceOptions,
  state: SyncRunState,
  resolutions: SyncResolution[],
  confirmFirst: boolean,
  direction: SyncDirection,
  signal: AbortSignal,
  adoption?: SyncAdoption,
  forceFullSnapshot?: boolean,
  remoteExtra?: {
    autoSync?: boolean | undefined;
    noPushBack?: boolean | undefined;
  }
): Promise<void> {
  let metadata = await loadSyncMetadata(options);
  const config = metadata.config;
  if (!config?.spaceId) throw new Error("请先连接并选择同步空间。");
  state.progress = {
    phase: "saving",
    completed: 0,
    total: 0,
    ...syncProgressTitle("checkingLocal")
  };
  await options.workspace.recover();
  const snapshot = await options.workspace.list();
  state.progress = {
    ...state.progress,
    phase: "checking",
    ...syncProgressTitle("checkingRemote")
  };
  const remote = await connectedSyncRemote(
    options,
    config,
    signal,
    forceFullSnapshot || remoteExtra
      ? {
          ...(forceFullSnapshot ? { forceFullSnapshot: true } : {}),
          ...remoteExtra
        }
      : undefined
  );
  const devices = await remote.devices(config.spaceId, metadata.devices);
  metadata = {
    ...metadata,
    devices: devices,
    lastCheckedAt: options.runtime.now()
  };
  await options.metadata.write(metadata);
  remote.setFileProgress((filesCompleted, filesTotal) => {
    state.progress = { ...state.progress, filesCompleted, filesTotal };
  });
  const unavailable = agentIndexIssues(devices);
  const agentsUnavailable = unavailable.length > 0;
  state.issues.push(...unavailable);
  const blockedKinds = new Set(
    snapshot.issues
      .filter((entry) => entry.key.endsWith(":*"))
      .map((entry) => entry.key.slice(0, -1))
  );
  const candidates = indexSyncCandidates(devices, config.excludedKeys);
  const selected = adoption ? new Set(adoption.keys) : null;
  if (selected)
    state.issues.push(
      ...metadata.pendingIssues.filter(
        (issue) =>
          issue.reason !== "first-sync" &&
          !selected.has(issue.key) &&
          !state.issues.some((entry) => entry.key === issue.key)
      )
    );
  const local = new Map(snapshot.items.map((item) => [syncKey(item), item]));
  for (const entry of snapshot.issues)
    state.issues.push({
      ...entry,
      token: "",
      reason: "unsupported",
      paths: [],
      local: null,
      versions: []
    });
  const keys = [
    ...new Set([
      ...local.keys(),
      ...candidates.keys(),
      ...Object.keys(metadata.baselines)
    ])
  ]
    .filter(
      (key) =>
        !config.excludedKeys.includes(key) &&
        !(agentsUnavailable && isAgentSyncKey(key)) &&
        !blockedKinds.has(key.slice(0, key.indexOf(":") + 1))
    )
    // Create dependencies first; delete referring works/groups before libraries.
    .sort(
      (a, b) =>
        (candidates.get(a)?.some((entry) => !entry.revision.files)
          ? 7 - syncDependencyOrder(a)
          : syncDependencyOrder(a)) -
        (candidates.get(b)?.some((entry) => !entry.revision.files)
          ? 7 - syncDependencyOrder(b)
          : syncDependencyOrder(b))
    );
  if (!metadata.firstSyncConfirmed && !confirmFirst) {
    state.issues.unshift({
      key: "__first__",
      ...syncProgressTitle("firstPreview"),
      token: "__first__",
      reason: "first-sync",
      ...syncIssueMessage("firstPreviewSummary", {
        local: snapshot.items.length,
        remote: candidates.size
      }),
      paths: keys.map(
        (key) =>
          local.get(key)?.title ??
          candidates.get(key)?.[0]?.revision.title ??
          key
      ),
      local: null,
      versions: []
    });
    state.progress = {
      phase: "partial",
      completed: 0,
      total: keys.length,
      ...syncProgressTitle("confirmFirst")
    };
    return;
  }
  metadata = { ...metadata, firstSyncConfirmed: true };
  await options.metadata.write(metadata);
  const own = devices.find(
    (device) => device.commit.deviceId === metadata.deviceId
  )?.commit;
  // Dropping a key is not a deletion: peers on older clients keep their own value.
  const published = Object.fromEntries(
    Object.entries(own?.items ?? metadata.published?.items ?? {}).filter(
      ([key]) => !isDeviceLocalSyncKey(key)
    )
  );
  const accepted: SyncMetadata["baselines"] = {};
  let completed = 0;
  let uploaded = 0;
  let agentUploads = 0;
  let downloaded = 0;
  let total = keys.filter((key) => {
    if (selected && !selected.has(key)) return false;
    const change = syncItemDirection(
      direction,
      local.get(key) ?? null,
      metadata.baselines[key],
      candidates.get(key) ?? []
    );
    return !change.skip && (change.upload || change.download);
  }).length;
  for (const key of keys) {
    if (signal.aborted) throw new Error("同步已取消。");
    if (state.issues.some((entry) => entry.key === key)) continue;
    const initial = local.get(key) ?? null;
    const change = syncItemDirection(
      direction,
      initial,
      metadata.baselines[key],
      candidates.get(key) ?? []
    );
    if (change.skip) continue;
    const baseline = metadata.baselines[key];
    const shared = sharedAgentItem(initial, baseline);
    const cloud = (candidates.get(key) ?? []).map((entry) => entry.revision);
    const replaceCloud = async (local: SyncItem, item: SyncItem) => {
      try {
        const result = await repairSyncItem({
          options,
          remote,
          metadata,
          key,
          item,
          cloud,
          spaceId: config.spaceId!
        });
        metadata = result.metadata;
        published[key] = result.revision;
        accepted[key] = { revision: result.revision, item: local };
        completed++;
        uploaded++;
        if (isAgentSyncKey(key)) agentUploads++;
      } catch {
        metadata = await loadSyncMetadata(options);
        if (signal.aborted) throw new Error("同步已取消。");
        state.issues.push({
          key,
          title: local.title,
          token: "",
          reason: "failed",
          ...syncIssueMessage("transferFailed"),
          paths: [],
          local,
          versions: []
        });
      }
    };
    if (!change.upload && !change.download && baseline) {
      // A device never re-reads its own upload, so only a forced run notices damage.
      if (
        forceFullSnapshot &&
        initial &&
        shared &&
        (await remote.intact?.(config.spaceId, cloud)) === false
      ) {
        total++;
        await replaceCloud(initial, shared);
      } else {
        accepted[key] = baseline;
        published[key] = baseline.revision;
      }
      continue;
    }
    if (selected && !selected.has(key)) continue;
    const sharedBaseline = baseline && sharedAgentBaseline(baseline);
    if (!adoption && sharedBaseline)
      await remote.reuseItems([sharedBaseline.item]);
    state.progress = {
      phase: "transferring",
      completed,
      total,
      ...syncProgressTitle("readingChanges", {
        itemKey: key,
        title: initial?.title ?? candidates.get(key)?.[0]?.revision.title ?? key
      })
    };
    const loaded = await readSyncCandidates(
      remote,
      candidates.get(key) ?? [],
      config.spaceId,
      key,
      signal
    );
    if (loaded.issues.length) {
      if (
        adoption?.side === "local" &&
        initial &&
        shared &&
        loaded.issues.every((issue) => issue.remoteFault === "damaged")
      )
        await replaceCloud(initial, shared);
      else
        state.issues.push(
          ...loaded.issues.map((issue) => ({ ...issue, local: initial }))
        );
      continue;
    }
    const initialBase =
      !baseline && loaded.candidates.some((entry) => entry.item)
        ? initialTeamItem(shared)
        : null;
    let plan = planSyncItem({
      key,
      local: shared,
      baseline: sharedBaseline,
      initialBase,
      candidates: loaded.candidates,
      ancestors: metadata.ancestors[key]?.map(sharedAgentBaseline) ?? [],
      resolutions,
      hash: options.runtime.hash
    });
    if (adoption)
      plan = adoptSyncItem({
        side: adoption.side,
        key,
        local: shared,
        metadata,
        plan
      });
    if (plan.issue) {
      state.issues.push(
        initial && shared !== initial
          ? { ...plan.issue, title: initial.title, local: initial }
          : plan.issue
      );
      continue;
    }
    if (
      direction !== "both" &&
      change.upload &&
      change.download &&
      !(
        direction === "download" &&
        initialBase &&
        sameSyncContent(shared, initialBase)
      ) &&
      !sameSyncContent(shared, plan.item)
    ) {
      state.issues.push(directionConflict(key, initial, plan.candidates));
      continue;
    }
    try {
      const identity =
        plan.item ??
        initial ??
        plan.candidates[0]?.revision ??
        metadata.baselines[key]?.revision;
      if (!identity) continue;
      if (
        initial === null &&
        plan.item &&
        options.workspace.supportsItem?.(plan.item) === false
      ) {
        const matched = plan.candidates.find((entry) =>
          sameSyncContent(entry.item, plan.item)
        )?.revision;
        if (matched) {
          published[key] = matched;
          accepted[key] = { revision: matched, item: null };
          continue;
        }
      }
      const next = localAgentItem(
        plan.item,
        baseline,
        local,
        accepted,
        snapshot.reservedTeamNames
      );
      if (next) await options.workspace.validate(checkedSyncItem(next));
      const dependencyIssue = syncDependencyIssue({
        key,
        title: identity.title,
        initial,
        next,
        local,
        accepted
      });
      if (dependencyIssue) {
        state.issues.push(dependencyIssue);
        continue;
      }
      state.progress = {
        phase: "transferring",
        completed,
        total,
        ...syncProgressTitle(
          sameSyncContent(initial, next) ? "uploading" : "downloading",
          { itemKey: key, title: identity.title }
        )
      };
      const result = await transferSyncItem({
        options: options,
        remote,
        metadata,
        key,
        initial,
        next,
        plan,
        spaceId: config.spaceId,
        identity,
        signal,
        applying: () => {
          state.progress = { ...state.progress, phase: "applying" };
        }
      });
      metadata = result.metadata;
      published[key] = result.revision;
      accepted[key] = { revision: result.revision, item: next };
      if (change.upload || change.download) {
        completed++;
        if (adoption ? adoption.side === "local" : change.upload) {
          uploaded++;
          if (isAgentSyncKey(key)) agentUploads++;
        }
        if (!sameSyncContent(initial, next)) downloaded++;
      }
    } catch (error) {
      metadata = await loadSyncMetadata(options);
      if (signal.aborted) throw new Error("同步已取消。");
      state.issues.push({
        key,
        title: initial?.title ?? plan.candidates[0]?.revision.title ?? key,
        token: "",
        reason: "failed",
        ...syncIssueMessage(
          error instanceof SyncItemValidationError
            ? isAgentSyncKey(key)
              ? "agentNameConflict"
              : "validationFailed"
            : "transferFailed"
        ),
        ...(error instanceof SyncItemValidationError
          ? { message: error.message }
          : {}),
        paths: error instanceof SyncItemValidationError ? error.paths : [],
        local: initial,
        versions: []
      });
    }
  }
  await remote.retainContents?.([
    ...local.values(),
    ...Object.values(accepted).map((entry) => entry.item),
    ...Object.values(metadata.baselines).map((entry) => entry.item)
  ]);
  await publishSync(
    options,
    devices,
    state.issues,
    remote,
    metadata,
    config.spaceId,
    published,
    accepted,
    own?.sequence ?? 0
  );
  if (state.issues.some((issue) => issue.key === "__agents_write__")) {
    completed -= agentUploads;
    uploaded -= agentUploads;
  }
  state.progress = {
    phase: state.issues.length ? "partial" : "complete",
    completed,
    total,
    ...syncProgressTitle(
      state.issues.length
        ? "partialSummary"
        : completed
          ? "syncSummary"
          : "noChanges",
      { uploaded, downloaded, issues: state.issues.length }
    )
  };
}

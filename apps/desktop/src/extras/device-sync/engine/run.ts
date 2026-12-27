import {
  checkedSyncItem,
  clockIncludes,
  copySyncItem,
  hasRemoteSyncChange,
  isAgentSyncKey,
  isDeviceLocalSyncKey,
  isSyncKeyExcluded,
  knownSyncErrorMessage,
  mergeSyncClocks,
  sameSyncContent,
  syncCopyTitle,
  syncDependencies,
  syncDependencyOrder,
  syncEqual,
  syncKey,
  SyncItemValidationError,
  SyncTransportError,
  withoutSyncReferences,
  type LoadedSyncDevice,
  type SyncCommand,
  type SyncDisplayText,
  type SyncIssue,
  type SyncItem,
  type SyncMetadata,
  type SyncProgress,
  type SyncRemotePort,
  type SyncRevision,
  type SyncServiceOptions
} from "@deepwrite/contracts";
import {
  syncIssueMessage,
  syncProgressTitle
} from "../../../localization/sync-display-text";
import { initialTeamItem } from "../agent-workspace";
import {
  localAgentItem,
  sharedAgentBaseline,
  sharedAgentItem
} from "./agent-names";
import { indexSyncCandidates, readSyncCandidates } from "./candidates";
import { connectedSyncRemote, loadSyncMetadata } from "./connection";
import { readSyncDevices } from "./devices";
import { publishFinished, publishSync, withSyncBaselines } from "./persistence";
import { AgentIndexWriteError } from "./agent-index";
import {
  latestSyncCandidates,
  planSyncItem,
  syncConflict,
  type SyncCandidate,
  type SyncChoice
} from "./plan-item";

export interface SyncRunState {
  progress: SyncProgress;
  issues: SyncIssue[];
}
export type SyncAutoOptions = { noPushBack?: boolean | undefined };
type Baseline = SyncMetadata["baselines"][string];
type Plan = Pick<
  ReturnType<typeof planSyncItem>,
  "item" | "clocks" | "candidates"
>;
type Resolution = Pick<
  Extract<SyncCommand, { kind: "resolve" }>,
  "key" | "exit"
>;
type RunAllCommand = Exclude<
  SyncCommand,
  { kind: "resolve" } | { kind: "resolve-all" }
>;
type Direction = "both" | "pull" | "push";
interface ItemMode {
  direction: Direction;
  choice?: SyncChoice | undefined;
  /** Upload the local copy afresh even where the cloud copy is damaged. */
  repair?: boolean;
}

/** Uploads between two publications: often enough that little is lost, rare enough to cost few requests. */
const PUBLISH_EVERY = 20;
/** Items in a row the cloud did not answer for before the run stops asking. */
const OUTAGE_LIMIT = 3;

export async function runSync(
  options: SyncServiceOptions,
  state: SyncRunState,
  command: SyncCommand,
  signal: AbortSignal,
  auto?: SyncAutoOptions
): Promise<void> {
  const metadata = await loadSyncMetadata(options);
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
  const force =
    (command.kind === "sync" && command.verify === true) ||
    (command.kind === "overwrite" && command.side === "cloud");
  const remote = await connectedSyncRemote(options, config, signal, {
    patient: true,
    ...(force ? { forceFullSnapshot: true } : {}),
    ...(auto ? { autoSync: true, noPushBack: auto.noPushBack } : {})
  });
  const { devices, agentsUnavailable } = await readSyncDevices(
    options,
    remote,
    metadata,
    config.spaceId
  );
  // A first sync that ends halfway with the app still counts as started by the user.
  if (!metadata.firstSyncConfirmed)
    await options.metadata.write({ ...metadata, firstSyncConfirmed: true });
  const run = new SyncRun(
    options,
    state,
    signal,
    remote,
    {
      ...metadata,
      devices,
      lastCheckedAt: options.runtime.now(),
      firstSyncConfirmed: true
    },
    { ...config, spaceId: config.spaceId },
    snapshot,
    agentsUnavailable
  );
  await run.execute(command, force);
}

class SyncRun {
  private readonly own: LoadedSyncDevice["commit"] | undefined;
  private readonly cloud: ReturnType<typeof indexSyncCandidates>;
  /** This device's items as they stand while the run changes them. */
  private readonly local: Map<string, SyncItem>;
  private readonly unreadable: Set<string>;
  private readonly blockedKinds: Set<string>;
  private readonly published: Record<string, SyncRevision>;
  private readonly publishedBefore: Record<string, SyncRevision>;
  private readonly accepted: SyncMetadata["baselines"] = {};
  private readonly received: Record<string, SyncRevision> = {};
  private readonly finished = new Set<string>();
  private total = 0;
  private completed = 0;
  private uploaded = 0;
  private agentUploads = 0;
  private downloaded = 0;
  /** Uploads other devices can already see. */
  private announced = 0;
  private outages = 0;
  private outage: SyncTransportError | null = null;
  /** Something could not be downloaded, so the packs kept so far are still needed. */
  private incomplete = false;

  constructor(
    private readonly options: SyncServiceOptions,
    private readonly state: SyncRunState,
    private readonly signal: AbortSignal,
    private readonly remote: SyncRemotePort,
    private metadata: SyncMetadata,
    private readonly config: { spaceId: string; excludedKeys: string[] },
    private readonly snapshot: Awaited<
      ReturnType<SyncServiceOptions["workspace"]["list"]>
    >,
    private readonly agentsUnavailable: boolean
  ) {
    this.own = metadata.devices.find(
      (device) => device.commit.deviceId === metadata.deviceId
    )?.commit;
    this.cloud = indexSyncCandidates(metadata.devices);
    this.local = new Map(snapshot.items.map((item) => [syncKey(item), item]));
    this.unreadable = new Set(snapshot.issues.map((entry) => entry.key));
    this.blockedKinds = new Set(
      snapshot.issues
        .filter((entry) => entry.key.endsWith(":*"))
        .map((entry) => entry.key.slice(0, -1))
    );
    // Dropping a key is not a deletion: peers on older clients keep their own value.
    this.published = Object.fromEntries(
      Object.entries(this.own?.items ?? metadata.published?.items ?? {}).filter(
        ([key]) => !isDeviceLocalSyncKey(key)
      )
    );
    this.publishedBefore = { ...this.published };
    remote.setFileProgress((filesCompleted, filesTotal) => {
      this.state.progress = {
        ...this.state.progress,
        filesCompleted,
        filesTotal
      };
    });
  }

  async execute(command: SyncCommand, force: boolean): Promise<void> {
    try {
      if (command.kind === "resolve" || command.kind === "resolve-all") {
        const items = command.kind === "resolve" ? [command] : command.items;
        if (command.kind === "resolve-all") this.checkBatch(items);
        const targets = new Set(items.map(({ key }) => key));
        this.carryIssues(targets);
        await this.resolve(items);
        await this.dropGoneReferences(targets);
      } else {
        this.carryIssues(null);
        await this.runAll(command, force);
        if (command.kind !== "pull") await this.dropGoneReferences(null);
      }
      await this.publish();
      // Only a run over everything knows that no other work still waits for its packs.
      if (
        (command.kind === "sync" || command.kind === "pull") &&
        !this.incomplete
      )
        await this.options.local.downloads.clear();
    } catch (error) {
      // What arrived before the run stopped is known; only its upload is left. Written once, not per work: the
      // sync state holds a copy of every work.
      await this.options.metadata.write(this.metadata);
      throw error;
    }
  }

  /** Problems this run does not look at stay as they are. */
  private carryIssues(targets: ReadonlySet<string> | null): void {
    const { issues } = this.state;
    if (targets)
      issues.push(
        ...this.metadata.pendingIssues.filter(
          (issue) => issue.reason !== "first-sync" && !targets.has(issue.key)
        )
      );
    for (const entry of this.snapshot.issues)
      if (
        !targets?.has(entry.key) &&
        !this.excluded(entry.key) &&
        !issues.some((issue) => issue.key === entry.key)
      )
        issues.push({
          ...entry,
          // An unreadable folder cannot tell its own title.
          title: this.titleOf(entry.key, entry.title),
          token: "",
          reason: "unsupported",
          paths: [],
          local: null,
          versions: []
        });
  }

  private excluded(key: string): boolean {
    return isSyncKeyExcluded(key, this.config.excludedKeys);
  }
  private available(key: string): boolean {
    return (
      !(this.agentsUnavailable && isAgentSyncKey(key)) &&
      !this.blockedKinds.has(key.slice(0, key.indexOf(":") + 1)) &&
      !isDeviceLocalSyncKey(key)
    );
  }
  private checkCancelled(): void {
    if (this.signal.aborted) throw new Error("同步已取消。");
  }

  private changes(key: string) {
    const baseline = this.metadata.baselines[key];
    const revisions = (this.cloud.get(key) ?? []).map(
      (entry) => entry.revision
    );
    return {
      upload: !sameSyncContent(
        baseline?.item ?? null,
        this.local.get(key) ?? null
      ),
      download: hasRemoteSyncChange(baseline, revisions),
      // Two devices published without knowing each other; whoever knows both settles it.
      diverged:
        baseline !== undefined &&
        revisions.length > 0 &&
        !revisions.some((revision) =>
          clockIncludes(revision.clock, baseline.revision.clock)
        )
    };
  }

  private async runAll(command: RunAllCommand, force: boolean): Promise<void> {
    const deletes = (key: string) =>
      this.cloud.get(key)?.some((entry) => !entry.revision.files) === true;
    // Create dependencies first; delete referring works and groups before libraries.
    const order = (key: string) =>
      deletes(key) ? 7 - syncDependencyOrder(key) : syncDependencyOrder(key);
    const planned = [
      ...new Set([
        ...this.local.keys(),
        ...this.cloud.keys(),
        ...Object.keys(this.metadata.baselines)
      ])
    ]
      .filter((key) => !this.excluded(key) && this.available(key))
      .sort((a, b) => order(a) - order(b))
      .map((key) => ({ key, mode: this.modeFor(command, key) }));
    const work = planned.filter(
      (entry): entry is { key: string; mode: ItemMode } => Boolean(entry.mode)
    );
    // What this command leaves alone still waits for the user.
    const skipped = new Set(
      planned.filter(({ mode }) => !mode).map(({ key }) => key)
    );
    this.state.issues.push(
      ...this.metadata.pendingIssues.filter(
        ({ key }) =>
          skipped.has(key) &&
          !this.state.issues.some((issue) => issue.key === key)
      )
    );
    this.total = work.filter(({ key, mode }) => {
      const change = this.changes(key);
      return mode.choice || change.upload || change.download;
    }).length;
    await this.prefetch(work);
    for (const { key, mode } of work) {
      await this.item(key, mode, force);
      await this.keepUp();
    }
  }

  /** One request per work would make a first sync of many works mostly waiting. */
  private async prefetch(
    work: { key: string; mode: ItemMode }[]
  ): Promise<void> {
    // Content at hand would hide that the cloud copy is damaged.
    if (!this.remote.prefetch || work.some(({ mode }) => mode.repair)) return;
    const incoming = work.filter(
      ({ key }) => !this.unreadable.has(key) && this.changes(key).download
    );
    const [first] = incoming;
    if (!first) return;
    this.checkCancelled();
    this.progress("readingChanges", first.key, this.titleOf(first.key));
    await this.remote.reuseItems(
      incoming.flatMap(({ key }) => [
        this.metadata.baselines[key]?.item ?? null,
        this.local.get(key) ?? null
      ])
    );
    try {
      await this.remote.prefetch(
        this.config.spaceId,
        incoming.flatMap(({ key }) =>
          latestRevisions(this.cloud.get(key) ?? []).map(
            ({ revision }) => revision
          )
        )
      );
    } catch {
      // Each work then fetches its own files and reports its own problem.
      this.checkCancelled();
    }
  }

  private modeFor(command: RunAllCommand, key: string): ItemMode | null {
    const { upload, download } = this.changes(key);
    const hasLocal = this.local.has(key);
    switch (command.kind) {
      case "sync":
        return { direction: "both" };
      case "pull":
        return { direction: "pull" };
      case "push":
        // Never write over a change this device has not taken in yet.
        return download ? null : { direction: "push" };
      case "overwrite": {
        if (command.side === "cloud") {
          // An item only the cloud has is not touched.
          if (!hasLocal) return null;
          return upload || download
            ? {
                direction: "both",
                choice: { use: "local", whole: true },
                repair: true
              }
            : { direction: "both" };
        }
        const live = latestRevisions(this.cloud.get(key) ?? []).filter(
          (entry) => entry.revision.files
        );
        const newest = live.sort((a, b) =>
          this.publishedAt(b.deviceId).localeCompare(
            this.publishedAt(a.deviceId)
          )
        )[0];
        // An item only this device has is not deleted.
        if (!newest) return null;
        return upload || download
          ? {
              direction: "both",
              choice: { use: { deviceId: newest.deviceId }, whole: true }
            }
          : { direction: "both" };
      }
    }
  }
  private publishedAt(deviceId: string): string {
    return (
      this.metadata.devices.find(({ commit }) => commit.deviceId === deviceId)
        ?.commit.createdAt ?? ""
    );
  }

  /** Check the whole selection before the first write. A device may now publish a deletion instead of the version shown. */
  private checkBatch(items: Resolution[]): void {
    const pending = new Map(
      this.metadata.pendingIssues.map((issue) => [issue.key, issue])
    );
    const current = items.every(({ key, exit }) => {
      if (this.excluded(key)) return false;
      if (exit.kind === "retry") return true;
      if (exit.kind === "fetch-from-cloud") return this.unreadable.has(key);
      const issue = pending.get(key);
      if (
        !issue ||
        this.unreadable.has(key) ||
        !this.available(key) ||
        !sameSyncContent(issue.local, this.local.get(key) ?? null)
      )
        return false;
      if (exit.kind === "repair-cloud")
        return issue.remoteFault === "damaged" && !!issue.local;
      if (
        exit.kind !== "use-local" &&
        exit.kind !== "use-version" &&
        exit.kind !== "keep-both"
      )
        return false;
      const latest = latestRevisions(this.cloud.get(key) ?? []);
      const shown = latest.filter(({ revision }) =>
        issue.versions.some(
          (version) =>
            syncEqual(version.clock, revision.clock) &&
            (version.item === null) === (revision.files === null)
        )
      );
      const base = this.metadata.baselines[key]?.revision.clock;
      return (
        shown.some(
          ({ deviceId }) =>
            exit.kind === "use-local" || deviceId === exit.deviceId
        ) &&
        latest.every(
          (entry) =>
            shown.includes(entry) ||
            (base && clockIncludes(base, entry.revision.clock))
        )
      );
    });
    if (!current) throw new Error("同步状态已发生变化，请刷新后重试。");
  }

  private async resolve(items: Resolution[]): Promise<void> {
    this.total = items.length;
    // A work brings its libraries along, so their own choices have to be applied before it.
    const ordered = [...items].sort(
      (a, b) => syncDependencyOrder(a.key) - syncDependencyOrder(b.key)
    );
    if (
      ordered.length > 1 &&
      !ordered.some(({ exit }) => exit.kind === "repair-cloud")
    )
      await this.prefetch(
        ordered.map(({ key }) => ({ key, mode: { direction: "both" } }))
      );
    for (const item of ordered) {
      await this.leave(item);
      await this.keepUp();
    }
  }
  /** Publishes finished uploads now and then, and ends the run when the cloud no longer answers. */
  private async keepUp(): Promise<void> {
    if (this.outage && this.outages >= OUTAGE_LIMIT) {
      await this.announce().catch(() => this.checkCancelled());
      throw this.outage;
    }
    if (this.uploaded - this.announced >= PUBLISH_EVERY) await this.announce();
  }
  private async announce(): Promise<void> {
    if (!this.remote.publishesPartially || this.uploaded === this.announced)
      return;
    this.announced = this.uploaded;
    try {
      this.metadata = await publishFinished(
        this.options,
        this.remote,
        this.metadata,
        this.config.spaceId,
        this.publishedBefore,
        this.accepted
      );
    } catch (error) {
      // The end of the run reports a team index that cannot be written.
      if (!(error instanceof AgentIndexWriteError)) throw error;
    }
  }
  private noteOutage(error: unknown): void {
    if (!(error instanceof SyncTransportError && error.unavailable)) return;
    this.outage = error;
    this.outages++;
  }
  private async leave({ key, exit }: Resolution): Promise<void> {
    switch (exit.kind) {
      case "use-local":
        return this.item(key, { direction: "both", choice: { use: "local" } });
      case "repair-cloud":
        return this.item(key, {
          direction: "both",
          choice: { use: "local" },
          repair: true
        });
      case "use-version":
        return this.item(key, {
          direction: "both",
          choice: { use: { deviceId: exit.deviceId } }
        });
      case "keep-both":
        return this.keepBoth(key, exit.deviceId);
      case "fetch-from-cloud":
        return this.fetch(key);
      case "skip":
      case "retry":
      case "ignore-device":
      case "update-app":
        return this.item(key, { direction: "both" });
    }
  }

  private fail(
    key: string,
    title: string,
    code: SyncDisplayText["code"],
    extra: Partial<SyncIssue> = {}
  ): void {
    this.state.issues.push({
      key,
      title,
      token: "",
      reason: "failed",
      ...syncIssueMessage(code),
      paths: [],
      local: this.local.get(key) ?? null,
      versions: [],
      ...extra
    });
  }
  private failWith(key: string, title: string, error: unknown): void {
    this.checkCancelled();
    this.noteOutage(error);
    const invalid = error instanceof SyncItemValidationError ? error : null;
    const known = knownSyncErrorMessage(error);
    this.fail(
      key,
      title,
      invalid
        ? isAgentSyncKey(key)
          ? "agentNameConflict"
          : "validationFailed"
        : "transferFailed",
      invalid
        ? { message: invalid.message, paths: invalid.paths }
        : known
          ? // Without a descriptor the page shows this reason instead of the general text.
            { message: known, messageText: undefined }
          : {}
    );
  }
  private titleOf(key: string, fallback = key): string {
    return (
      this.local.get(key)?.title ??
      this.cloud.get(key)?.[0]?.revision.title ??
      this.metadata.baselines[key]?.revision.title ??
      fallback
    );
  }

  private async item(
    key: string,
    mode: ItemMode,
    verify = false
  ): Promise<void> {
    this.checkCancelled();
    if (
      this.finished.has(key) ||
      this.state.issues.some((entry) => entry.key === key) ||
      this.unreadable.has(key)
    )
      return;
    const { upload, download, diverged } = this.changes(key);
    const baseline = this.metadata.baselines[key];
    if (baseline && !download) this.received[key] = baseline.revision;
    if (!mode.choice) {
      if (mode.direction === "pull" && !download && (upload || diverged))
        return;
      if (baseline && !upload && !download && !diverged)
        return this.unchanged(key, baseline, verify);
    }
    this.finished.add(key);
    const outages = this.outages;
    try {
      await this.transferItem(key, mode, upload || download);
      if (this.outages === outages) this.outages = 0;
    } catch (error) {
      this.failWith(key, this.titleOf(key), error);
    }
  }

  private async unchanged(
    key: string,
    baseline: Baseline,
    verify: boolean
  ): Promise<void> {
    const initial = this.local.get(key);
    const revisions = (this.cloud.get(key) ?? []).map(
      (entry) => entry.revision
    );
    // A device never re-reads its own upload, so only a forced run notices damage.
    if (
      verify &&
      initial &&
      (await this.remote.intact?.(this.config.spaceId, revisions)) === false
    ) {
      this.total++;
      await this.repair(key, initial);
      return;
    }
    this.accepted[key] = baseline;
    this.published[key] = baseline.revision;
  }

  /** Uploads this device's copy afresh, superseding every cloud version of the item. */
  private async repair(key: string, item: SyncItem): Promise<void> {
    this.finished.add(key);
    const baseline = this.metadata.baselines[key];
    const shared = sharedAgentItem(item, baseline)!;
    const revision = await this.remote.revision(
      this.config.spaceId,
      shared,
      shared,
      this.nextClock(
        mergeSyncClocks([
          baseline?.revision.clock ?? {},
          ...(this.cloud.get(key) ?? []).map((entry) => entry.revision.clock)
        ])
      ),
      // No earlier file references: they may point at the damaged files.
      []
    );
    this.settle(key, revision, item, { uploaded: true });
  }
  private nextClock(clock: SyncRevision["clock"]): SyncRevision["clock"] {
    const { deviceId } = this.metadata;
    return { ...clock, [deviceId]: (clock[deviceId] ?? 0) + 1 };
  }
  private settle(
    key: string,
    revision: SyncRevision,
    item: SyncItem | null,
    moved: { uploaded?: boolean; downloaded?: boolean }
  ): void {
    this.published[key] = revision;
    this.accepted[key] = { revision, item };
    this.received[key] = revision;
    if (!moved.uploaded && !moved.downloaded) return;
    this.completed++;
    if (moved.uploaded) {
      this.uploaded++;
      if (isAgentSyncKey(key)) this.agentUploads++;
    }
    if (moved.downloaded) this.downloaded++;
  }

  private progress(
    code: "readingChanges" | "uploading" | "downloading",
    key: string,
    title: string
  ): void {
    this.state.progress = {
      phase: "transferring",
      completed: this.completed,
      total: Math.max(this.total, this.completed),
      ...syncProgressTitle(code, { itemKey: key, title })
    };
  }

  private async transferItem(
    key: string,
    mode: ItemMode,
    counted: boolean
  ): Promise<void> {
    const initial = this.local.get(key) ?? null;
    const baseline = this.metadata.baselines[key];
    const shared = sharedAgentItem(initial, baseline);
    const sharedBaseline = baseline && sharedAgentBaseline(baseline);
    // Content at hand would hide that the cloud copy is damaged.
    if (mode.repair) await this.options.local.downloads.clear();
    else if (sharedBaseline)
      await this.remote.reuseItems([sharedBaseline.item]);
    this.progress("readingChanges", key, this.titleOf(key));
    const loaded = await readSyncCandidates(
      this.remote,
      this.cloud.get(key) ?? [],
      this.config.spaceId,
      key,
      this.signal
    );
    this.noteOutage(loaded.outage);
    if (loaded.issues.length) {
      if (loaded.issues.some((issue) => !issue.remoteFault))
        this.incomplete = true;
      if (
        mode.repair &&
        initial &&
        loaded.issues.every((issue) => issue.remoteFault === "damaged")
      )
        return this.repair(key, initial);
      this.state.issues.push(
        ...loaded.issues.slice(0, 1).map((issue) => ({
          ...issue,
          local: initial
        }))
      );
      return;
    }
    const plan = (choice: SyncChoice | undefined) =>
      planSyncItem({
        key,
        local: shared,
        baseline: sharedBaseline,
        initialBase:
          !baseline && loaded.candidates.some((entry) => entry.item)
            ? initialTeamItem(shared)
            : null,
        candidates: loaded.candidates,
        ancestors: this.metadata.ancestors[key]?.map(sharedAgentBaseline) ?? [],
        choice
      });
    let planned = plan(mode.choice);
    if (planned.issue) {
      this.state.issues.push(
        initial && shared !== initial
          ? { ...planned.issue, title: initial.title, local: initial }
          : planned.issue
      );
      return;
    }
    const merged = ![shared, ...planned.candidates.map((c) => c.item)].some(
      (item) => sameSyncContent(item, planned.item)
    );
    if (merged && planned.item)
      try {
        await this.options.workspace.validate(checkedSyncItem(planned.item));
      } catch {
        this.checkCancelled();
        // Two valid versions need not combine into a valid one; then the whole item has to be chosen.
        if (!mode.choice) {
          this.state.issues.push(
            syncConflict({
              key,
              local: initial,
              base: null,
              versions: planned.candidates.filter(
                (entry) => !sameSyncContent(entry.item, shared)
              ),
              paths: ["作品"]
            })
          );
          return;
        }
        planned = plan({ ...mode.choice, whole: true });
      }
    if (
      initial === null &&
      planned.item &&
      this.options.workspace.supportsItem?.(planned.item) === false &&
      this.acknowledge(key, planned)
    )
      return;
    let shareable = planned.item;
    if (shareable && mode.direction !== "pull") {
      const ready = await this.withDependencies(key, shareable);
      if (ready === "waiting") return;
      if (ready === "pointless" && !initial && this.acknowledge(key, planned))
        return;
      shareable = ready === "pointless" ? null : ready;
    } else if (shareable) await this.bringDependencies(key, shareable);
    await this.commit(
      key,
      initial,
      { ...planned, item: shareable },
      mode,
      counted
    );
  }

  /** Records a cloud version this device has no use for, so it stays published and is not offered again. */
  private acknowledge(key: string, plan: Plan): boolean {
    const revision = plan.candidates.find((entry) =>
      sameSyncContent(entry.item, plan.item)
    )?.revision;
    if (revision) this.settle(key, revision, null, {});
    return revision !== undefined;
  }

  private async commit(
    key: string,
    initial: SyncItem | null,
    plan: Plan,
    mode: ItemMode,
    counted: boolean
  ): Promise<void> {
    const next = localAgentItem(
      plan.item,
      this.metadata.baselines[key],
      this.local,
      this.accepted,
      this.snapshot.reservedTeamNames
    );
    if (next) await this.options.workspace.validate(checkedSyncItem(next));
    const receiving = !sameSyncContent(initial, next);
    const title = next?.title ?? initial?.title ?? this.titleOf(key);
    this.progress(receiving ? "downloading" : "uploading", key, title);
    const same = plan.candidates.find(
      (entry) =>
        sameSyncContent(entry.item, plan.item) &&
        syncEqual(entry.revision.clock, plan.clocks)
    );
    const pullOnly = mode.direction === "pull" && !same;
    const revision =
      same?.revision ??
      (pullOnly
        ? undefined
        : await this.remote.revision(
            this.config.spaceId,
            plan.item,
            plan.item ??
              initial ??
              plan.candidates[0]?.revision ??
              this.metadata.baselines[key]!.revision,
            this.nextClock(plan.clocks),
            [
              ...plan.candidates.map((entry) => entry.revision),
              ...(this.metadata.baselines[key]
                ? [this.metadata.baselines[key].revision]
                : [])
            ]
          ));
    this.checkCancelled();
    if (mode.choice) await this.keepUnchosen(key, plan, next);
    if (receiving) {
      if (!next && initial) await this.release(key);
      if (initial)
        await this.keep(
          key,
          initial,
          next ? (mode.choice ? "not-chosen" : "before-sync") : "before-delete"
        );
      this.checkCancelled();
      this.state.progress = { ...this.state.progress, phase: "applying" };
      await this.options.workspace.apply(key, initial, next);
      if (next) this.local.set(key, next);
      else this.local.delete(key);
    }
    const source = plan.candidates.find(
      (entry) => entry.deviceId !== this.metadata.deviceId
    );
    const known: Baseline | undefined = same
      ? { revision: same.revision, item: next }
      : source && {
          revision: { ...source.revision, clock: plan.clocks },
          item: source.item
        };
    if (known && (receiving || pullOnly)) {
      this.metadata = withSyncBaselines(this.metadata, { [key]: known });
    }
    if (!revision) {
      this.received[key] = known?.revision ?? { ...source!.revision };
      this.completed++;
      this.downloaded++;
      return;
    }
    this.settle(
      key,
      revision,
      next,
      counted ? { uploaded: !same, downloaded: receiving } : {}
    );
  }

  private keep(
    key: string,
    item: SyncItem,
    reason: "before-sync" | "not-chosen" | "before-delete",
    device?: string
  ): Promise<void> {
    const { runtime, local } = this.options;
    return local.keep(
      {
        id: runtime.id(),
        key,
        title: item.title,
        at: runtime.now(),
        reason,
        ...(device ? { device } : {})
      },
      item
    );
  }
  private async keepUnchosen(
    key: string,
    plan: Plan,
    next: SyncItem | null
  ): Promise<void> {
    const baseline = this.metadata.baselines[key];
    for (const entry of plan.candidates)
      if (
        entry.item &&
        entry.deviceId !== this.metadata.deviceId &&
        !sameSyncContent(entry.item, next) &&
        !sameSyncContent(entry.item, baseline?.item ?? null)
      )
        await this.keep(key, entry.item, "not-chosen", entry.deviceName);
  }

  private async keepBoth(key: string, deviceId: string): Promise<void> {
    this.total++;
    const loaded = await readSyncCandidates(
      this.remote,
      this.cloud.get(key) ?? [],
      this.config.spaceId,
      key,
      this.signal
    );
    const version = latestSyncCandidates(loaded.candidates).find(
      (entry) => entry.deviceId === deviceId
    );
    if (!version?.item || !this.local.has(key))
      return this.item(key, { direction: "both" });
    try {
      const copy = copySyncItem(
        version.item,
        this.options.runtime
          .id()
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(-32),
        syncCopyTitle(
          version.item.title,
          version.deviceName,
          new Set([...this.local.values()].map((item) => item.title))
        )
      );
      await this.options.workspace.validate(checkedSyncItem(copy));
      const copyKey = syncKey(copy);
      await this.options.workspace.apply(copyKey, null, copy);
      this.local.set(copyKey, copy);
      await this.item(copyKey, { direction: "both" });
    } catch (error) {
      this.failWith(key, this.titleOf(key), error);
      return;
    }
    await this.item(key, { direction: "both", choice: { use: "local" } });
  }

  /** Installs a readable copy next to a local one that cannot be read. */
  private async fetch(key: string): Promise<void> {
    if (!this.unreadable.has(key)) return this.item(key, { direction: "both" });
    this.finished.add(key);
    const baseline = this.metadata.baselines[key];
    const loaded = await readSyncCandidates(
      this.remote,
      this.cloud.get(key) ?? [],
      this.config.spaceId,
      key,
      this.signal
    );
    const candidates = latestSyncCandidates(loaded.candidates).filter(
      (entry) => entry.item
    );
    const newest = candidates.sort((a, b) =>
      this.publishedAt(b.deviceId).localeCompare(this.publishedAt(a.deviceId))
    )[0];
    const next = newest?.item ?? baseline?.item ?? null;
    if (!next) {
      if (loaded.issues[0]) this.state.issues.push(loaded.issues[0]);
      else this.fail(key, this.titleOf(key), "noRemoteVersion");
      return;
    }
    try {
      this.progress("downloading", key, next.title);
      await this.bringDependencies(key, next);
      await this.options.workspace.apply(key, null, next, {
        replaceUnreadable: true
      });
      this.local.set(key, next);
      this.unreadable.delete(key);
      if (newest) {
        const entry = { revision: newest.revision, item: next };
        this.metadata = withSyncBaselines(this.metadata, { [key]: entry });
        this.settle(key, newest.revision, next, { downloaded: true });
      } else if (baseline)
        this.settle(key, baseline.revision, next, { downloaded: true });
    } catch (error) {
      this.failWith(key, next.title, error);
    }
  }

  private liveInCloud(key: string): boolean {
    const baseline = this.metadata.baselines[key];
    return latestRevisions(this.cloud.get(key) ?? []).some(
      ({ revision }) =>
        revision.files !== null &&
        // This device deleted it after taking that version in.
        !(
          baseline?.item &&
          !this.local.has(key) &&
          clockIncludes(baseline.revision.clock, revision.clock)
        )
    );
  }
  private dependencyState(key: string): "here" | "gone" | "unknown" {
    if (this.local.has(key)) return "here";
    if (this.unreadable.has(key) || !this.available(key))
      return this.published[key]?.files ? "here" : "unknown";
    if (this.liveInCloud(key))
      return this.published[key]?.files ? "here" : "unknown";
    return "gone";
  }
  /** What a work points to travels with it, even when it is switched off on its own. */
  private async bringDependencies(key: string, item: SyncItem): Promise<void> {
    for (const dependency of syncDependencies(item))
      if (
        // A binding brings its teams, but the work it belongs to decides for itself.
        !(key.startsWith("team-binding:") && !isAgentSyncKey(dependency)) &&
        this.available(dependency) &&
        !(this.local.has(dependency) && this.published[dependency]?.files) &&
        (this.local.has(dependency) || this.liveInCloud(dependency))
      )
        await this.item(dependency, { direction: "both" });
  }
  /**
   * Earlier clients refuse a whole space when one work points to a library it does not hold, so nothing is
   * published before its libraries are, and references to libraries deleted everywhere are dropped.
   */
  private async withDependencies(
    key: string,
    item: SyncItem
  ): Promise<SyncItem | "waiting" | "pointless"> {
    await this.bringDependencies(key, item);
    const dependencies = syncDependencies(item);
    const gone = dependencies.filter(
      (entry) => this.dependencyState(entry) === "gone"
    );
    if (key.startsWith("team-binding:")) {
      // The binding waits quietly for its work or team, which report their own problems.
      if (dependencies.some((entry) => this.dependencyState(entry) !== "here"))
        if (!gone.length) return "waiting";
      if (gone.some((entry) => /^(long-)?book:/.test(entry)))
        return "pointless";
      return withoutSyncReferences(item, gone) ?? "pointless";
    }
    const unknown = dependencies.filter(
      (entry) => this.dependencyState(entry) === "unknown"
    );
    if (unknown.length) {
      this.fail(key, item.title, "missingDependencies", {
        reason: "unsupported",
        paths: unknown
      });
      return "waiting";
    }
    return withoutSyncReferences(item, gone) ?? item;
  }

  /** Before an item is deleted here, nothing on this device may point to it any more. */
  private async release(key: string): Promise<void> {
    for (const [id, item] of [...this.local]) {
      if (id === key || !syncDependencies(item).includes(key)) continue;
      await this.rewrite(id, item, withoutSyncReferences(item, [key]));
    }
  }
  private async dropGoneReferences(
    targets: ReadonlySet<string> | null
  ): Promise<void> {
    for (const [id, item] of [...this.local]) {
      if (this.excluded(id) || !this.available(id) || isAgentSyncKey(id))
        continue;
      const gone = syncDependencies(item).filter(
        (entry) =>
          (!targets || targets.has(entry)) &&
          this.dependencyState(entry) === "gone"
      );
      const { upload, download } = this.changes(id);
      if (
        !gone.length ||
        (!this.accepted[id] && (upload || download)) ||
        this.state.issues.some((issue) => issue.key === id)
      )
        continue;
      try {
        await this.rewrite(id, item, withoutSyncReferences(item, gone));
      } catch (error) {
        this.failWith(id, item.title, error);
      }
    }
  }
  /** Changes a reference on this device and, where the item was in step with the cloud, there as well. */
  private async rewrite(
    key: string,
    item: SyncItem,
    next: SyncItem | null
  ): Promise<void> {
    if (sameSyncContent(item, next)) return;
    const known = this.accepted[key] ?? this.metadata.baselines[key];
    const inStep =
      known !== undefined &&
      sameSyncContent(known.item, item) &&
      !this.changes(key).download &&
      !this.excluded(key);
    if (next) await this.options.workspace.validate(checkedSyncItem(next));
    const revision =
      inStep &&
      (await this.remote.revision(
        this.config.spaceId,
        sharedAgentItem(next, known),
        next ?? item,
        this.nextClock(known.revision.clock),
        [known.revision]
      ));
    this.checkCancelled();
    await this.options.workspace.apply(key, item, next);
    if (next) this.local.set(key, next);
    else this.local.delete(key);
    if (revision) {
      this.finished.add(key);
      this.settle(key, revision, next, {});
    }
  }

  private async publish(): Promise<void> {
    await this.remote.retainContents?.([
      ...this.local.values(),
      ...Object.values(this.accepted).map((entry) => entry.item),
      ...Object.values(this.metadata.baselines).map((entry) => entry.item),
      // A pulled change can leave this device publishing a version it no longer has as its baseline.
      ...Object.values(this.metadata.ancestors)
        .flat()
        .map((entry) => entry.item)
    ]);
    await publishSync(
      this.options,
      this.metadata.devices,
      this.state.issues,
      this.remote,
      this.metadata,
      this.config.spaceId,
      this.published,
      this.accepted,
      this.received,
      this.own?.sequence ?? 0
    );
    if (this.state.issues.some((issue) => issue.key === "__agents_write__")) {
      this.completed -= this.agentUploads;
      this.uploaded -= this.agentUploads;
    }
    const failed = this.state.issues.length;
    this.state.progress = {
      phase: failed ? "partial" : "complete",
      completed: this.completed,
      total: Math.max(this.total, this.completed),
      ...syncProgressTitle(
        failed
          ? "partialSummary"
          : this.completed
            ? "syncSummary"
            : "noChanges",
        {
          uploaded: this.uploaded,
          downloaded: this.downloaded,
          issues: failed
        }
      )
    };
  }
}

/** Entries no other entry supersedes, judged by their clocks alone. */
function latestRevisions<T extends Omit<SyncCandidate, "item">>(
  entries: T[]
): T[] {
  return entries.filter(
    (entry) =>
      !entries.some(
        (other) =>
          clockIncludes(other.revision.clock, entry.revision.clock) &&
          !clockIncludes(entry.revision.clock, other.revision.clock)
      )
  );
}

import { syncProgressTitle } from "../../../localization/sync-display-text";
import {
  SYNC_DEVICE_PROBLEM_PREFIX,
  syncEqual,
  syncKey,
  type OfficialSyncOverview,
  type SyncApi,
  type SyncCommand,
  type SyncConfig,
  type SyncMetadata,
  type SyncProgress,
  type SyncServiceOptions,
  type SyncStatus
} from "@deepwrite/contracts";
import {
  connectSync,
  configureSync,
  connectedSyncRemote,
  loadSyncMetadata,
  syncJoinCode
} from "./connection";
import { readSyncDevices } from "./devices";
import { runSync, type SyncAutoOptions, type SyncRunState } from "./run";
import { moveToSpace } from "./spaces";
import { readSyncStatus, usableSpaces, withSyncScope } from "./status";

const IDLE: SyncProgress = { phase: "idle", completed: 0, total: 0, title: "" };

export class DeviceSyncService implements SyncApi {
  private running = false;
  private background = false;
  private controller: AbortController | null = null;
  private closing = false;
  private activeOperation: Promise<unknown> | undefined;
  private state: SyncRunState = { progress: IDLE, issues: [] };
  private initialization: Promise<void> | null = null;
  private lastStatus: SyncStatus | null = null;
  private statusRead: Promise<SyncStatus> | null = null;
  private statusGeneration = 0;
  constructor(private readonly options: SyncServiceOptions) {}
  private async metadata(): Promise<SyncMetadata> {
    if (this.closing) throw new Error("同步已停止。");
    await this.options.workspace.recover();
    this.initialization ??= loadSyncMetadata(this.options)
      .then(() => undefined)
      .catch((error: unknown) => {
        this.initialization = null;
        throw error;
      });
    await this.initialization;
    return loadSyncMetadata(this.options);
  }

  /**
   * Reading the status scans every work, so polls never repeat it: while an operation holds the lock they get
   * the last status with live progress (the operation refreshes it when done), and concurrent reads share one.
   * Callers opening the page can request `cached: true` to get the last status or saved metadata immediately
   * without scanning the workspace.
   */
  async status(options?: { cached?: boolean }): Promise<SyncStatus> {
    const overlay = this.options.getLiveOverlay?.();
    const withOverlay = (st: SyncStatus): SyncStatus =>
      overlay ? { ...st, ...overlay } : st;
    if (options?.cached) {
      if (this.lastStatus)
        return withOverlay({
          ...this.lastStatus,
          progress: this.state.progress
        });
      return withOverlay(await this.cachedStatus());
    }
    if (this.running && this.lastStatus)
      return withOverlay({ ...this.lastStatus, progress: this.state.progress });
    this.statusRead ??= this.freshStatus().finally(() => {
      this.statusRead = null;
    });
    return withOverlay(await this.statusRead);
  }
  private async cachedStatus(): Promise<SyncStatus> {
    if (this.closing) throw new Error("同步已停止。");
    const metadata = await loadSyncMetadata(this.options);
    if (this.closing) throw new Error("同步已停止。");
    return readSyncStatus(this.options, metadata, this.state.progress, {
      scanWorkspace: false
    });
  }
  private async freshStatus(): Promise<SyncStatus> {
    const generation = ++this.statusGeneration;
    const metadata = await this.metadata();
    if (this.closing) throw new Error("同步已停止。");
    const status = await readSyncStatus(
      this.options,
      metadata,
      this.state.progress
    );
    // A read that started before a later one finished must not replace it.
    if (generation === this.statusGeneration) this.lastStatus = status;
    return status;
  }
  async check(): Promise<SyncStatus> {
    return this.exclusive(async (signal) => {
      const metadata = await this.metadata();
      if (!metadata.config?.spaceId) return this.freshStatus();
      this.state.progress = {
        ...IDLE,
        phase: "checking",
        ...syncProgressTitle("checkingUpdates")
      };
      try {
        const remote = await connectedSyncRemote(
          this.options,
          metadata.config,
          signal
        );
        const { devices } = await readSyncDevices(
          this.options,
          remote,
          metadata,
          metadata.config.spaceId
        );
        if (signal.aborted) throw new Error("同步已取消。");
        await this.options.metadata.write({
          ...metadata,
          devices,
          lastCheckedAt: this.options.runtime.now()
        });
        this.state.progress = {
          ...IDLE,
          ...syncProgressTitle("checkedUpdates")
        };
      } catch (error) {
        this.state.progress = {
          ...IDLE,
          phase: signal.aborted ? "cancelled" : "failed",
          ...syncProgressTitle("checkIncomplete")
        };
        if (!signal.aborted) throw error;
      }
      return this.freshStatus();
    }, true);
  }
  /** Whoever comes next waits for a `background` operation, which nobody asked for, instead of being refused. */
  private async exclusive<T>(
    work: (signal: AbortSignal) => Promise<T>,
    background = false
  ): Promise<T> {
    while (this.running && this.background)
      await Promise.allSettled([this.activeOperation]);
    if (this.closing) throw new Error("同步已停止。");
    if (this.running) throw new Error("同步正在进行，请稍候。");
    this.running = true;
    this.background = background;
    this.controller = new AbortController();
    try {
      const operation = work(this.controller.signal);
      this.activeOperation = operation;
      return await operation;
    } finally {
      this.controller = null;
      this.activeOperation = undefined;
      this.running = false;
    }
  }
  async connect(config: SyncConfig, password: string) {
    return this.exclusive(async (signal) => {
      await this.metadata();
      return connectSync(this.options, config, password, signal);
    });
  }
  async join(
    spaceId: string | null,
    name = "我的写作空间"
  ): Promise<SyncStatus> {
    return this.exclusive(async (signal) => {
      const metadata = await this.metadata();
      if (!metadata.config) throw new Error("请先连接网盘。");
      const remote = await connectedSyncRemote(
        this.options,
        metadata.config,
        signal
      );
      const spaces = await remote.spaces();
      const space = spaceId
        ? spaces.find((entry) => entry.id === spaceId)
        : await remote.createSpace(name);
      signal.throwIfAborted();
      if (!space) throw new Error("同步空间不存在，请重新选择。");
      await moveToSpace(this.options, metadata, {
        ...metadata.config,
        spaceId: space.id
      });
      this.state.issues = [];
      return this.freshStatus();
    });
  }
  async configure(config: SyncConfig): Promise<SyncStatus> {
    return this.exclusive(async () => {
      const next = await configureSync(
        this.options,
        await this.metadata(),
        config
      );
      this.options.onConfigChanged?.(next);
      if (!this.lastStatus) return this.freshStatus();
      this.statusGeneration++;
      this.lastStatus = withSyncScope(this.lastStatus, next);
      return {
        ...this.lastStatus,
        ...(this.options.getLiveOverlay?.() ?? {}),
        progress: this.state.progress
      };
    });
  }
  async joinCode(): Promise<string> {
    const metadata = await this.metadata();
    if (!metadata.config) throw new Error("请先连接网盘。");
    return syncJoinCode(metadata.config);
  }
  async officialOverview(): Promise<OfficialSyncOverview> {
    if (!this.options.officialAccount) {
      return {
        available: false,
        signedIn: false,
        accountName: null,
        relayUrl: "",
        spaceId: "",
        devices: [],
        limits: {
          maxDevices: 5,
          stagingTtlHours: 72,
          userQuotaBytes: 200 * 1024 * 1024,
          maxObjectBytes: 20 * 1024 * 1024,
          autoSyncIntervalMinutes: 30
        }
      };
    }
    return this.options.officialAccount.overview();
  }
  async officialEnable(input: {
    deviceName: string;
    autoSyncOnline?: boolean | undefined;
  }): Promise<SyncStatus> {
    return this.exclusive(async () => {
      if (!this.options.officialAccount) {
        throw new Error("官方同步服务暂时不可用，请稍后重试。");
      }
      const metadata = await this.metadata();
      // Continue under the identity this device had when it last used official sync.
      const parked = (await this.options.local.state()).parked.find(
        (entry) => entry.config.provider === "official"
      );
      const reg = await this.options.officialAccount.register({
        deviceId:
          metadata.config?.provider !== "official" &&
          parked?.config.provider === "official" &&
          parked.config.deviceId
            ? parked.config.deviceId
            : metadata.deviceId,
        deviceName: input.deviceName,
        platform: "desktop"
      });
      await this.options.credentials.set(reg.syncToken, "official");
      const nextConfig: SyncConfig = {
        schemaVersion: 1,
        provider: "official",
        endpoint: reg.relayUrl,
        spaceId: reg.spaceId,
        deviceId: reg.deviceId,
        deviceName: input.deviceName.trim() || "我的电脑",
        excludedKeys:
          metadata.config?.provider === "official"
            ? metadata.config.excludedKeys
            : [],
        autoSyncOnline:
          input.autoSyncOnline ??
          (metadata.config?.provider === "official"
            ? metadata.config.autoSyncOnline
            : true),
        autoSyncIntervalMinutes: 30
      };
      await moveToSpace(this.options, metadata, nextConfig, reg.deviceId);
      this.options.onConfigChanged?.(nextConfig);
      this.state.issues = [];
      return this.freshStatus();
    });
  }
  async officialRevokeDevice(deviceId: string): Promise<OfficialSyncOverview> {
    if (!this.options.officialAccount) {
      throw new Error("官方同步服务暂时不可用，请稍后重试。");
    }
    await this.options.officialAccount.revokeDevice(deviceId);
    return this.options.officialAccount.overview();
  }
  cancel(): void {
    this.controller?.abort();
  }

  get closed(): boolean {
    return this.closing;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.cancel();
    await Promise.allSettled([this.activeOperation, this.statusRead]);
  }

  async switchSpace(id: string): Promise<SyncStatus> {
    return this.exclusive(async () => {
      const metadata = await this.metadata();
      const { local, credentials } = this.options;
      const { parked } = await local.state();
      const entry = usableSpaces(parked, metadata.config).find(
        (space) => space.id === id
      );
      const saved = entry && (await local.parkedSpace(id));
      if (!entry || !saved)
        throw new Error("这个同步方式需要重新连接，请重新填写连接信息。");
      const provider =
        entry.config.provider === "official" ? "official" : "webdav";
      if (!(await credentials.get(provider)))
        throw new Error("这个同步方式需要重新连接，请重新填写连接信息。");
      const next = await moveToSpace(this.options, metadata, entry.config);
      this.options.onConfigChanged?.(next.config);
      this.state.issues = [];
      this.state.progress = IDLE;
      return this.freshStatus();
    });
  }
  async setAutoSync(enabled: boolean): Promise<SyncStatus> {
    return this.exclusive(async () => {
      const metadata = await this.metadata();
      let { config } = metadata;
      if (!config) throw new Error("请先连接网盘。");
      if (config.provider === "official") {
        config = { ...config, autoSyncOnline: enabled };
        await this.options.metadata.write({ ...metadata, config });
      } else await this.options.local.update({ webdavAutoSync: enabled });
      this.options.onConfigChanged?.(config);
      return this.freshStatus();
    });
  }

  async run(command: SyncCommand): Promise<SyncStatus> {
    if (command.kind !== "resolve" && command.kind !== "resolve-all")
      return this.execute(command);
    const items = command.kind === "resolve" ? [command] : command.items;
    switch (items[0]?.exit.kind) {
      case "skip":
        return this.skip(new Set(items.map(({ key }) => key)));
      case "ignore-device":
        return this.exclusive(async () => {
          await this.metadata();
          const { ignoredDevices } = await this.options.local.state();
          const ids = items.flatMap(({ exit }) =>
            exit.kind === "ignore-device" ? [exit.deviceId] : []
          );
          await this.options.local.update({
            ignoredDevices: [...new Set([...ignoredDevices, ...ids])]
          });
          return this.freshStatus();
        });
      case "update-app":
        return this.status();
      case "retry": {
        // Every run re-reads device records. They are not workspace items.
        const isDevice = ({ key }: { key: string }) =>
          key.startsWith(SYNC_DEVICE_PROBLEM_PREFIX);
        if (items.every(isDevice)) return this.check();
        if (items.some(({ key }) => !key.includes(":") || key.endsWith(":*")))
          return this.execute({ kind: "sync" });
        return this.execute(
          command.kind === "resolve-all"
            ? {
                ...command,
                items: command.items.filter((item) => !isDevice(item))
              }
            : command
        );
      }
      default:
        return this.execute(command);
    }
  }
  /** Leave items out of sync on this device; nothing is deleted anywhere. */
  private skip(keys: ReadonlySet<string>): Promise<SyncStatus> {
    return this.exclusive(async () => {
      const metadata = await this.metadata();
      if (!metadata.config) throw new Error("请先连接网盘。");
      const config = {
        ...metadata.config,
        excludedKeys: [...new Set([...metadata.config.excludedKeys, ...keys])]
      };
      await this.options.metadata.write({
        ...metadata,
        config,
        pendingIssues: metadata.pendingIssues.filter(
          (issue) => !keys.has(issue.key)
        )
      });
      return this.freshStatus();
    });
  }
  async syncAuto(options: SyncAutoOptions = {}): Promise<SyncStatus> {
    // The first sync of a space is always started by the user.
    if (!(await this.metadata()).firstSyncConfirmed) return this.status();
    return this.execute({ kind: "sync" }, options);
  }
  private async execute(
    command: SyncCommand,
    auto?: SyncAutoOptions
  ): Promise<SyncStatus> {
    return this.exclusive(async (signal) => {
      this.state.issues = [];
      let finished = false;
      try {
        await this.metadata();
        await runSync(this.options, this.state, command, signal, auto);
        finished = true;
      } catch (error) {
        this.state.progress = {
          ...this.state.progress,
          phase: signal.aborted ? "cancelled" : "failed",
          ...syncProgressTitle(signal.aborted ? "cancelled" : "syncFailed")
        };
        if (!signal.aborted) throw error;
      } finally {
        const metadata = this.closing
          ? await loadSyncMetadata(this.options)
          : await this.metadata();
        const { issues } = this.state;
        // A run that stopped halfway says nothing about the problems it did not reach.
        const pendingIssues = finished
          ? issues
          : [
              ...issues,
              ...metadata.pendingIssues.filter(
                (issue) => !issues.some(({ key }) => key === issue.key)
              )
            ];
        // Saving rewrites the copy of every work, and a finished run has already saved its problems.
        if (!syncEqual(metadata.pendingIssues, pendingIssues))
          await this.options.metadata.write({ ...metadata, pendingIssues });
      }
      return this.freshStatus();
    }, auto !== undefined);
  }
  async restore(historyId: string): Promise<SyncStatus> {
    return this.exclusive(async (signal) => {
      const metadata = await this.metadata();
      const { local, runtime, workspace } = this.options;
      const older = metadata.history.find((value) => value.id === historyId);
      const item = older?.item ?? (await local.version(historyId));
      if (!item) throw new Error("该记录没有可恢复的作品内容。");
      const key = syncKey(item);
      const current =
        (await workspace.list()).items.find(
          (entry) => syncKey(entry) === key
        ) ?? null;
      await workspace.validate(item);
      signal.throwIfAborted();
      if (current)
        await local.keep(
          {
            id: runtime.id(),
            key,
            title: current.title,
            at: runtime.now(),
            reason: "before-restore"
          },
          current
        );
      await workspace.apply(key, current, item);
      this.state.progress = {
        ...IDLE,
        ...syncProgressTitle("restored")
      };
      return this.freshStatus();
    });
  }
}

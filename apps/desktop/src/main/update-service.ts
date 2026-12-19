import { app, net } from "electron";
import {
  autoUpdater as nativeAutoUpdater,
  type ProgressInfo
} from "electron-updater";
import type { Sparkle } from "electron-release-kit/main";
import {
  UPDATE_MANIFEST_URL,
  UpdateManifestSchema,
  UpdateStateSchema,
  type UpdateManifest,
  type UpdateState
} from "@deepwrite/contracts";
import { compareVersions } from "./update-version";
import { createUpdateServiceUpdater } from "./arch-package-updater";
import {
  takeUpdateInstallMarker,
  writeUpdateInstallMarker
} from "./update-install-marker";

const autoUpdater = createUpdateServiceUpdater(nativeAutoUpdater);

type UpdateStateListener = (state: UpdateState) => void;

export interface UpdateServiceOptions {
  /** Where the version being installed is recorded across the restart. */
  installMarkerPath: string;
  /** Resolves false when the user would rather not install yet. */
  confirmInstall(): Promise<boolean>;
  /**
   * macOS only: Sparkle then owns download, verification and install, and
   * electron-updater is never driven. Absent on Windows and Linux.
   */
  sparkle?: Sparkle;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : "检查更新时发生未知错误";
}

export class UpdateService {
  private state: UpdateState;
  private manifest: UpdateManifest | undefined;
  private readonly listeners = new Set<UpdateStateListener>();
  private checkPromise: Promise<UpdateState> | undefined;
  private downloadPromise: Promise<UpdateState> | undefined;
  private confirmingInstall = false;
  private readonly closeController = new AbortController();
  private cancellationToken: NonNullable<
    Awaited<ReturnType<typeof autoUpdater.checkForUpdates>>
  >["cancellationToken"];

  constructor(
    private readonly requestInstall: () => void,
    private readonly options: UpdateServiceOptions
  ) {
    this.state = UpdateStateSchema.parse({
      status: "idle",
      currentVersion: app.getVersion(),
      releaseNotes: [],
      mandatory: false,
      canDownload: false,
      canInstall: false
    });
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.on("download-progress", (progress: ProgressInfo) => {
      this.patchState({
        status: "downloading",
        percent: Math.max(0, Math.min(100, progress.percent)),
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
        canDownload: false,
        canInstall: false
      });
    });
    autoUpdater.on("update-downloaded", () => {
      this.patchState({
        status: "downloaded",
        percent: 100,
        canDownload: false,
        canInstall: true,
        message: "新版本已经下载完成，可以重启安装。"
      });
    });
    autoUpdater.on("error", (error: Error) => {
      const canRetryInstall =
        this.state.status === "downloaded" ||
        this.state.status === "installing";
      this.patchState({
        status: "error",
        canDownload: !canRetryInstall && Boolean(this.manifest),
        canInstall: canRetryInstall,
        message: errorMessage(error)
      });
    });
    if (options.sparkle) this.bindSparkleEvents(options.sparkle);
  }

  getState(): UpdateState {
    return UpdateStateSchema.parse(this.state);
  }

  subscribe(listener: UpdateStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  check(): Promise<UpdateState> {
    if (this.closeController.signal.aborted)
      return Promise.resolve(this.getState());
    if (this.checkPromise) return this.checkPromise;
    this.checkPromise = this.performCheck().finally(() => {
      this.checkPromise = undefined;
    });
    return this.checkPromise;
  }

  private async performCheck(): Promise<UpdateState> {
    this.replaceState({
      status: "checking",
      currentVersion: app.getVersion(),
      releaseNotes: [],
      mandatory: false,
      canDownload: false,
      canInstall: false,
      message: "正在连接更新服务器…"
    });
    try {
      const response = await net.fetch(UPDATE_MANIFEST_URL, {
        cache: "no-store",
        signal: AbortSignal.any([
          this.closeController.signal,
          AbortSignal.timeout(15_000)
        ])
      });
      if (!response.ok) {
        throw new Error(`更新清单请求失败（HTTP ${response.status}）`);
      }
      const manifest = UpdateManifestSchema.parse(await response.json());
      this.manifest = undefined;
      if (
        !manifest.enabled ||
        compareVersions(manifest.version, app.getVersion()) <= 0
      ) {
        return this.replaceState({
          status: "not-available",
          currentVersion: app.getVersion(),
          latestVersion: manifest.version,
          title: manifest.title,
          releaseNotes: manifest.releaseNotes,
          mandatory: false,
          releasePage: manifest.releasePage,
          canDownload: false,
          canInstall: false,
          message: "当前已是最新版本。"
        });
      }

      const mandatory =
        manifest.mandatory ||
        Boolean(
          manifest.minimumSupportedVersion &&
          compareVersions(app.getVersion(), manifest.minimumSupportedVersion) <
            0
        );
      this.manifest = manifest;
      const availableState = {
        status: "available" as const,
        currentVersion: app.getVersion(),
        latestVersion: manifest.version,
        title: manifest.title,
        releaseNotes: manifest.releaseNotes,
        mandatory,
        releasePage: manifest.releasePage,
        canDownload: app.isPackaged,
        canInstall: false,
        message: app.isPackaged
          ? "发现新版本，可以开始后台下载。"
          : "开发模式只能检查更新，请使用安装后的测试包验证下载和安装。"
      };
      if (this.options.sparkle) {
        // macOS: Sparkle downloads, verifies and installs, because Squirrel.Mac
        // cannot install these builds. A build whose Sparkle failed to start
        // offers the release page instead of falling back to electron-updater.
        const packaged = app.isPackaged;
        const usable = packaged && this.options.sparkle.available;
        return this.replaceState({
          ...availableState,
          ...(!packaged ? { status: "unsupported" as const } : {}),
          canDownload: usable,
          message: !packaged
            ? availableState.message
            : usable
              ? "发现新版本，点击下载后将在应用内下载并显示进度。"
              : "此版本无法在应用内安装更新，请前往发布页手动下载。"
        });
      }
      if (!app.isPackaged) {
        return this.replaceState({ ...availableState, status: "unsupported" });
      }

      // Historical 1.6.3xx builds preceded 1.6.4. Permit that upgrade when
      // the native updater considers the accepted version numerically older.
      autoUpdater.allowDowngrade =
        autoUpdater.currentVersion.compare(manifest.version) > 0;
      autoUpdater.setFeedURL({
        provider: "generic",
        url: manifest.feedUrl,
        ...(process.platform === "win32" && process.arch === "arm64"
          ? { channel: "latest-arm64" }
          : {})
      });
      this.closeController.signal.throwIfAborted();
      const result = await autoUpdater.checkForUpdates();
      this.closeController.signal.throwIfAborted();
      if (!result?.updateInfo) {
        throw new Error("更新源没有返回可用的更新信息。");
      }
      if (result.updateInfo.version !== manifest.version) {
        throw new Error(
          `update.json 版本 ${manifest.version} 与 Release 更新清单版本 ${result.updateInfo.version} 不一致。`
        );
      }
      if (!result.isUpdateAvailable) {
        throw new Error("更新器未能准备可下载的更新，请稍后重试。");
      }
      this.cancellationToken = result.cancellationToken;
      return this.replaceState(availableState);
    } catch (error: unknown) {
      return this.replaceState({
        status: "error",
        currentVersion: app.getVersion(),
        releaseNotes: [],
        mandatory: false,
        canDownload: false,
        canInstall: false,
        message: errorMessage(error)
      });
    }
  }

  download(): Promise<UpdateState> {
    if (this.closeController.signal.aborted)
      return Promise.resolve(this.getState());
    if (this.downloadPromise) return this.downloadPromise;
    this.downloadPromise = this.performDownload().finally(() => {
      this.downloadPromise = undefined;
    });
    return this.downloadPromise;
  }

  private async performDownload(): Promise<UpdateState> {
    if (!app.isPackaged) throw new Error("开发模式不能下载安装包。");
    if (!this.manifest || !this.state.canDownload) {
      throw new Error("请先检查更新，再开始下载。");
    }
    if (this.options.sparkle) {
      // Custom driver: start a Sparkle session; the found handler answers
      // automatically to begin the download, progress is rendered in the
      // in-app update dialog and no Sparkle native window ever appears.
      if (!this.options.sparkle.checkForUpdates()) {
        throw new Error("正在处理上一次更新检查，请稍后再试。");
      }
      return this.patchState({
        status: "downloading",
        percent: undefined,
        transferred: undefined,
        total: undefined,
        bytesPerSecond: undefined,
        canDownload: false,
        canInstall: false,
        message: "正在连接更新源并下载新版本…"
      });
    }
    this.patchState({
      status: "downloading",
      percent: 0,
      transferred: 0,
      total: undefined,
      bytesPerSecond: 0,
      canDownload: false,
      canInstall: false,
      message: "正在后台下载新版本…"
    });
    try {
      await autoUpdater.downloadUpdate(this.cancellationToken);
      return this.getState();
    } catch (error: unknown) {
      return this.patchState({
        status: "error",
        canDownload: true,
        canInstall: false,
        message: errorMessage(error)
      });
    }
  }

  async close(): Promise<void> {
    this.closeController.abort();
    this.cancellationToken?.cancel();
    await Promise.allSettled([this.checkPromise, this.downloadPromise]);
  }

  /**
   * Undefined unless the previous start handed over to an installer that left
   * an older version behind, which the installer itself may report as success.
   */
  takeFailedInstall(): string | undefined {
    const expected = takeUpdateInstallMarker(this.options.installMarkerPath);
    if (!expected || compareVersions(app.getVersion(), expected) >= 0) {
      return undefined;
    }
    this.patchState({
      status: "error",
      currentVersion: app.getVersion(),
      latestVersion: expected,
      canDownload: false,
      canInstall: false,
      message: `上次更新到 v${expected} 没有成功，当前仍是 v${app.getVersion()}。请关闭 Claude Code、Codex 等外部智能体客户端后重新检查更新。`
    });
    return expected;
  }

  /**
   * Sparkle only: the app declined to quit, typically because a save was
   * cancelled. The downloaded update still installs when the app next quits,
   * so the user may also start again from here.
   */
  sparkleInstallCancelled(): void {
    if (!this.options.sparkle || this.state.status !== "installing") return;
    // No installer will start now.
    this.discardInstallMarker();
    this.patchState({
      status: "available",
      percent: undefined,
      canDownload: true,
      canInstall: false,
      message: "已取消本次安装。新版本已经下载，下次退出应用时会自动安装。"
    });
  }

  /**
   * macOS only: map the events of the Sparkle custom driver onto the update
   * state.
   */
  private bindSparkleEvents(sparkle: Sparkle): void {
    // Custom driver: Sparkle shows no native window when an update is found.
    // If the user already started a download (status=downloading), answer the
    // pending question right away to begin it; otherwise (e.g. Sparkle's
    // automatic check at startup) hold the question off, so an unclaimed
    // acceptance cannot block the next user-initiated download session.
    sparkle.on("found", (event) => {
      if (this.state.status === "downloading") {
        // installing: the previous install did not finish before the app
        // quit. Accepting here would resume the install and quit at once, so
        // it must not double as "start download"; surface the update as ready
        // and wait for the user to click "restart and install".
        if (event.stage === "installing") {
          this.patchState({
            status: "downloaded",
            percent: 100,
            latestVersion: event.version,
            canDownload: false,
            canInstall: true,
            message: "新版本已就绪，可以安装并重启。"
          });
          return;
        }
        sparkle.acceptUpdate();
        this.patchState({
          status: "downloading",
          percent: undefined,
          transferred: undefined,
          total: undefined,
          bytesPerSecond: undefined,
          canDownload: false,
          canInstall: false,
          message: "已找到新版本，正在下载…"
        });
        return;
      }
      sparkle.cancelUpdate();
      this.patchState({
        status: "available",
        latestVersion: event.version,
        canDownload: app.isPackaged && sparkle.available,
        canInstall: false,
        message: app.isPackaged
          ? "发现新版本，可以开始下载。"
          : "开发模式只能检查更新。"
      });
    });
    sparkle.on("download-progress", (event) => {
      if (this.state.status !== "downloading") return;
      this.patchState({
        status: "downloading",
        percent: Math.max(0, Math.min(100, event.percent)),
        transferred: event.receivedBytes,
        total: event.expectedBytes || undefined,
        canDownload: false,
        canInstall: false
      });
    });
    // After the download Sparkle moves on to extraction (reported as
    // extraction-progress by the custom driver). Pin the bar at 100% to
    // signal only the phase change, instead of jumping backwards.
    sparkle.on("extraction-progress", () => {
      if (this.state.status !== "downloading") return;
      this.patchState({
        status: "downloading",
        percent: 100,
        canDownload: false,
        canInstall: false,
        message: "正在解压更新包…"
      });
    });
    // update.json already announced this update, but Sparkle's feed does not
    // list it yet (the feed reaches the server a moment after update.json).
    // Do not claim the app is up to date: keep the announcement and let the
    // user try again.
    sparkle.on("not-found", () => {
      this.patchState({
        status: "available",
        percent: undefined,
        canDownload: Boolean(this.manifest),
        canInstall: false,
        message: "更新还没准备好，请稍后再试。"
      });
    });
    sparkle.on("downloaded", () => {
      this.patchState({
        status: "downloading",
        percent: 100,
        canDownload: false,
        canInstall: false,
        message: "新版本已下载，正在校验签名并解压…"
      });
    });
    // Custom driver: signature verification and extraction are done; wait for
    // the user to click "install and restart" (the install command becomes
    // acceptUpdate()).
    sparkle.on("ready-to-install", (event) => {
      this.patchState({
        status: "downloaded",
        percent: 100,
        latestVersion: event.version || this.state.latestVersion,
        canDownload: false,
        canInstall: true,
        message: "新版本已就绪，可以安装并重启。"
      });
    });
    // Synchronous bookkeeping only: Sparkle terminates the app right after.
    sparkle.on("will-install", (event) => {
      this.recordInstall(event.version);
      this.patchState({
        status: "installing",
        canDownload: false,
        canInstall: false,
        message: "正在安全退出并准备安装，请稍候…"
      });
    });
    sparkle.on("cycle-finished", (event) => {
      // Only the app's own live session matters here. Sparkle also ends the
      // cycle with an error after not-found, and an outcome the app has
      // already rendered (nothing in the feed, a declined quit) must not be
      // overwritten by it.
      if (
        !["downloading", "downloaded", "installing"].includes(this.state.status)
      )
        return;
      if (event.message) {
        if (this.state.status === "installing") {
          // will-install ran but the installer failed to take over, so the
          // app stays open and the failure is handled right here.
          this.discardInstallMarker();
        }
        this.patchState({
          status: "error",
          canDownload: true,
          canInstall: false,
          message: event.signature
            ? `更新包未通过签名校验，已拒绝安装。${event.message}`
            : event.message
        });
        return;
      }
      if (this.state.status === "installing") return;
      // The session was deferred or closed; nothing was installed, so
      // return to the downloadable state.
      this.patchState({
        status: "available",
        percent: undefined,
        canDownload: true,
        canInstall: false,
        message: "发现新版本，可以开始下载。"
      });
    });
  }

  async install(): Promise<void> {
    if (this.options.sparkle) {
      // Custom driver: the dialog's "install and restart" button lands here
      // and answers the deferred ready-to-install question; the will-install
      // event then takes over the installing state.
      if (this.state.status !== "downloaded") {
        throw new Error("更新尚未下载完成。");
      }
      if (!this.options.sparkle.acceptUpdate()) {
        throw new Error("当前没有待安装的更新，请重新检查更新。");
      }
      return;
    }
    if (this.state.status !== "downloaded") {
      throw new Error("更新尚未下载完成。");
    }
    if (this.confirmingInstall) return;
    this.confirmingInstall = true;
    try {
      if (!(await this.options.confirmInstall())) return;
    } finally {
      this.confirmingInstall = false;
    }
    if (this.state.status !== "downloaded") return;
    this.patchState({
      status: "installing",
      canDownload: false,
      canInstall: false,
      message: "正在安全退出并准备安装，请稍候…"
    });
    try {
      this.requestInstall();
    } catch (error: unknown) {
      this.patchState({
        status: "error",
        canDownload: false,
        canInstall: true,
        message: errorMessage(error)
      });
      throw error;
    }
  }

  /** Written just before the installer starts; the next app start reads it. */
  private recordInstall(version: string): void {
    try {
      writeUpdateInstallMarker(this.options.installMarkerPath, version);
    } catch {
      console.warn("DeepWrite could not record the update being installed.");
    }
  }

  /**
   * Sparkle only: the install was called off or failed while the app is still
   * running, so the failure is already known and the marker would only read
   * as news of it at the next launch.
   */
  private discardInstallMarker(): void {
    try {
      takeUpdateInstallMarker(this.options.installMarkerPath);
    } catch {
      // A missing marker is fine.
    }
  }

  quitAndInstall(): void {
    if (this.options.sparkle) return;
    if (this.state.latestVersion) {
      this.recordInstall(this.state.latestVersion);
    }
    autoUpdater.quitAndInstall(false, true);
  }

  private replaceState(state: UpdateState): UpdateState {
    this.state = UpdateStateSchema.parse(state);
    this.emit();
    return this.getState();
  }

  private patchState(patch: Partial<UpdateState>): UpdateState {
    this.state = UpdateStateSchema.parse({ ...this.state, ...patch });
    this.emit();
    return this.getState();
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) listener(snapshot);
  }
}

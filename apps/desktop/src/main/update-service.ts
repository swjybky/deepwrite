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
    const sparkle = options.sparkle;
    if (sparkle) {
      // custom 驱动：发现更新时 Sparkle 不弹原生窗口。用户已点过“下载”时
      // （status=downloading）立即应答安装以开始下载；其余情况（如 Sparkle
      // 启动时的自动检查）暂缓该询问，避免无人认领的应答块阻塞下一次
      // 用户主动发起的下载会话。
      sparkle.on("found", (event) => {
        if (this.state.status === "downloading") {
          // installing：上次安装在应用退出前没完成。此时应答“安装”会立即继续安装并
          // 退出应用，不能当作“开始下载”自动应答，改成已就绪状态等用户点“重启并安装”。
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
      // 下载结束后 Sparkle 转入解压（custom 驱动以 extraction-progress 报告）。
      // 进度条停在满格，仅提示阶段变化，避免进度条回跳。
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
      sparkle.on("not-found", () => {
        this.replaceState({
          status: "not-available",
          currentVersion: app.getVersion(),
          releaseNotes: [],
          mandatory: false,
          canDownload: false,
          canInstall: false,
          message: "当前已是最新版本。"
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
      // custom 驱动：验签解压完成，等用户点“安装并重启”（install 命令转 acceptUpdate）。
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
        if (this.state.status === "installing") return;
        if (event.message) {
          this.patchState({
            status: "error",
            canDownload: true,
            canInstall: false,
            message: event.signature
              ? `更新包未通过签名校验，已拒绝安装。${event.message}`
              : event.message
          });
        } else if (["downloading", "downloaded"].includes(this.state.status)) {
          // 会话被暂缓或关闭；没有安装任何东西，回到可下载状态。
          this.patchState({
            status: "available",
            percent: undefined,
            canDownload: true,
            canInstall: false,
            message: "发现新版本，可以开始下载。"
          });
        }
      });
    }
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
      // 演练覆盖：本地升级演练通过该环境变量把清单指向本地服务器，正式环境未设置时走生产地址。
      const manifestUrl =
        process.env.DEEPWRITE_UPDATE_MANIFEST_URL || UPDATE_MANIFEST_URL;
      const response = await net.fetch(manifestUrl, {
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
      // custom 驱动：发起 Sparkle 会话，found 事件到达后自动应答开始下载，
      // 进度在版本更新弹窗内呈现，全程无 Sparkle 原生窗口。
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
    try {
      // No installer will start now: drop the marker that would read as a
      // failed update at the next launch.
      takeUpdateInstallMarker(this.options.installMarkerPath);
    } catch {
      // A missing marker is fine.
    }
    this.patchState({
      status: "available",
      percent: undefined,
      canDownload: true,
      canInstall: false,
      message: "已取消本次安装。新版本已经下载，下次退出应用时会自动安装。"
    });
  }

  async install(): Promise<void> {
    if (this.options.sparkle) {
      // custom 驱动：弹窗内“安装并重启”按钮直达这里，应答暂存的
      // ready-to-install 询问；随后 will-install 事件接管 installing 状态。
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

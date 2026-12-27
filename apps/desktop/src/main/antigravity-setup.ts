import {
  AntigravityAccountVerificationResultSchema,
  AntigravityCatalogResultSchema,
  createAntigravityProcessEnvironment,
  AntigravitySetupStateSchema,
  type AntigravityAccountRecord,
  type AntigravityAccountVerificationResult,
  type AntigravityApi,
  type AntigravityCatalogRecord,
  type AntigravityFailureReason,
  type AntigravitySetupState,
  type AntigravityStatus,
  type AntigravityUsageResult,
  type ExternalAgentSelection
} from "@deepwrite/contracts";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  AntigravityAccounts,
  discardStage,
  prepareAccount,
  seedRefreshToken,
  type AccountPaths
} from "./antigravity-accounts";
import {
  antigravityInternalCommand,
  prepareAntigravityLaunch,
  prepareLocalAgentDirectories,
  resolveAntigravityProxy,
  type AntigravityUtilityRequest
} from "./antigravity";
import {
  compareAntigravityVersions,
  probeAntigravityExecutable,
  resolveAntigravityExecutable,
  type AntigravityDetection
} from "./antigravity-executable";
import {
  AntigravityInstaller,
  type AntigravityInstallOptions
} from "./antigravity-install";
import { AntigravityLogin } from "./antigravity-login";
import { queryAntigravityUsage } from "./antigravity-usage";
import { UtilityCommandTimeoutError } from "./supervisor";

type Catalog = AntigravityCatalogRecord;
type Account = AntigravityAccountRecord;
type CatalogMode = Parameters<AntigravityApi["catalog"]>[0]["mode"];
type InstallerOptions = Omit<
  AntigravityInstallOptions,
  "changed" | "busy" | "resolveProxy" | "useSystemProxy"
>;

type SetupOptions = InstallerOptions & {
  request: AntigravityUtilityRequest;
  resolveProxy?: () => Promise<string | undefined>;
  discover?: () => Promise<AntigravityDetection>;
  queryUsage?: (
    executable: string,
    proxyUrl?: string
  ) => Promise<AntigravityUsageResult>;
  hasRun: () => boolean;
  changed: (state: AntigravitySetupState) => void;
  loginProcess?: Omit<
    ConstructorParameters<typeof AntigravityLogin>[0],
    "changed"
  >;
};
const execute = promisify(execFile);

function isTransientCatalogFailure(
  reason: AntigravityFailureReason | undefined
): boolean {
  return reason === "network" || reason === "timeout";
}

const messages = {
  isolation_unsupported:
    "请升级 Antigravity CLI 至 1.5.16 或更高版本后再使用独立账号。",
  invalid_token: "无法验证 Refresh Token，请检查令牌或重新登录。",
  account_network: "验证失败，请检查网络或代理。",
  disabled:
    "Antigravity 已关闭。请到「设置 → 外部提供商 → Antigravity」打开，或改选其他模型。",
  busy: "请等待当前 Antigravity 操作完成后重试。",
  model_unavailable:
    "所选 Antigravity 模型或思考等级不可用，请刷新模型列表后重选。",
  executable_unavailable: "Antigravity 程序不可用，请在设置中重新检测或安装。"
};
export class AntigravitySetupError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason]);
  }
}

export class AntigravitySetup {
  private readonly installer: AntigravityInstaller;
  private readonly login: AntigravityLogin;
  private readonly accounts: AntigravityAccounts;
  private changing = false;
  private readonly now: () => number;
  private loading: Promise<void> | undefined;
  private loaded = false;
  private isEnabled = false;
  private systemProxyEnabled = true;
  private executable: AntigravityDetection | undefined;
  private detecting: Promise<void> | undefined;
  private savedCatalog: Catalog | undefined;
  private autoAttempted = false;
  private lastRefreshError: AntigravitySetupState["catalog"]["lastRefreshError"];
  private modelMissing = false;
  private refreshing: Promise<void> | undefined;
  private pendingAutoCatalog = false;
  private prefetchGeneration = 0;
  private prefetching:
    | {
        accountId: string;
        generation: number;
        adopted: boolean;
        promise: Promise<void>;
      }
    | undefined;
  private fetchingUsage: Promise<AntigravityUsageResult> | undefined;
  private get account() {
    return this.accounts.record;
  }
  private get supportsAccounts() {
    const executable = this.readyExecutable();
    return Boolean(
      executable &&
      compareAntigravityVersions(executable.version, "1.5.16") >= 0
    );
  }
  private get isolatedAccount() {
    return this.accounts.activeId === "system"
      ? undefined
      : this.accounts.active;
  }
  private accountWrites = Promise.resolve();
  private verifying = false;
  private installing = false;
  private startingRuns = 0;
  private publishedRunActive = false;

  constructor(private readonly options: SetupOptions) {
    this.accounts = new AntigravityAccounts(options.userDataPath);
    this.now = options.now ?? Date.now;
    this.installer = new AntigravityInstaller({
      ...options,
      resolveProxy: () => this.resolveProxy(),
      useSystemProxy: () => this.useSystemProxy,
      changed: () => this.publish(),
      busy: () =>
        this.changing ||
        this.runActive ||
        this.login.active ||
        Boolean(this.refreshing || this.verifying || this.detecting)
    });
    this.login = new AntigravityLogin({
      ...options.loginProcess,
      changed: () => this.publish()
    });
  }

  get enabled() {
    return this.isEnabled;
  }
  get useSystemProxy() {
    return this.systemProxyEnabled;
  }
  setUseSystemProxy(enabled: boolean) {
    this.systemProxyEnabled = enabled;
  }
  async resolveProxy(): Promise<string | undefined> {
    if (!this.systemProxyEnabled) return undefined;
    return (this.options.resolveProxy ?? resolveAntigravityProxy)();
  }
  private get runActive() {
    return this.startingRuns > 0 || this.options.hasRun();
  }
  private timestamp() {
    return new Date(this.now()).toISOString();
  }

  setEnabled(enabled: boolean) {
    if (this.isEnabled === enabled) return;
    this.isEnabled = enabled;
    if (enabled) {
      void this.detect().catch(() => undefined);
    } else {
      this.detecting = undefined;
      this.pendingAutoCatalog = false;
      this.invalidatePrefetch();
      this.executable = undefined;
      this.fetchingUsage = undefined;
      void this.shutdown();
      void this.releaseProcesses();
      this.publish();
    }
  }

  /**
   * Idle processes keep the account and program they started with, and on
   * Windows a running program cannot be replaced.
   */
  private async releaseProcesses() {
    try {
      await this.options.request(
        "agent",
        antigravityInternalCommand("agent.antigravity_release", {}),
        10_000
      );
    } catch (error) {
      console.warn("Could not release idle Antigravity processes", error);
    }
  }

  async shutdown() {
    await Promise.all([this.login.cancel(), this.installer.cancelDownload()]);
  }

  requireEnabled(): void {
    if (!this.enabled) throw new AntigravitySetupError("disabled");
  }

  private async load() {
    this.loading ??= (async () => {
      const [catalog] = await Promise.all([
        this.accounts.load(),
        this.installer.restore()
      ]);
      this.savedCatalog = catalog;
      this.loaded = true;
    })();
    await this.loading;
  }

  private catalogNotice(): AntigravitySetupState["catalog"]["notice"] {
    const saved = this.savedCatalog;
    if (!saved) return undefined;
    if (this.modelMissing) return "model_missing";
    if (
      this.account.lastLoginAt &&
      Date.parse(this.account.lastLoginAt) > Date.parse(saved.fetchedAt)
    )
      return "relogin";
    if (
      this.executable &&
      this.executable.state !== "missing" &&
      this.executable.fingerprint !== saved.executable.fingerprint
    )
      return "version_changed";
    return undefined;
  }

  private snapshot(): AntigravitySetupState {
    const detected = this.executable;
    const executable: AntigravitySetupState["executable"] = this.detecting
      ? { state: "checking" }
      : detected && detected.state !== "missing"
        ? {
            state: detected.state,
            source: detected.source,
            version: detected.version,
            supportsLogin: detected.supportsLogin
          }
        : { state: detected?.state ?? "unknown" };
    const notice = this.catalogNotice();
    const accountState: AntigravitySetupState["account"]["state"] =
      this.verifying || this.login.state?.phase === "verifying"
        ? "checking"
        : executable.state === "missing" || executable.state === "too_old"
          ? "unsupported"
          : this.account.state;
    const { email: accountEmail, ...accountRest } = this.account;
    return AntigravitySetupStateSchema.parse({
      enabled: this.enabled,
      platformSupported: this.installer.platformSupported,
      executable,
      install: this.installer.state,
      accounts: {
        profiles: this.accounts.profiles,
        activeId: this.accounts.activeId,
        supported: this.supportsAccounts,
        changing: this.changing
      },
      account: {
        ...accountRest,
        state: accountState,
        ...(accountState === "signed_in" && accountEmail
          ? { email: accountEmail }
          : {})
      },
      catalog: {
        models: this.savedCatalog?.models ?? [],
        ...(this.savedCatalog
          ? { fetchedAt: this.savedCatalog.fetchedAt }
          : {}),
        fetching: Boolean(this.refreshing),
        autoAttempted: this.autoAttempted,
        ...(notice ? { notice } : {}),
        ...(this.lastRefreshError
          ? { lastRefreshError: this.lastRefreshError }
          : {})
      },
      loginActive: this.login.active,
      ...(this.login.state ? { login: this.login.state } : {}),
      runActive: this.runActive
    });
  }

  private publish() {
    if (!this.loaded) return;
    const state = this.snapshot();
    this.publishedRunActive = state.runActive;
    this.options.changed(state);
  }

  async setupState() {
    await this.load();
    return this.snapshot();
  }

  async detect() {
    this.requireEnabled();
    if (this.changing || this.login.active || this.installing)
      throw new AntigravitySetupError("busy");
    await this.detectExecutable();
    return this.snapshot();
  }

  private detectExecutable() {
    if (this.detecting) return this.detecting;
    const detect = this.load()
      .then(async () => {
        if (!this.enabled || this.detecting !== detect) return;
        this.publish();
        const result = await Promise.resolve()
          .then(
            () =>
              this.options.discover?.() ??
              resolveAntigravityExecutable(
                this.options.userDataPath,
                this.options,
                this.options.probe ??
                  probeAntigravityExecutable(this.options.env, {
                    platform: this.options.platform,
                    resolveProxy: () => this.resolveProxy(),
                    useSystemProxy: () => this.useSystemProxy
                  })
              )
          )
          .catch(() => ({ state: "missing" as const }));
        if (this.detecting !== detect) return;
        if (result.state === "ready" && result.source === "local")
          await this.installer.useLocal();
        if (this.detecting === detect) this.executable = result;
      })
      .finally(() => {
        if (this.detecting === detect) {
          this.detecting = undefined;
          this.publish();
          if (this.pendingAutoCatalog) {
            this.pendingAutoCatalog = false;
            if (this.enabled && this.canAutoCatalog())
              void this.catalog("auto").catch(() => undefined);
          }
        }
      });
    this.detecting = detect;
    return detect;
  }

  private get usesLocalExecutable() {
    return this.readyExecutable()?.source === "local";
  }

  private readyExecutable() {
    return this.executable?.state === "ready" ? this.executable : undefined;
  }

  private async launch(executable: string, paths = this.isolatedAccount) {
    if (paths && !this.supportsAccounts)
      throw new AntigravitySetupError("isolation_unsupported");
    const launch = await prepareAntigravityLaunch(
      this.options.request,
      executable,
      () => this.resolveProxy(),
      this.useSystemProxy
    );
    return paths ? { ...launch, ...(await prepareAccount(paths)) } : launch;
  }

  private async queryAgent(
    executable: string,
    type: "agent.antigravity_catalog" | "agent.antigravity_verify_account",
    paths = this.isolatedAccount
  ) {
    const launch = await this.launch(executable, paths);
    this.requireEnabled();
    const result = await this.options.request(
      "agent",
      antigravityInternalCommand(type, launch),
      type === "agent.antigravity_catalog" ? 110_000 : 80_000
    );
    if (result.status !== "accepted")
      throw new Error("Antigravity Utility request failed.");
    return result.payload;
  }

  private queryFailure(error: unknown): AntigravityFailureReason {
    return error instanceof UtilityCommandTimeoutError
      ? "timeout"
      : "acp_error";
  }

  private saveAccount(
    state: Account["state"],
    options: {
      lastVerifiedAt?: string;
      lastLoginAt?: string;
      email?: string | null;
    } = {}
  ) {
    const id = this.accounts.activeId;
    const saved = this.accountWrites.then(async () => {
      if (this.accounts.activeId !== id) return;
      const { email: previousEmail, ...rest } = this.account;
      const nextEmail =
        options.email === undefined || (id !== "system" && !options.email)
          ? previousEmail
          : (options.email ?? undefined);
      const account: Account = {
        ...rest,
        state,
        ...(options.lastVerifiedAt
          ? { lastVerifiedAt: options.lastVerifiedAt }
          : {}),
        ...(options.lastLoginAt ? { lastLoginAt: options.lastLoginAt } : {}),
        ...(nextEmail ? { email: nextEmail } : {})
      };
      await this.accounts.save(account);
      // A request started before login or verification used the old credentials.
      if (options.lastVerifiedAt) this.fetchingUsage = undefined;
    });
    this.accountWrites = saved.catch(() => undefined);
    return saved;
  }

  private async verify(
    executable: string,
    paths = this.isolatedAccount
  ): Promise<AntigravityAccountVerificationResult> {
    try {
      return AntigravityAccountVerificationResultSchema.parse(
        await this.queryAgent(
          executable,
          "agent.antigravity_verify_account",
          paths
        )
      );
    } catch (error) {
      return { state: "failed", reason: this.queryFailure(error) };
    }
  }

  async verifyAccount() {
    this.requireEnabled();
    await this.load();
    await this.detecting;
    this.requireEnabled();
    if (
      this.changing ||
      this.login.active ||
      this.verifying ||
      this.installing ||
      this.refreshing
    )
      throw new AntigravitySetupError("busy");
    const executable = this.readyExecutable();
    if (!executable) return this.snapshot();
    this.invalidatePrefetch();
    this.verifying = true;
    this.publish();
    try {
      const result = await this.verify(executable.path);
      if (this.enabled) {
        if (result.state === "verified") {
          await this.saveAccount("signed_in", {
            lastVerifiedAt: this.timestamp(),
            email: result.email ?? null
          });
        } else if (result.reason === "sign_in_required") {
          await this.saveAccount("signed_out", {
            lastVerifiedAt: this.timestamp(),
            email: null
          });
        } else {
          await this.saveAccount(
            result.reason === "timeout" || result.reason === "network"
              ? "unreachable"
              : "unknown"
          );
        }
      }
    } finally {
      this.verifying = false;
      this.publish();
    }
    return this.snapshot();
  }

  private canAutoCatalog(): boolean {
    return (
      !this.savedCatalog &&
      (!this.autoAttempted ||
        isTransientCatalogFailure(this.lastRefreshError?.reason))
    );
  }

  async catalog(mode: CatalogMode) {
    await this.load();
    if (mode === "read" || !this.enabled) return this.snapshot();
    if (mode === "auto" && this.savedCatalog) return this.snapshot();
    if (mode === "auto" && this.detecting) {
      if (this.canAutoCatalog()) this.pendingAutoCatalog = true;
      return this.snapshot();
    }
    await this.detecting;
    if (!this.enabled) return this.snapshot();
    if (this.refreshing) {
      await this.refreshing;
      return this.snapshot();
    }
    if (
      mode === "auto" &&
      this.prefetching &&
      this.prefetching.accountId === this.accounts.activeId
    ) {
      this.prefetching.adopted = true;
      await this.prefetching.promise;
      return this.snapshot();
    }
    if (mode === "auto" && !this.canAutoCatalog()) return this.snapshot();
    if (
      this.changing ||
      this.login.active ||
      this.installing ||
      this.verifying
    ) {
      if (mode === "auto") return this.snapshot();
      throw new AntigravitySetupError("busy");
    }
    const executable = this.readyExecutable();
    if (!executable) {
      if (mode === "refresh") {
        this.lastRefreshError = {
          reason: "spawn_failed",
          at: this.timestamp()
        };
        this.publish();
      }
      return this.snapshot();
    }
    this.invalidatePrefetch();
    if (mode === "auto") this.autoAttempted = true;
    this.refreshing = this.refresh(executable).finally(() => {
      this.refreshing = undefined;
      this.publish();
    });
    this.publish();
    await this.refreshing;
    return this.snapshot();
  }

  private invalidatePrefetch() {
    this.prefetchGeneration += 1;
    this.prefetching = undefined;
  }

  private startAccountPrefetch() {
    if (
      !this.enabled ||
      !this.isolatedAccount ||
      this.savedCatalog ||
      this.refreshing ||
      this.changing ||
      this.login.active ||
      this.verifying ||
      this.installing ||
      this.detecting
    )
      return;
    const executable = this.readyExecutable();
    if (!executable) return;
    const accountId = this.accounts.activeId;
    const paths = this.isolatedAccount;
    const generation = ++this.prefetchGeneration;
    const task: NonNullable<AntigravitySetup["prefetching"]> = {
      accountId,
      generation,
      adopted: false,
      promise: Promise.resolve()
    };
    const isCurrent = () =>
      this.enabled &&
      this.prefetchGeneration === generation &&
      this.accounts.activeId === accountId &&
      !this.changing &&
      !this.login.active &&
      !this.verifying &&
      !this.installing;

    task.promise = (async () => {
      const fail = (reason: AntigravityFailureReason) => {
        if (!task.adopted || !isCurrent()) return;
        this.autoAttempted = true;
        this.lastRefreshError = { reason, at: this.timestamp() };
        this.publish();
      };
      try {
        const result = AntigravityCatalogResultSchema.parse(
          await this.queryAgent(
            executable.path,
            "agent.antigravity_catalog",
            paths
          )
        );
        if (!isCurrent() || this.savedCatalog) return;
        if (result.state === "failed") {
          if (task.adopted) {
            this.autoAttempted = true;
            this.lastRefreshError = {
              reason: result.reason,
              at: this.timestamp()
            };
            if (result.reason === "sign_in_required")
              await this.saveAccount("signed_out", {
                lastVerifiedAt: this.timestamp(),
                email: null
              }).catch(() => undefined);
            this.publish();
          }
          return;
        }
        const { version, source, fingerprint } = executable;
        const fetchedAt = this.timestamp();
        const catalog: Catalog = {
          fetchedAt,
          executable: { version, source, fingerprint },
          models: result.models
        };
        await writeJsonAtomic(paths.catalog, catalog, {
          directoryMode: 0o700
        });
        if (!isCurrent()) return;
        this.savedCatalog = catalog;
        this.lastRefreshError = undefined;
        this.modelMissing = false;
        await this.saveAccount("signed_in", {
          lastVerifiedAt: fetchedAt,
          email: result.email ?? null
        }).catch(() => undefined);
        if (isCurrent()) this.publish();
      } catch (error) {
        fail(this.queryFailure(error));
      } finally {
        if (this.prefetching === task) this.prefetching = undefined;
      }
    })();
    this.prefetching = task;
  }

  private async refresh(
    executable: NonNullable<ReturnType<AntigravitySetup["readyExecutable"]>>
  ) {
    const fail = (reason: AntigravityFailureReason) => {
      this.lastRefreshError = { reason, at: this.timestamp() };
    };
    try {
      const result = AntigravityCatalogResultSchema.parse(
        await this.queryAgent(executable.path, "agent.antigravity_catalog")
      );
      if (!this.enabled) return;
      if (result.state === "failed") {
        fail(result.reason);
        if (result.reason === "sign_in_required")
          await this.saveAccount("signed_out", {
            lastVerifiedAt: this.timestamp(),
            email: null
          }).catch(() => undefined);
        return;
      }
      const { version, source, fingerprint } = executable;
      const fetchedAt = this.timestamp();
      const catalog: Catalog = {
        fetchedAt,
        executable: { version, source, fingerprint },
        models: result.models
      };
      await writeJsonAtomic(this.accounts.active.catalog, catalog, {
        directoryMode: 0o700
      });
      this.savedCatalog = catalog;
      this.lastRefreshError = undefined;
      this.modelMissing = false;
      await this.saveAccount("signed_in", {
        lastVerifiedAt: fetchedAt,
        email: result.email ?? null
      }).catch(() => undefined);
    } catch (error) {
      if (this.enabled) fail(this.queryFailure(error));
    }
  }

  async legacyStatus(refresh: boolean): Promise<AntigravityStatus> {
    const { enabled, catalog, executable } = await this.catalog(
      refresh ? "refresh" : "read"
    );
    if (!enabled) return { state: "unavailable", reason: "spawn_failed" };
    const version = executable.version ?? this.savedCatalog?.executable.version;
    if (catalog.models.length && version)
      return { state: "ready", version, models: catalog.models };
    const reason = catalog.lastRefreshError?.reason;
    if (!reason) return { state: "unavailable", reason: "spawn_failed" };
    return {
      state: "failed",
      reason:
        reason === "sign_in_required" || reason === "network"
          ? "acp_error"
          : reason
    };
  }

  async usage(): Promise<AntigravityUsageResult> {
    this.requireEnabled();
    await this.load();
    if (this.detecting) await this.detecting;
    else if (!this.executable) await this.detectExecutable();
    this.requireEnabled();
    if (this.fetchingUsage) return this.fetchingUsage;
    const executable = this.executable;
    if (!executable || executable.state === "missing")
      return { state: "failed", reason: "not_installed" };
    const system = this.accounts.activeId === "system";
    const supportsFiles = this.supportsAccounts;
    if (executable.state === "too_old" || (!system && !supportsFiles))
      return { state: "failed", reason: "unsupported" };
    const { home } = this.accounts.active;
    const { state, email } = this.account;
    const useSystemProxy = this.useSystemProxy;
    const request = this.resolveProxy()
      .then(async (proxyUrl) => {
        const query = () =>
          this.options.queryUsage?.(executable.path, proxyUrl) ??
          queryAntigravityUsage(executable.path, {
            account: supportsFiles
              ? { home, stage: this.accounts.stage(), system, email }
              : undefined,
            env: this.options.env,
            platform: this.options.platform,
            proxyUrl,
            useSystemProxy,
            now: this.now
          });
        const result = await query();
        // The CLI can briefly report no login while it refreshes the credential.
        if (
          result.state === "failed" &&
          result.reason === "sign_in_required" &&
          state === "signed_in" &&
          this.fetchingUsage === request
        )
          return query();
        return result;
      })
      .finally(() => {
        if (this.fetchingUsage === request) this.fetchingUsage = undefined;
      });
    this.fetchingUsage = request;
    return request;
  }

  async checkUpdate() {
    this.requireEnabled();
    await this.load();
    await this.detecting;
    this.requireEnabled();
    if (this.installing) throw new AntigravitySetupError("busy");
    if (this.usesLocalExecutable) return this.snapshot();
    await this.installer.checkUpdate(
      this.executable?.state !== "missing"
        ? this.executable?.version
        : undefined
    );
    return this.snapshot();
  }

  async download() {
    this.requireEnabled();
    await this.load();
    await this.detecting;
    this.requireEnabled();
    if (this.installing) throw new AntigravitySetupError("busy");
    if (this.usesLocalExecutable) return this.snapshot();
    await this.installer.download();
    return this.snapshot();
  }

  async cancelDownload() {
    await this.installer.cancelDownload();
    return this.setupState();
  }

  async install() {
    this.requireEnabled();
    await this.load();
    await this.detecting;
    this.requireEnabled();
    if (this.installing) throw new AntigravitySetupError("busy");
    if (this.usesLocalExecutable) return this.snapshot();
    this.installing = true;
    try {
      await this.releaseProcesses();
      if ((await this.installer.install()) && this.enabled)
        await this.detectExecutable();
    } finally {
      this.installing = false;
    }
    return this.snapshot();
  }

  async updateLocal() {
    await this.readyForChange();
    const executable = this.readyExecutable();
    if (!executable) throw new AntigravitySetupError("executable_unavailable");
    this.installing = true;
    try {
      await this.releaseProcesses();
      const { cwd, tmp } = await prepareLocalAgentDirectories(
        this.options.request
      );
      const proxyUrl = await this.resolveProxy();
      const env = createAntigravityProcessEnvironment(
        this.options.env ?? process.env,
        tmp,
        (this.options.platform ?? process.platform) === "win32",
        proxyUrl
      );
      delete env.AGY_CLI_DISABLE_AUTO_UPDATE;
      if (this.options.exec) {
        await this.options.exec(executable.path, ["update"]);
      } else {
        await execute(executable.path, ["update"], {
          cwd,
          env,
          timeout: 180_000,
          maxBuffer: 32_768,
          windowsHide: true,
          killSignal: "SIGKILL"
        });
      }
      if (this.enabled) await this.detectExecutable();
    } finally {
      this.installing = false;
    }
    return this.snapshot();
  }

  private resetCatalog(catalog: Catalog | undefined) {
    this.invalidatePrefetch();
    this.pendingAutoCatalog = false;
    this.savedCatalog = catalog;
    this.autoAttempted = false;
    this.lastRefreshError = undefined;
    this.modelMissing = false;
    this.fetchingUsage = undefined;
  }

  private async readyForChange() {
    this.requireEnabled();
    await this.load();
    await this.detecting;
    await this.accountWrites;
    this.requireEnabled();
  }

  private checkIdle() {
    if (
      this.changing ||
      this.login.active ||
      this.refreshing ||
      this.installing ||
      this.verifying ||
      this.runActive ||
      this.detecting
    )
      throw new AntigravitySetupError("busy");
  }

  private async changeAccount(action: () => Promise<void>) {
    await this.readyForChange();
    this.checkIdle();
    this.invalidatePrefetch();
    this.changing = true;
    this.publish();
    try {
      await this.releaseProcesses();
      await action();
    } finally {
      this.changing = false;
      this.publish();
    }
    return this.snapshot();
  }

  async switchAccount(id: string) {
    const state = await this.changeAccount(async () => {
      if (id !== "system" && !this.supportsAccounts)
        throw new AntigravitySetupError("isolation_unsupported");
      this.resetCatalog(await this.accounts.activate(id));
    });
    this.startAccountPrefetch();
    return state;
  }

  removeAccount(id: string) {
    return this.changeAccount(() => this.accounts.remove(id));
  }

  private async saveNewAccount(paths: AccountPaths, email?: string) {
    this.requireEnabled();
    this.resetCatalog(await this.accounts.add(paths, this.timestamp(), email));
  }

  importAccount(refreshToken: string) {
    return this.changeAccount(async () => {
      const executable = this.readyExecutable();
      if (!executable || !this.supportsAccounts)
        throw new AntigravitySetupError("isolation_unsupported");
      const paths = this.accounts.stage();
      try {
        await seedRefreshToken(paths, refreshToken);
        const result = await this.verify(executable.path, paths);
        if (result.state === "failed")
          throw new AntigravitySetupError(
            result.reason === "timeout" || result.reason === "network"
              ? "account_network"
              : "invalid_token"
          );
        await this.saveNewAccount(paths, result.email);
      } finally {
        await discardStage(paths);
      }
    });
  }

  async startLogin(isolated = false) {
    await this.readyForChange();
    this.checkIdle();
    const executable = this.readyExecutable();
    if (!executable) throw new AntigravitySetupError("executable_unavailable");
    const paths =
      isolated || this.isolatedAccount ? this.accounts.stage() : undefined;
    if (paths && !this.supportsAccounts)
      throw new AntigravitySetupError("isolation_unsupported");
    this.invalidatePrefetch();
    return this.login.start({
      prepare: async () => {
        await this.releaseProcesses();
        return this.launch(executable.path, paths);
      },
      verify: () => this.verify(executable.path, paths),
      ...(paths
        ? {
            cleanup: () => discardStage(paths)
          }
        : {}),
      saveVerified: (email) => {
        if (paths) return this.saveNewAccount(paths, email);
        const at = this.timestamp();
        return this.saveAccount("signed_in", {
          lastVerifiedAt: at,
          lastLoginAt: at,
          email: email ?? null
        });
      }
    });
  }

  submitLogin(loginId: string, code: string) {
    this.requireEnabled();
    this.login.submit(loginId, code);
    return this.snapshot();
  }

  cancelLogin(loginId: string) {
    this.login.cancel(loginId);
    return this.setupState();
  }

  async validateSelection(selection: ExternalAgentSelection) {
    this.requireEnabled();
    await this.load();
    this.requireEnabled();
    const model = this.savedCatalog?.models.find(
      ({ id }) => id === selection.model
    );
    if (
      !model ||
      (selection.thoughtLevel &&
        !model.thoughtLevels.some(({ id }) => id === selection.thoughtLevel))
    )
      throw new AntigravitySetupError("model_unavailable");
  }

  async beginRun(selection: ExternalAgentSelection) {
    await this.detecting;
    await this.validateSelection(selection);
    this.requireEnabled();
    if (this.changing || this.installing || this.login.active)
      throw new AntigravitySetupError("busy");
    const executable = this.readyExecutable();
    if (!executable) throw new AntigravitySetupError("executable_unavailable");
    const paths = this.isolatedAccount;
    if (paths && !this.supportsAccounts)
      throw new AntigravitySetupError("isolation_unsupported");
    this.startingRuns += 1;
    this.runStateChanged();
    return {
      executable: executable.path,
      prepareAccount: async () => {
        if (!paths) return {};
        // Keep the original short tmp path for Unix-domain MCP sockets.
        const { home, isolated } = await prepareAccount(paths);
        return { home, isolated, sessionsFile: paths.sessionsFile };
      },
      release: () => {
        this.startingRuns -= 1;
        this.runStateChanged();
      }
    };
  }

  runStateChanged() {
    // Turned off during a run, whose process has only now become idle.
    if (!this.enabled && this.publishedRunActive && !this.runActive)
      void this.releaseProcesses();
    if (this.runActive !== this.publishedRunActive) this.publish();
  }

  runSucceeded() {
    if (!this.modelMissing) return;
    this.modelMissing = false;
    this.publish();
  }

  runFailed(code: string) {
    if (code === "antigravity.model_missing") {
      this.modelMissing = true;
      this.publish();
    } else if (code === "antigravity.sign_in_required") {
      void this.saveAccount("signed_out", {
        lastVerifiedAt: this.timestamp(),
        email: null
      }).then(
        () => this.publish(),
        () => undefined
      );
    }
  }
}

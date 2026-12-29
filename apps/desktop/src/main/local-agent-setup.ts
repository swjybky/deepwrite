import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type {
  ExternalAgentSelection,
  LocalAgentAction,
  LocalAgentAccountAction,
  LocalAgentLaunch,
  LocalAgentProvider,
  LocalAgentState
} from "@deepwrite/contracts";
import { LocalAgentProbeSchema } from "@deepwrite/contracts";
import { writeJsonAtomic, sha256Hex } from "@deepwrite/shared/node";
import {
  antigravityInternalCommand,
  prepareLocalAgentDirectories,
  resolveAntigravityProxy,
  type AntigravityUtilityRequest
} from "./antigravity";
import { findLocalProgram, updateLocalProgram } from "./local-agent-program";
import { PiSetup, PiSetupError, piChatGPT, piRegistry } from "./local-pi-setup";
import { LocalCodexAccounts } from "./local-codex-accounts";
import { UtilityCommandTimeoutError } from "./supervisor";

const settingsSchema = z
  .object({
    enabled: z.boolean(),
    useSystemProxy: z.boolean(),
    executable: z.string().optional(),
    confirmed: z.string().optional()
  })
  .strict();
type Settings = z.infer<typeof settingsSchema>;
type Dependencies = {
  directory: string;
  request: AntigravityUtilityRequest;
  choose: () => Promise<string | undefined>;
  activeCodexDir?: () => Promise<string | undefined>;
  openExternal?: (url: string) => Promise<void>;
  hasRun: (provider: LocalAgentProvider) => boolean;
};
export class LocalAgentUnavailable extends Error {}

export class LocalAgentSetup {
  private readonly file: string;
  private state?: LocalAgentState;
  private launch:
    (LocalAgentLaunch & { fingerprint: string; identity: string }) | undefined;
  private modelProxyTargets: Readonly<Record<string, string>> | undefined;
  private pending: Promise<LocalAgentState> | undefined;
  private starting = 0;
  private pendingScope: string | undefined;
  private readonly pi: PiSetup | undefined;
  private readonly accounts: LocalCodexAccounts | undefined;
  constructor(
    readonly provider: LocalAgentProvider,
    private readonly deps: Dependencies
  ) {
    this.file = join(deps.directory, "local-" + provider + ".json");
    this.pi = provider === "pi" ? new PiSetup(deps) : undefined;
    this.accounts =
      provider === "codex" ? new LocalCodexAccounts(deps.directory) : undefined;
  }

  async activeCodexDir() {
    await this.accounts?.load();
    return this.accounts?.activeConfigDir;
  }

  cancelLogin() {
    this.pi?.cancelLogin();
  }

  async setup(action: LocalAgentAction): Promise<LocalAgentState> {
    if (action === "cancel-login") {
      if (!this.pi || !this.state) throw new LocalAgentUnavailable();
      this.cancelLogin();
      return this.state;
    }
    const auth = action === "reuse-codex-auth" || action === "login-chatgpt";
    if (
      (auth || action === "install-subagents") &&
      (!this.pi || !this.state?.enabled || this.pending)
    )
      throw new LocalAgentUnavailable();
    if (
      action === "state" &&
      this.state &&
      (!this.pi || !this.state.enabled || this.pending)
    )
      return this.state;
    if (this.pending) {
      if (action === "state") return this.pending;
      await this.pending;
      return this.setup(action);
    }
    if (this.starting || this.deps.hasRun(this.provider)) {
      if (action === "state" && this.state) return this.state;
      throw new LocalAgentUnavailable();
    }
    if (action === "login-chatgpt") this.pi?.beginLogin();
    const pending = this.update(action);
    this.pending = pending;
    try {
      return (this.state = await pending);
    } finally {
      if (action === "login-chatgpt") this.pi?.cancelLogin();
      this.pending = undefined;
    }
  }

  private async update(action: LocalAgentAction): Promise<LocalAgentState> {
    await this.accounts?.load();
    const config: Settings = await readFile(this.file, "utf8")
      .then((raw) => settingsSchema.parse(JSON.parse(raw)))
      .catch(() => ({ enabled: false, useSystemProxy: true }));
    if (action === "enable" || action === "disable")
      config.enabled = action === "enable";
    if (action === "proxy-on" || action === "proxy-off")
      config.useSystemProxy = action === "proxy-on";
    if (action === "auto") delete config.executable;
    if (action === "select" && config.enabled) {
      const path = await this.deps.choose();
      if (path) config.executable = path;
      else if (this.state) return this.state;
    }
    if (action === "reuse-codex-auth" || action === "login-chatgpt") {
      if (!config.enabled || !this.pi) throw new LocalAgentUnavailable();
      await this.pi.authenticate(action, config.useSystemProxy);
      delete config.confirmed;
    }
    const { enabled, useSystemProxy, executable, confirmed } = config;
    const prepare = () =>
      prepareLocalAgentDirectories(this.deps.request, this.provider);
    let updateContext:
      | {
          cwd: string;
          home?: string;
          tmp: string;
          proxyUrl: string | undefined;
        }
      | undefined;
    if (action === "update") {
      const context = await prepare();
      const proxyUrl = await resolveAntigravityProxy(
        useSystemProxy,
        this.pi ? piRegistry : undefined
      );
      updateContext = {
        ...context,
        proxyUrl
      };
      try {
        if (this.pi)
          await updateLocalProgram(
            this.provider,
            context.cwd,
            context.tmp,
            proxyUrl,
            executable ?? this.launch?.executable
          );
        else
          await updateLocalProgram(
            this.provider,
            context.cwd,
            context.tmp,
            proxyUrl
          );
      } catch (error) {
        if (this.pi) throw new PiSetupError("update");
        throw error;
      }
    }
    if (action !== "state" && action !== "detect")
      await writeJsonAtomic(this.file, config);
    const approvedScope = action === "detect" ? this.pendingScope : undefined;
    this.pendingScope = undefined;
    const previousLaunch = this.launch;
    this.launch = undefined;
    this.modelProxyTargets = undefined;
    const summary = {
      provider: this.provider,
      enabled,
      useSystemProxy,
      pinned: Boolean(executable),
      models: [],
      ...(this.accounts ? { accounts: this.accounts.snapshot() } : {})
    };
    if (!enabled) return { ...summary, state: "disabled" };
    const previous = this.state;
    let detectedVersion: string | undefined;
    try {
      const { cwd, home, tmp } = updateContext ?? (await prepare());
      const program = await findLocalProgram(
        this.provider,
        cwd,
        tmp,
        [this.deps.directory, cwd, tmp],
        executable
      );
      if (typeof program === "string") return { ...summary, state: program };
      detectedVersion = program.version;
      const proxyUrl = this.pi
        ? await resolveAntigravityProxy(useSystemProxy, piChatGPT)
        : (updateContext?.proxyUrl ??
          (await resolveAntigravityProxy(useSystemProxy)));
      const launch = {
        provider: this.provider,
        cwd,
        home:
          this.provider === "codex"
            ? (this.accounts?.activeConfigDir ?? home)
            : home,
        tmp,
        proxyUrl,
        version: program.version,
        executable: program.executable
      };
      await this.pi?.prepare(
        launch,
        action,
        Boolean(previous?.version && previous.version !== launch.version),
        useSystemProxy
      );
      const response = await this.deps.request(
        "agent",
        antigravityInternalCommand("agent.local_inspect", launch),
        35_000
      );
      if (response.status !== "accepted") throw new LocalAgentUnavailable();
      const { identity, proxyTargets, ...result } = LocalAgentProbeSchema.parse(
        response.payload
      );
      const status = {
        ...summary,
        ...result,
        ...(this.pi ? { pi: await this.pi.describe(result.models) } : {}),
        version: program.version,
        checkedAt: new Date().toISOString()
      };
      await this.accounts?.recordProbe(result, status.checkedAt);
      if (this.accounts) status.accounts = this.accounts.snapshot();
      if (result.state === "offline") {
        if (this.pi) return { ...status, models: previous?.models ?? [] };
        throw new LocalAgentUnavailable();
      }
      if (result.state !== "ready") return { ...status, models: [] };
      if (!identity || !result.models.length)
        return { ...status, state: "unavailable", models: [] };
      const scope = sha256Hex(
        JSON.stringify([identity, result.auth, program.fingerprint])
      );
      if (confirmed && confirmed !== scope && approvedScope !== scope) {
        this.pendingScope = scope;
        return { ...status, state: "changed", models: [], limits: undefined };
      }
      if (confirmed !== scope)
        await writeJsonAtomic(this.file, { ...config, confirmed: scope });
      this.launch = { ...launch, identity, fingerprint: program.fingerprint };
      this.modelProxyTargets = proxyTargets;
      // A quota-only failure must not invalidate an otherwise verified login.
      // Never carry readings across accounts, CLI replacements or opt-outs.
      if (
        result.auth === "claude" &&
        result.limits?.length === 0 &&
        previousLaunch?.identity === identity &&
        previousLaunch.fingerprint === program.fingerprint &&
        previous?.limits?.length
      )
        return {
          ...status,
          limits: previous.limits,
          staleLimitsAt: previous.staleLimitsAt ?? previous.checkedAt
        };
      return status;
    } catch (error) {
      if (this.pi) {
        return {
          ...summary,
          state:
            error instanceof UtilityCommandTimeoutError
              ? "timeout"
              : "unavailable",
          ...(detectedVersion
            ? {
                version: detectedVersion,
                pi: await this.pi.describe([])
              }
            : {})
        };
      }
      return {
        ...(previous?.enabled ? previous : {}),
        ...summary,
        state: "offline",
        ...(previous?.auth === "claude"
          ? { limits: undefined, staleLimitsAt: undefined }
          : {}),
        models: previous?.models ?? []
      };
    }
  }

  async account(
    action: LocalAgentAccountAction,
    id?: string
  ): Promise<LocalAgentState> {
    if (this.provider !== "codex" || !this.accounts)
      throw new LocalAgentUnavailable();
    if (this.pending) {
      await this.pending;
      return this.account(action, id);
    }
    if (this.starting || this.deps.hasRun(this.provider))
      throw new LocalAgentUnavailable();
    const pending = this.updateAccount(action, id);
    this.pending = pending;
    try {
      return (this.state = await pending);
    } finally {
      this.pending = undefined;
    }
  }

  private async updateAccount(action: LocalAgentAccountAction, id?: string) {
    await this.accounts!.load();
    if (action === "switch") {
      if (!id) throw new LocalAgentUnavailable();
      await this.accounts!.switchAccount(id);
    } else if (action === "remove") {
      if (!id) throw new LocalAgentUnavailable();
      await this.accounts!.removeAccount(id);
    } else {
      const config: Settings = await readFile(this.file, "utf8")
        .then((raw) => settingsSchema.parse(JSON.parse(raw)))
        .catch(() => ({ enabled: false, useSystemProxy: true }));
      if (!config.enabled) throw new LocalAgentUnavailable();
      const { cwd, tmp } = await prepareLocalAgentDirectories(
        this.deps.request
      );
      const proxyUrl = await resolveAntigravityProxy(config.useSystemProxy);
      const program = await findLocalProgram(
        this.provider,
        cwd,
        tmp,
        [this.deps.directory, cwd, tmp],
        config.executable
      );
      if (typeof program === "string") throw new LocalAgentUnavailable();
      await this.accounts!.addAccount(program.executable, cwd, tmp, proxyUrl);
    }
    const config: Settings = await readFile(this.file, "utf8")
      .then((raw) => settingsSchema.parse(JSON.parse(raw)))
      .catch(() => ({ enabled: false, useSystemProxy: true }));
    delete config.confirmed;
    await writeJsonAtomic(this.file, config);
    this.launch = undefined;
    this.modelProxyTargets = undefined;
    return this.update("detect");
  }

  requireEnabled(selection: ExternalAgentSelection) {
    const model = this.state?.models.find(
      (item) => item.id === selection.model
    );
    if (
      this.pending ||
      !this.launch ||
      this.state?.state !== "ready" ||
      selection.provider !== this.provider ||
      !model ||
      (selection.thoughtLevel &&
        !model.thoughtLevels.some(
          (level) => level.id === selection.thoughtLevel
        ))
    )
      throw new LocalAgentUnavailable();
    return this.launch;
  }
  async beginRun(selection: ExternalAgentSelection) {
    const { fingerprint, ...launch } = this.requireEnabled(selection);
    this.starting++;
    const release = () => {
      this.starting--;
    };
    try {
      const program = await findLocalProgram(
        this.provider,
        launch.cwd,
        launch.tmp,
        [this.deps.directory, launch.cwd, launch.tmp],
        launch.executable
      );
      if (typeof program === "string" || program.fingerprint !== fingerprint)
        throw new LocalAgentUnavailable();
      const useSystemProxy = this.state?.useSystemProxy ?? true;
      const targetUrl = this.pi
        ? await this.pi.resolveProxyTarget(
            selection.model,
            this.modelProxyTargets?.[selection.model]
          )
        : undefined;
      const proxyUrl = await resolveAntigravityProxy(useSystemProxy, targetUrl);
      const verified = { ...launch, proxyUrl };
      return {
        release,
        launch: verified,
        preparePiTeam: () =>
          this.pi?.prepare(verified, "state", false, useSystemProxy)
      };
    } catch (error) {
      release();
      throw error;
    }
  }
}

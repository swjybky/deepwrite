import type {
  LocalAgentAction,
  LocalAgentLaunch,
  LocalAgentProbe,
  PiAgentState,
  PiSubagentsState
} from "@deepwrite/contracts";
import { piAgentDirectory } from "../extras/local-agent-env";
import { fetchAntigravity, resolveAntigravityProxy } from "./antigravity";
import { inspectPiAuth, reuseCodexAuth } from "./local-pi-codex-auth";
import { loginPiChatGPT, PiLoginNetworkError } from "./local-pi-oauth";
import { inspectPiSubagents, installPiSubagents } from "./local-pi-subagents";
import { nativeLocale } from "./native-i18n";

export const piRegistry = "https://registry.npmjs.org/";
export const piChatGPT = "https://chatgpt.com/";

export class PiSetupError extends Error {
  constructor(
    readonly reason:
      "auth" | "login" | "network" | "cancelled" | "install" | "update"
  ) {
    super("Pi setup failed.");
  }
}

export class PiSetup {
  private revision: string | undefined;
  private login: AbortController | undefined;
  private subagents: PiSubagentsState = { state: "missing" };
  private preparing: Promise<string | undefined> | undefined;

  constructor(
    private readonly deps: {
      activeCodexDir?: () => Promise<string | undefined>;
      openExternal?: (url: string) => Promise<void>;
    }
  ) {}

  beginLogin() {
    this.login = new AbortController();
  }

  cancelLogin() {
    this.login?.abort();
    this.login = undefined;
  }

  async authenticate(
    action: "reuse-codex-auth" | "login-chatgpt",
    useSystemProxy: boolean
  ) {
    const agentDir = piAgentDirectory();
    const revision = this.revision;
    if (!revision) throw new PiSetupError("auth");
    if (action === "reuse-codex-auth") {
      try {
        await reuseCodexAuth(
          agentDir,
          await this.deps.activeCodexDir?.(),
          revision
        );
      } catch {
        throw new PiSetupError("auth");
      }
      return;
    }
    if (!this.deps.openExternal) throw new PiSetupError("login");
    const login = this.login;
    if (!login) throw new PiSetupError("cancelled");
    try {
      await loginPiChatGPT({
        agentDir,
        revision,
        signal: login.signal,
        locale: nativeLocale(),
        openExternal: this.deps.openExternal,
        fetch: (url, init) => fetchAntigravity(url, init, useSystemProxy)
      });
    } catch (error) {
      if (login.signal.aborted) throw new PiSetupError("cancelled");
      throw new PiSetupError(
        error instanceof PiLoginNetworkError ? "network" : "login"
      );
    }
  }

  prepare(
    launch: LocalAgentLaunch,
    action: LocalAgentAction,
    upgraded: boolean,
    useSystemProxy: boolean
  ) {
    // Multiple books can enter team mode together. Only one installer should
    // replace the extension, even when it disappeared after the last probe.
    return (this.preparing ??= this.preparePlugin(
      launch,
      action === "update" || action === "install-subagents" || upgraded,
      useSystemProxy
    ).finally(() => {
      this.preparing = undefined;
    }));
  }

  private async preparePlugin(
    launch: LocalAgentLaunch,
    update: boolean,
    useSystemProxy: boolean
  ) {
    const agentDir = piAgentDirectory();
    try {
      let plugin = await inspectPiSubagents(agentDir);
      if (plugin.status.state !== "ready" || update) {
        const proxyUrl = await resolveAntigravityProxy(
          useSystemProxy,
          piRegistry
        );
        await installPiSubagents({ ...launch, agentDir, update, proxyUrl });
        plugin = await inspectPiSubagents(agentDir);
      }
      if (plugin.status.state !== "ready" || !plugin.path)
        throw new PiSetupError("install");
      this.subagents = plugin.status;
      return plugin.path;
    } catch {
      // Plugin availability must never decide whether a solo session can start.
      this.subagents = { state: "failed" };
      return undefined;
    }
  }

  async describe(models: LocalAgentProbe["models"]): Promise<PiAgentState> {
    // A broken Codex account index must not hide Pi's own credentials or
    // suggest importing a different Codex account.
    const codex = await this.deps.activeCodexDir?.().catch(() => null);
    const state = await inspectPiAuth(piAgentDirectory(), codex ?? undefined);
    this.revision = state.revision;
    return {
      subagents: this.subagents,
      codexAuthReuse: codex === null ? "unavailable" : state.codexAuthReuse,
      hasOpenAI: state.hasOpenAI,
      providerCount: new Set(models.map(({ id }) => id.split("/")[0])).size
    };
  }
}

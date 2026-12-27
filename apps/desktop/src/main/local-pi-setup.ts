import type {
  LocalAgentAction,
  LocalAgentLaunch,
  LocalAgentProbe,
  PiAgentState,
  PiSubagentsState
} from "@deepwrite/contracts";
import { piAgentDirectory } from "../extras/local-agent-env";
import { fetchAntigravity } from "./antigravity";
import { inspectPiAuth, reuseCodexAuth } from "./local-pi-codex-auth";
import { loginPiChatGPT } from "./local-pi-oauth";
import { inspectPiSubagents, installPiSubagents } from "./local-pi-subagents";
import { nativeLocale } from "./native-i18n";

export class PiSetupError extends Error {
  constructor(
    readonly reason: "auth" | "login" | "cancelled" | "install" | "update"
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
    } catch {
      throw new PiSetupError(login.signal.aborted ? "cancelled" : "login");
    }
  }

  prepare(
    launch: LocalAgentLaunch,
    action: LocalAgentAction,
    upgraded: boolean
  ) {
    // Multiple books can enter team mode together. Only one installer should
    // replace the extension, even when it disappeared after the last probe.
    return (this.preparing ??= this.preparePlugin(
      launch,
      action === "update" || action === "install-subagents" || upgraded
    ).finally(() => {
      this.preparing = undefined;
    }));
  }

  private async preparePlugin(launch: LocalAgentLaunch, update: boolean) {
    const agentDir = piAgentDirectory();
    try {
      let plugin = await inspectPiSubagents(agentDir);
      if (plugin.status.state !== "ready" || update) {
        await installPiSubagents({ ...launch, agentDir, update });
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
    const state = await inspectPiAuth(
      piAgentDirectory(),
      await this.deps.activeCodexDir?.()
    );
    this.revision = state.revision;
    return {
      subagents: this.subagents,
      codexAuthReuse: state.codexAuthReuse,
      hasOpenAI: state.hasOpenAI,
      providerCount: new Set(models.map(({ id }) => id.split("/")[0])).size
    };
  }
}

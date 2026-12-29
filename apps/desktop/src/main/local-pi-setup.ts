import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  LocalAgentAction,
  LocalAgentLaunch,
  LocalAgentProbe,
  PiAgentState,
  PiSubagentsState
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { piAgentDirectory } from "../extras/local-agent-env";
import { fetchAntigravity, resolveAntigravityProxy } from "./antigravity";
import { inspectPiAuth, reuseCodexAuth } from "./local-pi-codex-auth";
import { loginPiChatGPT, PiLoginNetworkError } from "./local-pi-oauth";
import { inspectPiSubagents, installPiSubagents } from "./local-pi-subagents";
import { nativeLocale } from "./native-i18n";

export const piRegistry = "https://registry.npmjs.org/";
export const piChatGPT = "https://chatgpt.com/";

const PI_MODELS_MAX_BYTES = 16 * 1024 * 1024;

// Built-in Pi provider default origins, used when neither models.json nor the
// probe's model catalog reports a baseUrl for the selected model.
const PI_PROVIDER_DEFAULT_URLS: Readonly<Record<string, string>> = {
  "amazon-bedrock": "https://bedrock-runtime.us-east-1.amazonaws.com/",
  "ant-ling": "https://api.ant-ling.com/",
  anthropic: "https://api.anthropic.com/",
  baseten: "https://inference.baseten.co/",
  cerebras: "https://api.cerebras.ai/",
  "cloudflare-ai-gateway": "https://gateway.ai.cloudflare.com/",
  "cloudflare-workers-ai": "https://api.cloudflare.com/",
  deepseek: "https://api.deepseek.com/",
  fireworks: "https://api.fireworks.ai/",
  "github-copilot": "https://api.individual.githubcopilot.com/",
  google: "https://generativelanguage.googleapis.com/",
  "google-ai-ultra": "https://generativelanguage.googleapis.com/",
  "google-vertex": "https://aiplatform.googleapis.com/",
  groq: "https://api.groq.com/",
  huggingface: "https://router.huggingface.co/",
  "kimi-coding": "https://api.kimi.com/",
  meta: "https://api.meta.ai/",
  minimax: "https://api.minimax.io/",
  "minimax-cn": "https://api.minimaxi.com/",
  mistral: "https://api.mistral.ai/",
  moonshotai: "https://api.moonshot.ai/",
  "moonshotai-cn": "https://api.moonshot.cn/",
  nvidia: "https://integrate.api.nvidia.com/",
  openai: "https://api.openai.com/",
  "openai-codex": piChatGPT,
  opencode: "https://opencode.ai/",
  "opencode-go": "https://opencode.ai/",
  openrouter: "https://openrouter.ai/",
  "qwen-token-plan": "https://token-plan.maas.qwencloudapi.com/",
  "qwen-token-plan-cn": "https://token-plan.maas.qianwenaiapi.com/",
  "qwen-token-plan-individual": "https://token-plan.maas.qwencloudapi.com/",
  "qwen-token-plan-individual-cn": "https://token-plan.maas.qianwenaiapi.com/",
  radius: "https://radius.pi.dev/",
  together: "https://api.together.ai/",
  typesafe: "https://api.typesafe.ai/",
  "vercel-ai-gateway": "https://ai-gateway.vercel.sh/",
  xai: "https://api.x.ai/",
  xiaomi: "https://api.xiaomimimo.com/",
  "xiaomi-token-plan-ams": "https://token-plan-ams.xiaomimimo.com/",
  "xiaomi-token-plan-cn": "https://token-plan-cn.xiaomimimo.com/",
  "xiaomi-token-plan-sgp": "https://token-plan-sgp.xiaomimimo.com/",
  zai: "https://api.z.ai/",
  "zai-coding-cn": "https://open.bigmodel.cn/"
};

export function normalizePiProxyTargetUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return undefined;
    if (!parsed.hostname || /[{}]/u.test(parsed.hostname)) return undefined;
    return `${parsed.origin}/`;
  } catch {
    return undefined;
  }
}

async function readPiModelsBaseUrl(
  agentDir: string,
  provider: string,
  modelId: string
): Promise<string | undefined> {
  const path = join(agentDir, "models.json");
  try {
    const info = await lstat(path);
    if (
      info.isSymbolicLink() ||
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size > PI_MODELS_MAX_BYTES
    )
      return undefined;
    const parsed: unknown = JSON.parse(
      (await readFile(path, "utf8")).replace(/^\uFEFF/u, "")
    );
    if (!isRecord(parsed) || !isRecord(parsed.providers)) return undefined;
    const providerConfig = parsed.providers[provider];
    if (!isRecord(providerConfig)) return undefined;
    const models = providerConfig.models;
    if (Array.isArray(models)) {
      for (const entry of models) {
        if (isRecord(entry) && entry.id === modelId) {
          const modelUrl = normalizePiProxyTargetUrl(entry.baseUrl);
          if (modelUrl) return modelUrl;
        }
      }
    } else if (isRecord(models) && isRecord(models[modelId])) {
      const modelUrl = normalizePiProxyTargetUrl(models[modelId].baseUrl);
      if (modelUrl) return modelUrl;
    }
    return normalizePiProxyTargetUrl(providerConfig.baseUrl);
  } catch {
    return undefined;
  }
}

export async function resolvePiProxyTargetUrl(
  model: string,
  options: { agentDir?: string; probedUrl?: string } = {}
): Promise<string> {
  const slash = model.indexOf("/");
  const provider = slash > 0 ? model.slice(0, slash) : undefined;
  const modelId = slash > 0 ? model.slice(slash + 1) : undefined;
  if (provider && modelId) {
    const configured = await readPiModelsBaseUrl(
      options.agentDir ?? piAgentDirectory(),
      provider,
      modelId
    );
    if (configured) return configured;
  }
  const probed = normalizePiProxyTargetUrl(options.probedUrl);
  if (probed) return probed;
  if (provider && PI_PROVIDER_DEFAULT_URLS[provider])
    return PI_PROVIDER_DEFAULT_URLS[provider];
  return piChatGPT;
}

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

  resolveProxyTarget(model: string, probedUrl?: string) {
    return resolvePiProxyTargetUrl(model, {
      agentDir: piAgentDirectory(),
      ...(probedUrl !== undefined ? { probedUrl } : {})
    });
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

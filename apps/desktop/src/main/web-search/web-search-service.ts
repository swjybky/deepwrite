import {
  WEB_SEARCH_PROVIDERS,
  webSearchProvider,
  WebSearchRuntimeConfigSchema,
  WebSearchSettingsInputSchema,
  WebSearchTestInputSchema,
  WebSearchTestResultSchema,
  type WebSearchImportKeyInput,
  type WebSearchKeyImportCandidates,
  type WebSearchProviderId,
  type WebSearchRuntimeConfig,
  type WebSearchSettings,
  type WebSearchSettingsInput,
  type WebSearchTestInput,
  type WebSearchTestResult
} from "@deepwrite/contracts";
import type { SiteToolAccess } from "../deepwrite-site-tools";
import type { VoiceSecureStorage } from "../voice/voice-persistence";
import { SafeWebSearchError, safeWebSearchError } from "./web-search-errors";
import {
  importKey,
  listKeyImportCandidates,
  type WebSearchKeyImportDependencies,
  type WebSearchKeySourceReader
} from "./web-search-key-import";
import { WebSearchSecrets } from "./web-search-secrets";
import {
  WebSearchStore,
  type StoredWebSearch,
  toPublicSettings,
  withProfile
} from "./web-search-store";

const DEFAULT_TEST_QUERY = "DeepWrite";
const TEST_TIMEOUT_MS = 30_000;

export interface WebSearchTestRequest {
  providerId: WebSearchProviderId;
  baseUrl: string;
  apiKey: string;
  query: string;
  sitePriceVersion?: string;
  signal: AbortSignal;
}

/**
 * Runs one search against the provider. Implementations throw
 * `SafeWebSearchError` for failures worth telling the user about.
 */
export type WebSearchTester = (
  request: WebSearchTestRequest
) => Promise<Pick<WebSearchTestResult, "resultCount" | "samples">>;

export interface WebSearchServiceOptions {
  secureStorage: VoiceSecureStorage;
  keySources: WebSearchKeySourceReader;
  tester?: WebSearchTester;
  siteTools?: SiteToolAccess | undefined;
  onSiteKeyInvalidated?: ((generation: number) => void) | undefined;
  now?: () => number;
  warn?: (message: string) => void;
}

export class WebSearchService {
  private readonly store: WebSearchStore;
  private readonly secrets: WebSearchSecrets;
  private readonly importDependencies: WebSearchKeyImportDependencies;
  private readonly now: () => number;
  private siteSignal?: AbortSignal;
  private siteGeneration = 0;

  constructor(
    userDataPath: string,
    private readonly options: WebSearchServiceOptions
  ) {
    this.store = new WebSearchStore(userDataPath);
    this.secrets = new WebSearchSecrets(options.secureStorage);
    this.now = options.now ?? Date.now;
    this.importDependencies = {
      store: this.store,
      secrets: this.secrets,
      keySources: options.keySources,
      now: this.now
    };
  }

  private async publicSettings(
    state: StoredWebSearch
  ): Promise<WebSearchSettings> {
    const hasSiteKey =
      state.settings.activeProviderId === "official-site" &&
      (await this.options.siteTools?.hasKey().catch(() => false));
    return toPublicSettings(state, hasSiteKey);
  }

  async getSettings(): Promise<WebSearchSettings> {
    return this.publicSettings(await this.store.read());
  }

  async saveSettings(
    rawInput: WebSearchSettingsInput
  ): Promise<WebSearchSettings> {
    const parsed = WebSearchSettingsInputSchema.safeParse(rawInput);
    if (!parsed.success)
      throw new SafeWebSearchError("联网搜索配置无效，请检查填写内容。");
    const input = parsed.data;
    const state = await this.store.update((current) => {
      if (
        input.activeProviderId === "official-site" &&
        !input.sitePriceVersion &&
        current.settings.activeProviderId !== "official-site"
      )
        throw new SafeWebSearchError("请先确认官方小站的联网搜索价格。");
      const encryptedApiKeys = { ...current.encryptedApiKeys };
      let profiles = current.settings.profiles;
      for (const { apiKey, clearApiKey, ...params } of input.profiles) {
        const id = params.providerId;
        const existing = profiles.find((entry) => entry.providerId === id);
        let keySource = existing?.keySource;
        if (clearApiKey) {
          delete encryptedApiKeys[id];
          keySource = undefined;
        } else if (apiKey) {
          encryptedApiKeys[id] = this.secrets.encrypt(apiKey);
          keySource = { kind: "manual" };
        }
        profiles = withProfile(profiles, {
          ...params,
          ...(keySource ? { keySource } : {})
        });
      }
      return {
        settings: {
          ...current.settings,
          ...(input.activeProviderId === "official-site" &&
          input.sitePriceVersion
            ? { sitePriceVersion: input.sitePriceVersion }
            : {}),
          enabled: input.enabled,
          activeProviderId: input.activeProviderId,
          perRunCallLimit: input.perRunCallLimit,
          profiles
        },
        encryptedApiKeys
      };
    });
    return this.publicSettings(state);
  }

  async setEnabled(enabled: boolean): Promise<WebSearchSettings> {
    const state = await this.store.update((current) => ({
      ...current,
      settings: { ...current.settings, enabled }
    }));
    return this.publicSettings(state);
  }

  private async resolveSite({
    activeProviderId,
    sitePriceVersion
  }: StoredWebSearch["settings"]) {
    if (activeProviderId !== "official-site" || !sitePriceVersion)
      throw new SafeWebSearchError("请先确认官方小站的联网搜索价格。");
    if (!this.options.siteTools)
      throw new SafeWebSearchError("官方小站联网搜索暂不可用。");
    const access = await this.options.siteTools
      .resolve("web", sitePriceVersion)
      .catch(() => {
        throw new SafeWebSearchError("请检查官方小站密钥和联网搜索价格。");
      });
    return { ...access, sitePriceVersion };
  }

  private generationFor(signal: AbortSignal): number {
    if (this.siteSignal !== signal) {
      this.siteSignal = signal;
      const generation = ++this.siteGeneration;
      signal.addEventListener(
        "abort",
        () => this.options.onSiteKeyInvalidated?.(generation),
        { once: true }
      );
    }
    return this.siteGeneration;
  }

  /**
   * Search configuration for one run, or undefined when the tool must not be
   * mounted: switched off, missing configuration, or an unreadable file or key. A
   * broken configuration never stops a conversation.
   */
  async resolveRuntime(): Promise<WebSearchRuntimeConfig | undefined> {
    try {
      const { settings, encryptedApiKeys } = await this.store.read();
      if (!settings.enabled) return undefined;
      const providerId = settings.activeProviderId;
      const descriptor = webSearchProvider(providerId);
      const profile = settings.profiles.find(
        (entry) => entry.providerId === providerId
      );
      const config = {
        providerId,
        maxResults: profile?.maxResults ?? descriptor.defaultMaxResults,
        perRunCallLimit: settings.perRunCallLimit
      };
      if (providerId === "official-site") {
        const { signal, ...site } = await this.resolveSite(settings);
        signal.throwIfAborted();
        return WebSearchRuntimeConfigSchema.parse({
          ...config,
          ...site,
          siteKeyGeneration: this.generationFor(signal)
        });
      }
      const encrypted = encryptedApiKeys[providerId];
      if (!encrypted && descriptor.requiresApiKey !== false) return undefined;
      if (!(profile?.baseUrl ?? descriptor.defaultBaseUrl)) return undefined;
      return WebSearchRuntimeConfigSchema.parse({
        ...config,
        baseUrl: profile?.baseUrl ?? descriptor.defaultBaseUrl,
        apiKey: encrypted ? this.secrets.decrypt(encrypted) : ""
      });
    } catch (error) {
      (this.options.warn ?? console.warn)(
        `联网搜索配置不可用，本次运行不挂载联网搜索：${safeWebSearchError(error)}`
      );
      return undefined;
    }
  }

  async test(rawInput: WebSearchTestInput): Promise<WebSearchTestResult> {
    const input = WebSearchTestInputSchema.parse(rawInput);
    if (!this.options.tester)
      throw new SafeWebSearchError("联网搜索测试暂不可用。");
    const { settings, encryptedApiKeys } = await this.store.read();
    const site =
      input.providerId === "official-site"
        ? await this.resolveSite(settings)
        : undefined;
    const encrypted = encryptedApiKeys[input.providerId];
    const apiKey =
      site?.apiKey ??
      (input.apiKey?.trim() ||
        (encrypted ? this.secrets.decrypt(encrypted) : ""));
    if (!apiKey && webSearchProvider(input.providerId).requiresApiKey !== false)
      throw new SafeWebSearchError("请先填写联网搜索 API Key。");
    const baseUrl =
      site?.baseUrl ??
      input.baseUrl ??
      settings.profiles.find(
        (profile) => profile.providerId === input.providerId
      )?.baseUrl ??
      WEB_SEARCH_PROVIDERS[input.providerId].defaultBaseUrl;
    if (!baseUrl) throw new SafeWebSearchError("请先填写搜索服务接口地址。");
    const started = this.now();
    const timeout = AbortSignal.timeout(TEST_TIMEOUT_MS);
    const signal = site ? AbortSignal.any([site.signal, timeout]) : timeout;
    signal.throwIfAborted();
    const result = await this.options.tester({
      providerId: input.providerId,
      baseUrl,
      apiKey,
      ...(site ? { sitePriceVersion: site.sitePriceVersion } : {}),
      query: input.query ?? DEFAULT_TEST_QUERY,
      signal
    });
    signal.throwIfAborted();
    return WebSearchTestResultSchema.parse({
      resultCount: result.resultCount,
      elapsedMs: Math.max(0, Math.round(this.now() - started)),
      samples: result.samples.slice(0, 3)
    });
  }

  listKeyImportCandidates(
    providerId: WebSearchProviderId
  ): Promise<WebSearchKeyImportCandidates> {
    return listKeyImportCandidates(this.importDependencies, providerId);
  }

  importKey(input: WebSearchImportKeyInput): Promise<WebSearchSettings> {
    return importKey(this.importDependencies, input);
  }
}

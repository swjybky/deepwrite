import {
  SiteToolCatalogSchema,
  SiteToolUsageSchema,
  type SiteToolService
} from "@deepwrite/contracts";
import {
  deepWriteSiteOfficialCatalogBaseUrl,
  deepWriteSiteOfficialGatewayBaseUrl
} from "./deepwrite-site-official-model-config";

export interface SiteToolAccess {
  hasKey(): Promise<boolean>;
  resolve(
    service: SiteToolService,
    priceVersion: string | undefined
  ): Promise<{
    apiKey: string;
    baseUrl: string;
    signal: AbortSignal;
  }>;
}

export function createSiteToolAccess(
  readKey: () => Promise<string | undefined>
): SiteToolAccess & { invalidate(): void } {
  let generation = new AbortController();
  return {
    async hasKey() {
      return Boolean(await readKey());
    },
    async resolve(_service, version) {
      if (!version) throw new Error("请先确认官方小站服务价格。");
      const { signal } = generation;
      const apiKey = await readKey();
      if (signal.aborted || !apiKey) throw new Error("请检查官方小站密钥。");
      return {
        apiKey,
        baseUrl: `${deepWriteSiteOfficialGatewayBaseUrl("openai-completions")}/tools`,
        signal
      };
    },
    invalidate() {
      const previous = generation;
      generation = new AbortController();
      previous.abort();
    }
  };
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

async function readToolJson(
  fetcher: Fetcher,
  url: string,
  apiKey?: string
): Promise<unknown> {
  const response = await fetcher(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Accept: "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    }
  });
  const maxBytes = 256 * 1024;
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    throw new Error("官方小站服务暂不可用。");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new Error("官方小站响应过大。");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function querySiteTools(fetcher: Fetcher = fetch) {
  return SiteToolCatalogSchema.parse(
    await readToolJson(
      fetcher,
      `${deepWriteSiteOfficialCatalogBaseUrl()}/tools`
    )
  );
}

export async function querySiteToolUsage(
  apiKey: string,
  fetcher: Fetcher = fetch
) {
  return SiteToolUsageSchema.parse(
    await readToolJson(
      fetcher,
      `${deepWriteSiteOfficialGatewayBaseUrl("openai-completions")}/key/tools/usage?limit=100`,
      apiKey
    )
  );
}

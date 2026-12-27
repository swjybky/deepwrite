import {
  WEB_SEARCH_PROVIDERS,
  type WebSearchProviderId
} from "@deepwrite/contracts";
import { anySearchWebSearchClient } from "./providers/anysearch";
import { deepSeekWebSearchClient } from "./providers/deepseek";
import { additionalSearchApiClient } from "./providers/additional-search-apis";
import { searchApiClient } from "./providers/search-apis";
import { tinyFishWebSearchClient } from "./providers/tinyfish";
import type { WebSearchProviderClient } from "./types";

/** A new search provider registers its client here; the type checks the table is complete. */
export const WEB_SEARCH_CLIENTS = {
  deepseek: deepSeekWebSearchClient,
  "official-site": { ...deepSeekWebSearchClient, id: "official-site" },
  tavily: searchApiClient("tavily"),
  exa: searchApiClient("exa"),
  brave: searchApiClient("brave"),
  serper: additionalSearchApiClient("serper"),
  serpapi: additionalSearchApiClient("serpapi"),
  searchapi: additionalSearchApiClient("searchapi"),
  bocha: additionalSearchApiClient("bocha"),
  zhipu: additionalSearchApiClient("zhipu"),
  search1api: additionalSearchApiClient("search1api"),
  searxng: additionalSearchApiClient("searxng"),
  tinyfish: tinyFishWebSearchClient,
  anysearch: anySearchWebSearchClient
} as const satisfies Record<WebSearchProviderId, WebSearchProviderClient>;

export function webSearchClient(
  id: WebSearchProviderId
): WebSearchProviderClient {
  return WEB_SEARCH_CLIENTS[id];
}

/** The descriptor and the client agree that pages can be read. */
export function webFetchAvailable(id: WebSearchProviderId): boolean {
  return (
    WEB_SEARCH_PROVIDERS[id].supportsFetch &&
    WEB_SEARCH_CLIENTS[id].fetch !== undefined
  );
}

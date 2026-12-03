/**
 * Lightweight Main-process helpers exported without pulling in pi-agent-core,
 * pi-ai, TypeBox, or agent tool registries.
 */
export { createOpenCodeRequestHeaders } from "./opencode-request-headers";
export {
  testWebSearchProvider,
  type WebSearchProviderTestInput,
  type WebSearchProviderTestResult
} from "./web-search/test-search";
export {
  WebSearchProviderError,
  type WebSearchFailureKind
} from "./web-search/types";

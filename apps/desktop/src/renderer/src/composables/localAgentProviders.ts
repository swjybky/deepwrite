import type { LocalAgentProvider } from "@deepwrite/contracts/renderer";
export const localNames = {
  codex: "Codex",
  "claude-code": "Claude Code",
  pi: "Pi"
} as const satisfies Record<LocalAgentProvider, string>;
export function isLocalSdk(provider: unknown): provider is LocalAgentProvider {
  return typeof provider === "string" && Object.hasOwn(localNames, provider);
}

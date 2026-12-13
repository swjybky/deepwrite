import type { LocalAgentProvider } from "@deepwrite/contracts/renderer";
export const localNames = {
  codex: "Codex",
  "claude-code": "Claude Code"
} as const;
export function isLocalSdk(provider: unknown): provider is LocalAgentProvider {
  return provider === "codex" || provider === "claude-code";
}

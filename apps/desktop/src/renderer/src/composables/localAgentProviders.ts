import { createScopedTranslator } from "../i18n";
import type { LocalAgentProvider } from "@deepwrite/contracts/renderer";
export const localNames = {
  codex: "Codex",
  "claude-code": "Claude Code"
} as const;
export function isLocalSdk(provider: unknown): provider is LocalAgentProvider {
  return provider === "codex" || provider === "claude-code";
}

const reasoning = createScopedTranslator("workspace.conversationModelOptions");
export const localThoughtOption = ({
  id,
  name
}: {
  id: string;
  name: string;
}) => ({
  value: id,
  label:
    id === "low"
      ? reasoning("low")
      : id === "medium"
        ? reasoning("medium")
        : id === "high"
          ? reasoning("high")
          : id === "xhigh"
            ? reasoning("extraHigh")
            : name
});

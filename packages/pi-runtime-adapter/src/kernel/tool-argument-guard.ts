import type { ToolResultMessage } from "@earendil-works/pi-ai";

const LIMIT = 3;

function failureKey(result: ToolResultMessage): string | undefined {
  if (!result.isError) return;
  const first = result.content[0];
  if (first?.type !== "text") return;
  // Pi appends the (usually different) payload to the same validation issue.
  const reason = first.text.split("\n\nReceived arguments:", 1)[0]!;
  if (reason.startsWith(`Validation failed for tool "${result.toolName}":\n`))
    return reason;
  if (reason.startsWith(`Invalid arguments for tool "${result.toolName}": `))
    return reason.replace(/ at position \d+.*$/u, "");
  return;
}

/** One run, not one cached session. Only consecutive argument failures count. */
export function createToolArgumentGuard(locale?: string) {
  let previous: string | undefined;
  let count = 0;
  return (results: ToolResultMessage[]): string | undefined => {
    for (const result of results) {
      const key = failureKey(result);
      count = key ? (key === previous ? count + 1 : 1) : 0;
      previous = key;
    }
    const last = results.at(-1);
    if (!last || count < LIMIT) return;
    return locale === "en-US"
      ? `Tool ${last.toolName} failed ${count} times in a row with the same argument error. This run has stopped. Check the tool calls before retrying.`
      : `工具 ${last.toolName} 连续 ${count} 次因相同的参数错误未能执行，已停止本轮运行。请查看工具调用记录后重试。`;
  };
}

import {
  getModelContentBlockReason,
  isModelQuotaExhausted,
  type ModelCallToolCall,
  type ModelCallToolResult
} from "@deepwrite/contracts";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";

const MESSAGE_MAX_LENGTH = 200;

/**
 * Error texts may quote the manuscript, echo a whole call or name a key.
 * What stays is the wording around them.
 */
function redact(text: string): string {
  return text
    .split("Received arguments:")[0]!
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/giu, "[url]")
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/giu, "[secret]")
    .replace(/\b(?:sk|pk|rk|key|ak)[-_][\w-]{8,}/giu, "[secret]")
    .replace(
      /\b(token|password|api[_ -]?key|secret|authorization)["']?\s*[:=]\s*[^\s,;]+/giu,
      "$1=[secret]"
    )
    .replace(
      /“[^”]*”?|「[^」]*」?|『[^』]*』?|《[^》]*》?|"[^"]*"?|'[^']*'?/gu,
      "[…]"
    )
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MESSAGE_MAX_LENGTH);
}

function toolErrorCode(text: string): string {
  if (text.startsWith("Validation failed for tool")) return "invalid_arguments";
  if (/^Tool \S+ not found$/u.test(text)) return "tool_not_found";
  if (text === "Operation aborted") return "aborted";
  return "tool_error";
}

/** Tools the reply asked for; their results come with the next request. */
export function describeToolCalls(
  message: AssistantMessage | undefined
): ModelCallToolCall[] {
  return (message?.content ?? []).flatMap((item) =>
    item.type === "toolCall"
      ? [
          {
            name: item.name,
            ...(item.argumentsError ? { errorCode: "invalid_json" } : {})
          }
        ]
      : []
  );
}

/** Results of the preceding turn, which this request hands to the model. */
export function describeToolResults(
  messages: readonly Message[]
): ModelCallToolResult[] {
  const lastReply = messages.findLastIndex(({ role }) => role === "assistant");
  return messages
    .slice(lastReply + 1)
    .flatMap((message): ModelCallToolResult[] => {
      if (message.role !== "toolResult") return [];
      if (!message.isError) return [{ name: message.toolName, status: "ok" }];
      const text = message.content
        .flatMap((item) => (item.type === "text" ? [item.text] : []))
        .join("\n");
      return [
        {
          name: message.toolName,
          status: "error",
          errorCode: toolErrorCode(text),
          errorMessage: redact(text)
        }
      ];
    });
}

function providerMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      message?: unknown;
      error?: { message?: unknown };
    };
    const message = parsed.error?.message ?? parsed.message;
    return typeof message === "string" ? message : "";
  } catch {
    return body;
  }
}

/** Free text is kept only for replies known to come from the provider. */
export function describeModelError(raw: string | undefined): {
  errorCode: string;
  errorMessage?: string;
} {
  const text = raw?.trim() ?? "";
  const http = /^(?:HTTP\s*)?([45]\d{2})\b[\s:]*/iu.exec(text);
  const blocked = getModelContentBlockReason(text);
  const errorCode = blocked
    ? `content_block_${blocked.toLowerCase()}`
    : isModelQuotaExhausted(text)
      ? "quota_exhausted"
      : http
        ? `http_${http[1]}`
        : /\bModel (?:first-content|idle) timeout\b/u.test(text)
          ? "request_timeout"
          : /fetch failed|network|socket|ECONN|ETIMEDOUT|terminated/iu.test(
                text
              )
            ? "network_error"
            : "unknown_error";
  const errorMessage = http
    ? redact(providerMessage(text.slice(http[0].length)))
    : "";
  return { errorCode, ...(errorMessage ? { errorMessage } : {}) };
}

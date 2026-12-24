import type { PromptLocale } from "@deepwrite/contracts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolCall, UserMessage } from "@earendil-works/pi-ai";
import { isAssistantMessage } from "./subagent-helpers";
import { sanitizeSubagentContextMessages } from "./subagent-reply-guard";

function notice(
  call: ToolCall,
  timestamp: number,
  locale: PromptLocale | undefined
): UserMessage {
  const lead =
    locale === "en-US"
      ? `Your last ${call.name} call did not run: its arguments were not valid JSON. Escape straight double quotes inside strings as \\" and send the complete arguments again; do not send an empty call.`
      : `上一次 ${call.name} 调用没有执行：参数不是有效的 JSON。字符串内容里的英文双引号要写成 \\"，或改用中文引号。请按原内容重新提交完整参数，不要提交空参数。`;
  return {
    role: "user",
    content: `${lead}\n${call.argumentsError}`,
    timestamp
  };
}

/**
 * PI stores a call whose arguments were not valid JSON as `{}`, so the model
 * reads its own history as "I called this tool without arguments" and may
 * start doing just that. The provider view drops such a call and reports it
 * as a user message, which still carries the text the model sent. A history
 * without such a call is returned unchanged.
 */
export function withoutMalformedToolCalls(
  messages: readonly AgentMessage[],
  locale?: PromptLocale
): AgentMessage[] {
  // Calls of the current reply only: some endpoints reuse ids across replies.
  const malformed = new Map<string, ToolCall>();
  let found = false;
  const visible: AgentMessage[] = [];
  let notices: UserMessage[] = [];
  for (const message of messages) {
    if (message.role === "toolResult") {
      // Notices wait until every result of the turn is in place: a provider
      // rejects a user message between a call and its result.
      const call = malformed.get(message.toolCallId);
      if (call) notices.push(notice(call, message.timestamp, locale));
      else visible.push(message);
      continue;
    }
    visible.push(...notices);
    notices = [];
    if (!isAssistantMessage(message)) {
      visible.push(message);
      continue;
    }
    malformed.clear();
    const content = message.content.filter((item) => {
      if (item.type !== "toolCall" || !item.argumentsError) return true;
      malformed.set(item.id, item);
      found = true;
      return false;
    });
    visible.push(
      content.length === message.content.length
        ? message
        : { ...message, content }
    );
  }
  if (!found) return visible;
  // A reply left with only its reasoning is rejected by some providers.
  return sanitizeSubagentContextMessages([...visible, ...notices]);
}

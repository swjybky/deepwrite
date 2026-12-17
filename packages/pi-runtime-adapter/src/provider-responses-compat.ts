import { isRecord } from "@deepwrite/shared";

function hasOptionalProperties(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.some(hasOptionalProperties);
  if (!isRecord(schema)) return false;
  if (isRecord(schema.properties)) {
    const required = new Set(
      Array.isArray(schema.required) ? schema.required : []
    );
    if (Object.keys(schema.properties).some((name) => !required.has(name))) {
      return true;
    }
    if (Object.values(schema.properties).some(hasOptionalProperties))
      return true;
  }
  return [
    schema.items,
    schema.anyOf,
    schema.oneOf,
    schema.allOf,
    schema.additionalProperties
  ].some(hasOptionalProperties);
}

/**
 * Pi omits strict on some Responses and Chat Completions routes. Gateways can
 * normalize optional parameters into required ones. Only touch Pi's fresh
 * function envelopes, leaving the original validation schemas and any
 * explicitly selected strict sampling intact.
 */
export function prepareOpenAIToolStrictness(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  let sentStrict = false;
  function visit(tools: unknown) {
    if (!Array.isArray(tools)) return;
    for (const tool of tools) {
      if (!isRecord(tool) || tool.type !== "function") continue;
      const declaration = isRecord(tool.function) ? tool.function : tool;
      if (
        declaration.strict === undefined &&
        hasOptionalProperties(declaration.parameters)
      ) {
        declaration.strict = false;
      }
      if (typeof declaration.strict === "boolean") sentStrict = true;
    }
  }
  visit(payload.tools);
  // Chat Completions providers with mid-conversation tool additions declare
  // those tools on system messages. Assistant tool calls are already history.
  if (Array.isArray(payload.messages)) {
    for (const message of payload.messages) {
      if (isRecord(message) && message.role === "system") visit(message.tools);
    }
  }
  if (Array.isArray(payload.input)) {
    for (const item of payload.input) {
      if (
        isRecord(item) &&
        (item.type === "additional_tools" || item.type === "tool_search_output")
      ) {
        visit(item.tools);
      }
    }
  }
  return sentStrict;
}

// Only an unsupported field warrants removing the flag. Schema validation
// failures (including missing required properties in strict mode) are terminal.
const STRICT_FIELD_REJECTED =
  /(?:(?:unsupported|unknown|unrecognized|unexpected|not supported)\s+(?:request\s+|tool\s+)?(?:parameter|argument|field|property|key)|(?:不支持|无法识别|未知)的?(?:参数|字段))[\s:：]+strict\b(?!\s+(?:mode|schema))|(?:^|[\s:：])strict[\s:：]+(?:is\s+)?(?:not supported|unsupported|not allowed|not permitted|不支持|不允许)/iu;

export function rejectsToolStrictField(error: unknown): boolean {
  const message = isRecord(error)
    ? (error.errorMessage ?? error.message)
    : error;
  if (typeof message !== "string") return false;
  const status = /API error \((\d{3})\)/u.exec(message)?.[1];
  if (status && status !== "400" && status !== "422") return false;
  // Match both tools[0].strict and tools.0.strict, including later declarations.
  return STRICT_FIELD_REJECTED.test(
    message
      .replace(/["'`]/gu, "")
      .replace(
        /\b(?:(?:input|messages)(?:\[\d+\]|\.\d+)\.)?tools(?:\[\d+\]|\.\d+)?\.(?:function\.)?strict\b/giu,
        "strict"
      )
  );
}

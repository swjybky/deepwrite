const QUOTA_CODES =
  /insufficient[_ -]quota|billing[_ -]hard[_ -]limit[_ -]reached|credit[_ -]balance[_ -]too[_ -]low|subscription_sharing_usage_limit_exceeded|(?:Go|Free)UsageLimitError/iu;
const QUOTA_MESSAGES =
  /(?:quota|credits?|(?:account|credit) balance).{0,40}(?:exhausted|depleted|insufficient|too low|run out)|(?:insufficient|not enough|out of).{0,20}(?:quota|credits?|balance|budget)|(?:monthly|weekly|daily) usage limit (?:reached|exceeded)|(?:额度|配额|余额|点数|用量).{0,12}(?:不足|耗尽|用完|用尽|已达上限|已超|超限)/iu;
const QUOTA_EXCEEDED =
  /quota (?:has been )?exceeded|exceeded your current quota/iu;
const RATE_LIMIT =
  /rate.?limit|per (?:minute|second)|requests? per|tokens? per/iu;

const CONTENT_BLOCK_CODE =
  /^(PROHIBITED_CONTENT|SAFETY|BLOCKLIST|SPII|RECITATION|content_filter)$/iu;
const CONTENT_BLOCK_MESSAGE =
  /(?:Provider (?:stopped with|finish_reason):\s*|["'](?:finishReason|finish_reason|blockReason)["']\s*:\s*["'])(PROHIBITED_CONTENT|SAFETY|BLOCKLIST|SPII|RECITATION|content_filter)\b/iu;
const CONTENT_BLOCK_MARKER =
  /\b(PROHIBITED_CONTENT|(?:output_)?content_filter)\b/iu;
const OUTPUT_CONTENT_BLOCK_MESSAGE =
  /\bOutput data may contain inappropriate content\b/iu;

const DEVELOPER_ROLE_REJECTED =
  /(?:\brole\b|角色)[^.\n]{0,80}['"`]?\bdeveloper\b['"`]?[^.\n]{0,80}(?:invalid|unsupported|not\s+support(?:ed)?|not\s+allowed|unknown|unrecognized|illegal|unexpected|must\s+be|should\s+be|one\s+of|permitted|expected|enum|不支持|无效|非法|不允许)|(?:invalid|unsupported|not\s+support(?:ed)?|not\s+allowed|unknown|unrecognized|illegal|unexpected|不支持|无效|非法|不允许)[^.\n]{0,80}(?:\brole\b|角色)[^.\n]{0,40}['"`]?\bdeveloper\b['"`]?|(?:invalid|unsupported|not\s+support(?:ed)?|not\s+allowed|unknown|unrecognized|illegal|unexpected|不支持|无效|非法|不允许)[^.\n]{0,40}['"`]?\bdeveloper\b['"`]?[^.\n]{0,40}(?:\brole\b|角色)|['"`]?\bdeveloper\b['"`]?\s+(?:role\s+)?is\s+not\s+(?:a\s+valid|supported|allowed|one\s+of\b)|(?:\brole\b|messages(?:\[\d+\]|\.\d+)?\.role)[^.\n]{0,120}(?:must\s+be\s+one\s+of|should\s+be|permitted|expected|supported\s+values(?:\s+are)?)\s*:?\s*[[(]?\s*['"]?system['"]?\s*(?:,|\|)\s*['"]?user['"]?\s*(?:,|\|)\s*['"]?assistant['"]?/iu;

const GATEWAY_TIMEOUT_524 =
  /\bhttp\s*524\b|\(http\s*524\)|\berror(?:\s+code)?\s*[:=]?\s*524\b|\bstatus(?:\s*code)?\s*[:=]?\s*524\b|\b(?:failed|error|status|returned)\s*\(\s*(?:http\s*)?524\s*\)|\b524\s*:\s*a\s+timeout\s+occurred\b|\b524\s+(?:a\s+timeout\s+occurred|status\s+code|gateway\s+time[\s-]?out|origin\s+time[\s-]?out|timeout)\b|\bcloudflare\b[^.\n]{0,80}\b524\b|^524(?:\s*$|\s*[:<{[]|\s+(?:a\s+timeout\b|timeout\b|gateway\b|origin\b|status\b|error\b|cloudflare\b))/iu;

const GATEWAY_TIMEOUT_504 =
  /\bhttp\s*504\b|\(http\s*504\)|\berror(?:\s+code)?\s*[:=]?\s*504\b|\bstatus(?:\s*code)?\s*[:=]?\s*504\b|\b(?:failed|error|status|returned)\s*\(\s*(?:http\s*)?504\s*\)|\b504\s*:\s*gateway\s+time[\s-]?out\b|\b504\s+(?:gateway\s+time[\s-]?out|status\s+code|timeout|time[\s-]?out)\b|^504(?:\s*$|\s*[:<{[]|\s+(?:gateway\b|timeout\b|time[\s-]?out\b|status\b|error\b|等待))/iu;

const MODEL_REQUEST_TIMEOUT =
  /\bModel (first-content|idle) timeout \((\d+) ms\)/u;

/** Content restrictions remain terminal even inside a transient gateway error. */
export function getModelContentBlockReason(
  cause: unknown,
  depth = 0
): string | undefined {
  if (typeof cause === "string") {
    const match =
      CONTENT_BLOCK_CODE.exec(cause.trim()) ??
      CONTENT_BLOCK_MESSAGE.exec(cause) ??
      CONTENT_BLOCK_MARKER.exec(cause);
    if (match?.[1]) return match[1].toUpperCase();
    return OUTPUT_CONTENT_BLOCK_MESSAGE.test(cause)
      ? "OUTPUT_CONTENT_FILTER"
      : undefined;
  }
  if (!cause || typeof cause !== "object" || depth >= 4) return undefined;
  const value = cause as Record<string, unknown>;
  for (const part of [
    value.rawStopReason,
    value.finishReason,
    value.blockReason,
    value.code,
    value.type,
    value.errorMessage,
    value.message,
    value.error,
    value.cause
  ]) {
    const reason = getModelContentBlockReason(part, depth + 1);
    if (reason) return reason;
  }
  return undefined;
}

/** Account exhaustion needs user action; a transient request throttle does not. */
export function isModelQuotaExhausted(cause: unknown, depth = 0): boolean {
  if (typeof cause === "string")
    return (
      QUOTA_CODES.test(cause) ||
      QUOTA_MESSAGES.test(cause) ||
      (QUOTA_EXCEEDED.test(cause) && !RATE_LIMIT.test(cause))
    );
  if (!cause || typeof cause !== "object" || depth >= 4) return false;
  const value = cause as {
    code?: unknown;
    type?: unknown;
    message?: unknown;
    error?: unknown;
    cause?: unknown;
  };
  return [value.code, value.type, value.message, value.error, value.cause].some(
    (part) => isModelQuotaExhausted(part, depth + 1)
  );
}

/**
 * Some OpenAI-compatible endpoints reject the `developer` instruction role
 * used for reasoning models and require `system` instead.
 */
export function isUnsupportedDeveloperRoleError(
  cause: unknown,
  depth = 0
): boolean {
  if (typeof cause === "string") {
    return DEVELOPER_ROLE_REJECTED.test(cause);
  }
  if (!cause || typeof cause !== "object" || depth >= 4) return false;
  const value = cause as Record<string, unknown>;
  return [
    value.code,
    value.type,
    value.errorMessage,
    value.message,
    value.error,
    value.cause,
    value.details
  ].some((part) => isUnsupportedDeveloperRoleError(part, depth + 1));
}

function matchesGatewayTimeoutStatus(
  cause: unknown,
  status: 504 | 524,
  pattern: RegExp,
  depth = 0
): boolean {
  if (typeof cause === "string") {
    return pattern.test(cause.trim());
  }
  if (!cause || typeof cause !== "object" || depth >= 4) return false;
  const value = cause as Record<string, unknown>;
  if (value.status === status || value.statusCode === status) return true;
  return [
    value.code,
    value.type,
    value.errorMessage,
    value.message,
    value.error,
    value.cause,
    value.details
  ].some((part) =>
    matchesGatewayTimeoutStatus(part, status, pattern, depth + 1)
  );
}

/**
 * Cloudflare / relay HTTP 524 indicates the upstream origin did not reply
 * before the proxy's fixed timeout window elapsed.
 */
export function isGatewayTimeout524Error(cause: unknown, depth = 0): boolean {
  return matchesGatewayTimeoutStatus(cause, 524, GATEWAY_TIMEOUT_524, depth);
}

/** HTTP 504 Gateway Timeout returned by an upstream proxy or relay. */
export function isGatewayTimeout504Error(cause: unknown, depth = 0): boolean {
  return matchesGatewayTimeoutStatus(cause, 504, GATEWAY_TIMEOUT_504, depth);
}

/** Parses per-request first-content or idle watchdog timeout diagnostics. */
export function parseModelRequestTimeout(
  cause: unknown,
  depth = 0
): { phase: "first-content" | "idle"; timeoutMs: number } | undefined {
  if (typeof cause === "string") {
    const match = MODEL_REQUEST_TIMEOUT.exec(cause);
    if (!match || (match[1] !== "first-content" && match[1] !== "idle")) {
      return undefined;
    }
    const timeoutMs = Number(match[2]);
    return Number.isFinite(timeoutMs) && timeoutMs > 0
      ? { phase: match[1], timeoutMs }
      : undefined;
  }
  if (!cause || typeof cause !== "object" || depth >= 4) return undefined;
  const value = cause as Record<string, unknown>;
  for (const part of [
    value.errorMessage,
    value.message,
    value.error,
    value.cause
  ]) {
    const parsed = parseModelRequestTimeout(part, depth + 1);
    if (parsed) return parsed;
  }
  return undefined;
}

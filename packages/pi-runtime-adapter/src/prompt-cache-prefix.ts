export interface SystemPromptCacheParts {
  staticPrefix: string;
  dynamicSuffix: string;
  full: string;
}

/**
 * Joins static prefix sections before dynamic suffix sections so KV-cache
 * prefixes stay byte-identical across turns while preserving v2.0.2
 * instruction precedence (static team instructions before dynamic turn
 * context, turn skills, and user directives).
 */
export function assembleSystemPromptForCache(input: {
  staticSections: readonly (string | undefined)[];
  dynamicSections?: readonly (string | undefined)[];
}): SystemPromptCacheParts {
  const staticPrefix = input.staticSections
    .map((section) => section?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  const dynamicSuffix = (input.dynamicSections ?? [])
    .map((section) => section?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  const full = [staticPrefix, dynamicSuffix].filter(Boolean).join("\n\n");
  return { staticPrefix, dynamicSuffix, full };
}

/**
 * Returns a stably sorted copy of tool definitions by tool name so provider
 * tool schemas never jitter across turns due to mount-order drift.
 */
export function sortToolsDeterministically<T extends { name: string }>(
  tools: readonly T[]
): T[] {
  return [...tools].sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Computes the common prefix ratio (0..1) between two serialized prompt or
 * request payloads for prompt-cache eligibility verification.
 */
export function computeSharedPrefixRatio(
  first: string,
  second: string
): number {
  const maxLen = Math.max(first.length, second.length);
  if (maxLen === 0) return 1;
  const minLen = Math.min(first.length, second.length);
  let matched = 0;
  while (
    matched < minLen &&
    first.charCodeAt(matched) === second.charCodeAt(matched)
  ) {
    matched += 1;
  }
  return matched / maxLen;
}

export interface WriteToolPreviewSource {
  args?: unknown;
  argumentsText?: string;
}

const SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t"
};

type StreamableField = "text" | "content" | "body" | "new_text";

const FIELD_PATTERNS: Record<StreamableField, RegExp> = {
  text: /"text"\s*:\s*"/g,
  content: /"content"\s*:\s*"/g,
  body: /"body"\s*:\s*"/g,
  new_text: /"new_text"\s*:\s*"/g
};

const FIELD_ORDER: readonly StreamableField[] = [
  "text",
  "content",
  "body",
  "new_text"
];

function decodeJsonStringFragment(source: string): string {
  let result = "";
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    if (character !== "\\") {
      result += character;
      continue;
    }
    const escaped = source[index + 1];
    if (escaped === undefined) break;
    index += 1;
    if (escaped === "u") {
      const code = source.slice(index + 1, index + 5);
      if (/^[0-9a-fA-F]{4}$/.test(code)) {
        result += String.fromCharCode(Number.parseInt(code, 16));
        index += 4;
      }
      continue;
    }
    result += SIMPLE_ESCAPES[escaped] ?? escaped;
  }
  return result;
}

function findFieldStart(
  source: string,
  field: StreamableField,
  fromIndex: number
): number | undefined {
  const pattern = FIELD_PATTERNS[field];
  pattern.lastIndex = Math.max(0, fromIndex);
  const match = pattern.exec(source);
  if (!match) return undefined;
  return match.index + match[0].length;
}

function streamedStringFieldBounds(
  source: string,
  field: StreamableField,
  fromIndex: number
): { start: number; end: number; closed: boolean } | undefined {
  const start = findFieldStart(source, field, fromIndex);
  if (start === undefined) return undefined;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      return { start, end: index, closed: true };
    }
  }
  return { start, end: source.length, closed: false };
}

function streamedStringField(source: string, field: StreamableField): string {
  const bounds = streamedStringFieldBounds(source, field, 0);
  if (!bounds) return "";
  return decodeJsonStringFragment(source.slice(bounds.start, bounds.end));
}

function streamedStringFields(
  source: string,
  field: StreamableField
): string[] {
  const values: string[] = [];
  let fromIndex = 0;
  while (fromIndex < source.length) {
    const bounds = streamedStringFieldBounds(source, field, fromIndex);
    if (!bounds) break;
    values.push(
      decodeJsonStringFragment(source.slice(bounds.start, bounds.end))
    );
    if (!bounds.closed) break;
    fromIndex = bounds.end + 1;
  }
  return values;
}

function completedReplacementText(replacements: unknown[]): string {
  return replacements
    .flatMap((replacement) =>
      replacement &&
      typeof replacement === "object" &&
      typeof (replacement as Record<string, unknown>).new_text === "string"
        ? [(replacement as Record<string, unknown>).new_text as string]
        : []
    )
    .join("\n\n");
}

function completedSectionText(sections: unknown[]): string {
  return sections
    .flatMap((section) => {
      if (!section || typeof section !== "object") return [];
      const value = section as Record<string, unknown>;
      return [
        [
          typeof value.title === "string" ? `## ${value.title}` : "",
          typeof value.body === "string" ? value.body : ""
        ]
          .filter(Boolean)
          .join("\n")
      ];
    })
    .join("\n\n");
}

function completedArgsText(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const record = args as Record<string, unknown>;
  if (typeof record.text === "string") return record.text;
  if (typeof record.content === "string") return record.content;
  if (Array.isArray(record.replacements)) {
    return completedReplacementText(record.replacements);
  }
  if (Array.isArray(record.sections)) {
    return completedSectionText(record.sections);
  }
  return undefined;
}

/**
 * Visible write-tool preview and character count.
 *
 * Completed args keep their full replacement list. While arguments are still
 * streaming, every `new_text` already present in the partial JSON is included
 * so later replacements keep accumulating instead of waiting for the tool end.
 */
export function writeToolText(tool: WriteToolPreviewSource): string {
  const completed = completedArgsText(tool.args);
  if (completed !== undefined) return completed;
  const source = tool.argumentsText ?? "";
  return (
    streamedStringField(source, "text") ||
    streamedStringField(source, "content") ||
    streamedStringField(source, "body") ||
    streamedStringFields(source, "new_text").join("\n\n")
  );
}

/**
 * Incremental cursor decoder for streaming write-tool JSON arguments.
 * Avoids O(N^2) rescanning/re-decoding across streaming frames.
 */
export function createIncrementalWriteToolPreview() {
  let lastSource = "";
  let activeField: StreamableField | null = null;
  let scanPos = 0;
  let inString = false;
  let finishedSingle = false;
  let pendingEscape = false;
  let pendingUnicode: string | null = null;
  let completedValues: string[] = [];
  let currentValue = "";
  let hasOpenValue = false;
  let cachedResult = "";

  function reset(): void {
    lastSource = "";
    activeField = null;
    scanPos = 0;
    inString = false;
    finishedSingle = false;
    pendingEscape = false;
    pendingUnicode = null;
    completedValues = [];
    currentValue = "";
    hasOpenValue = false;
    cachedResult = "";
  }

  function decodeOpenString(source: string): void {
    let appended = "";
    while (scanPos < source.length) {
      const ch = source[scanPos]!;
      scanPos += 1;
      if (pendingUnicode !== null) {
        if (/^[0-9a-fA-F]$/.test(ch)) {
          pendingUnicode += ch;
          if (pendingUnicode.length === 4) {
            appended += String.fromCharCode(
              Number.parseInt(pendingUnicode, 16)
            );
            pendingUnicode = null;
          }
          continue;
        }
        // Invalid or truncated unicode escape: reprocess current char normally.
        pendingUnicode = null;
        scanPos -= 1;
        continue;
      }
      if (pendingEscape) {
        pendingEscape = false;
        if (ch === "u") {
          pendingUnicode = "";
        } else {
          appended += SIMPLE_ESCAPES[ch] ?? ch;
        }
        continue;
      }
      if (ch === "\\") {
        pendingEscape = true;
        continue;
      }
      if (ch === '"') {
        if (appended) currentValue += appended;
        completedValues.push(currentValue);
        currentValue = "";
        inString = false;
        hasOpenValue = false;
        if (activeField !== "new_text") {
          finishedSingle = true;
        }
        return;
      }
      appended += ch;
    }
    if (appended) currentValue += appended;
  }

  function advance(source: string): void {
    if (finishedSingle) return;
    if (activeField === null) {
      const searchFrom = Math.max(0, scanPos - 24);
      for (const field of FIELD_ORDER) {
        const start = findFieldStart(source, field, searchFrom);
        if (start !== undefined) {
          activeField = field;
          scanPos = start;
          inString = true;
          hasOpenValue = true;
          break;
        }
      }
      if (activeField === null) {
        scanPos = source.length;
        return;
      }
    }

    while (scanPos <= source.length && !finishedSingle) {
      if (inString) {
        decodeOpenString(source);
        if (inString || finishedSingle) break;
      }
      if (activeField === "new_text") {
        const nextStart = findFieldStart(source, "new_text", scanPos);
        if (nextStart === undefined) {
          // Keep a small overlap window so a partial `"new_text":"` across chunks matches next time.
          scanPos = Math.max(scanPos, source.length - 24);
          break;
        }
        scanPos = nextStart;
        inString = true;
        hasOpenValue = true;
      } else {
        break;
      }
    }
  }

  function buildResult(): string {
    if (activeField === "new_text") {
      if (!hasOpenValue) return completedValues.join("\n\n");
      return completedValues.length
        ? `${completedValues.join("\n\n")}\n\n${currentValue}`
        : currentValue;
    }
    if (completedValues.length > 0) return completedValues[0]!;
    return hasOpenValue ? currentValue : "";
  }

  function update(tool: WriteToolPreviewSource): string {
    const completed = completedArgsText(tool.args);
    if (completed !== undefined) {
      if (lastSource) reset();
      return completed;
    }
    const source = tool.argumentsText ?? "";
    if (source === lastSource) return cachedResult;
    if (!source) {
      reset();
      return "";
    }
    if (!lastSource || !source.startsWith(lastSource)) {
      reset();
    }
    advance(source);
    lastSource = source;
    cachedResult = buildResult();
    return cachedResult;
  }

  return { update, reset };
}

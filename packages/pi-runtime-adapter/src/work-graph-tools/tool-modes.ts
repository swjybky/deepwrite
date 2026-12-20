import { isRecord } from "@deepwrite/shared";

/**
 * Graph contracts store flags as booleans, but agent tools expose explicit
 * string modes instead (see workspace-boolean-tool-parameters.test.ts).
 * These helpers translate at the tool boundary only.
 */
const MODES = {
  pinned: { key: "pin_state", on: "pinned", off: "free" },
  directed: { key: "direction", on: "directed", off: "undirected" },
  sourceMissing: { key: "source_status", on: "missing", off: "present" }
} as const;
type StoredFlag = keyof typeof MODES;
const STORED_BY_TOOL_KEY = new Map(
  Object.entries(MODES).map(([stored, mode]) => [
    mode.key as string,
    stored as StoredFlag
  ])
);

function storedFlag(key: string): StoredFlag | undefined {
  return Object.prototype.hasOwnProperty.call(MODES, key)
    ? (key as StoredFlag)
    : undefined;
}

/** Rewrite boolean properties of a JSON Schema `properties` map. */
export function toolModeProperties(
  properties: Record<string, unknown>,
  required: unknown
): { properties: Record<string, unknown>; required?: unknown } {
  const output: Record<string, unknown> = {};
  const renamed = new Map<string, string>();
  for (const [key, schema] of Object.entries(properties)) {
    const flag = storedFlag(key);
    if (flag && isRecord(schema) && schema.type === "boolean") {
      const { type: _type, ...rest } = schema;
      const mode = MODES[flag];
      output[mode.key] = { ...rest, type: "string", enum: [mode.on, mode.off] };
      renamed.set(key, mode.key);
      continue;
    }
    output[key] = schema;
  }
  return {
    properties: output,
    ...(Array.isArray(required)
      ? {
          required: required.map((key) =>
            typeof key === "string" ? (renamed.get(key) ?? key) : key
          )
        }
      : required === undefined
        ? {}
        : { required })
  };
}

/** Stored graph data → tool-facing shape, so reads match what patches use. */
export function toToolModes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toToolModes);
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const flag = storedFlag(key);
    if (flag && typeof child === "boolean") {
      const mode = MODES[flag];
      output[mode.key] = child ? mode.on : mode.off;
      continue;
    }
    output[key] = toToolModes(child);
  }
  return output;
}

/** Tool arguments → stored contract shape before zod validation. */
export function fromToolModes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromToolModes);
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const flag = STORED_BY_TOOL_KEY.get(key);
    if (flag) {
      const mode = MODES[flag];
      if (child === mode.on || child === mode.off) {
        output[flag] = child === mode.on;
        continue;
      }
    }
    output[key] = fromToolModes(child);
  }
  return output;
}

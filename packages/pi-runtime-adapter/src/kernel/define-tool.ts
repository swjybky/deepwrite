import type {
  AgentTool,
  AgentToolParams,
  AgentToolResult
} from "@earendil-works/pi-agent-core";
import { parseJsonWithRepair } from "@earendil-works/pi-ai";
import { isRecord } from "@deepwrite/shared";
import type { TSchema } from "typebox";
import { piStrictToolSampling } from "../pi-tool-schema";

function unionBranches(
  schema: Record<string, unknown>
): Record<string, unknown>[] {
  const branches: Record<string, unknown>[] = [];
  for (const key of ["anyOf", "oneOf"] as const) {
    const list = schema[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (isRecord(item)) branches.push(item);
    }
  }
  return branches;
}

function schemaAcceptsString(schema: unknown): boolean {
  if (!isRecord(schema)) return false;
  if (schema.type === "string") return true;
  if (Array.isArray(schema.type) && schema.type.includes("string")) return true;
  return unionBranches(schema).some(schemaAcceptsString);
}

function findObjectBranch(
  schema: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (schema.type === "object" || isRecord(schema.properties)) return schema;
  if (Array.isArray(schema.type) && schema.type.includes("object")) {
    return schema;
  }
  for (const branch of unionBranches(schema)) {
    const found = findObjectBranch(branch);
    if (found) return found;
  }
  return undefined;
}

function findArrayBranch(
  schema: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (schema.type === "array" || schema.items !== undefined) return schema;
  if (Array.isArray(schema.type) && schema.type.includes("array")) {
    return schema;
  }
  for (const branch of unionBranches(schema)) {
    const found = findArrayBranch(branch);
    if (found) return found;
  }
  return undefined;
}

function tryParseStructuredJson(
  raw: string,
  expectsObject: boolean,
  expectsArray: boolean
): unknown {
  let current: unknown = raw;
  for (let depth = 0; typeof current === "string" && depth < 3; depth += 1) {
    const trimmed = current.trim();
    if (
      !trimmed.startsWith("{") &&
      !trimmed.startsWith("[") &&
      !trimmed.startsWith('"')
    ) {
      break;
    }
    try {
      current = parseJsonWithRepair(trimmed);
    } catch {
      return raw;
    }
  }
  if (expectsObject && isRecord(current)) return current;
  if (expectsArray && Array.isArray(current)) return current;
  return raw;
}

/**
 * Unwraps JSON-stringified object/array tool arguments guided by the tool's
 * JSON Schema so string-typed fields (such as prose or summaries) are never
 * altered.
 */
export function repairStructuredToolArguments(
  value: unknown,
  schema: unknown
): unknown {
  if (!isRecord(schema)) return value;
  const acceptsString = schemaAcceptsString(schema);
  const objectBranch = findObjectBranch(schema);
  const arrayBranch = findArrayBranch(schema);

  let current = value;
  if (
    typeof current === "string" &&
    !acceptsString &&
    (objectBranch !== undefined || arrayBranch !== undefined)
  ) {
    current = tryParseStructuredJson(
      current,
      objectBranch !== undefined,
      arrayBranch !== undefined
    );
  }

  if (isRecord(current) && objectBranch && isRecord(objectBranch.properties)) {
    let copied: Record<string, unknown> | undefined;
    for (const [key, propertySchema] of Object.entries(
      objectBranch.properties
    )) {
      if (!Object.prototype.hasOwnProperty.call(current, key)) continue;
      const original = current[key];
      const repaired = repairStructuredToolArguments(original, propertySchema);
      if (repaired !== original) {
        copied ??= { ...current };
        copied[key] = repaired;
      }
    }
    return copied ?? current;
  }

  if (Array.isArray(current) && arrayBranch && isRecord(arrayBranch.items)) {
    let copied: unknown[] | undefined;
    for (let index = 0; index < current.length; index += 1) {
      const original = current[index];
      const repaired = repairStructuredToolArguments(
        original,
        arrayBranch.items
      );
      if (repaired !== original) {
        copied ??= [...current];
        copied[index] = repaired;
      }
    }
    return copied ?? current;
  }

  return current;
}

export function defineTool<T extends TSchema, Details>(definition: {
  name: string;
  label: string;
  description: string;
  parameters: T;
  execute: (
    toolCallId: string,
    params: AgentToolParams<T>,
    signal?: AbortSignal
  ) => Promise<AgentToolResult<Details>>;
  executionMode?: AgentTool["executionMode"];
}): AgentTool<T, Details> {
  return {
    name: definition.name,
    label: definition.label,
    description: definition.description,
    parameters: definition.parameters,
    ...piStrictToolSampling(definition.parameters),
    prepareArguments: (args) =>
      repairStructuredToolArguments(
        args,
        definition.parameters
      ) as AgentToolParams<T>,
    execute: definition.execute,
    ...(definition.executionMode
      ? { executionMode: definition.executionMode }
      : {})
  };
}

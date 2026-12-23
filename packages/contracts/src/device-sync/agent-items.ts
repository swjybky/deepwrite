import { z } from "zod";
import {
  AgentTeamProfileIdSchema,
  AgentTeamProfileSchema
} from "../agent-team-catalog";
import { isBuiltinAgentTeamId } from "../builtin-catalog";
import { DwPresetSchema, DW_PRESET_LIMITS } from "../dw-preset";
import type { SyncItem } from "./schemas";
import { stableSyncJson } from "./value";

export const AGENT_SYNC_KINDS = [
  "dw-preset",
  "agent-team",
  "team-default",
  "team-binding"
] as const;
export type AgentSyncKind = (typeof AGENT_SYNC_KINDS)[number];
export type AgentSyncItem = SyncItem & { kind: AgentSyncKind };
export function isAgentSyncItem<T extends Pick<SyncItem, "kind">>(
  item: T
): item is T & { kind: AgentSyncKind } {
  return AGENT_SYNC_KINDS.some((kind) => kind === item.kind);
}
export function isAgentSyncKey(key: string): boolean {
  return AGENT_SYNC_KINDS.some((kind) => key.startsWith(kind + ":"));
}
/**
 * Each device keeps its own default teams. Older clients still publish them in
 * the shared index, so the kind stays readable while the engine skips its keys.
 */
export function isDeviceLocalSyncKey(key: string): boolean {
  return key.startsWith("team-default:");
}
const workspace = z.enum(["short", "script", "long", "wemedia"]);
const bindingSchema = z.strictObject({
  workspaceType: workspace,
  teamIds: z
    .array(AgentTeamProfileIdSchema)
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length)
});
const invalid = () => new Error("预设、团队或绑定的同步数据无效。");

export function parseAgentSyncItem(item: SyncItem) {
  const raw = item.files["deepwrite.json"];
  if (!raw || Object.keys(item.files).length !== 1) throw invalid();
  const data: unknown = JSON.parse(raw);
  const kind = item.kind;
  if (kind === "dw-preset") {
    const value = DwPresetSchema.parse(data);
    if (
      value.id !== item.id ||
      value.name !== item.title ||
      new TextEncoder().encode(raw).length > DW_PRESET_LIMITS.fileBytes
    )
      throw invalid();
    return { kind, value } as const;
  }
  if (kind === "agent-team") {
    const value = AgentTeamProfileSchema.parse(data);
    workspace.parse(value.workspaceType);
    if (
      value.id !== item.id ||
      value.name !== item.title ||
      isBuiltinAgentTeamId(value.id) ||
      "isBuiltin" in value ||
      value.marketplaceSource
    )
      throw invalid();
    return { kind, value } as const;
  }
  if (kind === "team-binding") {
    const value = bindingSchema.parse(data);
    if (
      ["__proto__", "constructor", "prototype", "*"].includes(item.id) ||
      !item.id.trim() ||
      item.id.length > 512 ||
      (value.workspaceType !== "long" &&
        value.teamIds.some(isBuiltinAgentTeamId))
    )
      throw invalid();
    return { kind, value } as const;
  }
  throw invalid();
}

export function agentSyncItem(
  kind: AgentSyncKind,
  id: string,
  title: string,
  value: unknown
): AgentSyncItem {
  const item = {
    kind,
    id,
    title,
    files: { "deepwrite.json": stableSyncJson(value) + "\n" }
  };
  parseAgentSyncItem(item);
  return item;
}

/** A member owns its preset snapshot, so deleting or excluding the library copy is safe. */
export function agentSyncDependencies(item: AgentSyncItem): string[] {
  const parsed = parseAgentSyncItem(item);
  if (parsed.kind === "team-binding")
    return [
      (parsed.value.workspaceType === "long" ? "long-book:" : "book:") +
        item.id,
      ...parsed.value.teamIds
        .filter((id) => !isBuiltinAgentTeamId(id))
        .map((id) => "agent-team:" + id)
    ];
  return [];
}

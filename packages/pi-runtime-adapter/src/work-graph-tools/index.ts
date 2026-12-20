import {
  emptyWorkGraphPayload,
  WorkGraphKindSchema,
  WorkGraphProposePatchSchema,
  WorkGraphDocumentSchema,
  type WorkGraphApplyPatchResult,
  type WorkGraphBookRef,
  type WorkGraphIndexManifest,
  type WorkGraphKind,
  type WorkGraphDocument,
  type WorkGraphPatch,
  type WorkGraphSourceCursor,
  type WorkGraphToolDetails,
  type AgentWriteApprovalMode,
  type PromptLocale
} from "@deepwrite/contracts";
import { applyWorkGraphPatch } from "@deepwrite/shared";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { StringEnum } from "../string-enum";
import { fromToolModes, toToolModes, toolModeProperties } from "./tool-modes";

export interface WorkGraphToolBridge {
  list(signal?: AbortSignal): Promise<WorkGraphIndexManifest>;
  read(
    graphId: string,
    signal?: AbortSignal
  ): Promise<WorkGraphDocument | null>;
  create(
    input: { kind: WorkGraphKind; title: string; description?: string },
    signal?: AbortSignal
  ): Promise<WorkGraphDocument>;
  applyPatch(
    input: {
      graphId: string;
      patch: WorkGraphPatch;
      expectedUpdatedAt?: string;
      reason?: string;
    },
    signal?: AbortSignal
  ): Promise<WorkGraphApplyPatchResult>;
  changedSources?(
    graphId: string,
    signal?: AbortSignal
  ): Promise<{ evidence: string; sourceCursor: WorkGraphSourceCursor }>;
  preparseScriptScenes?(signal?: AbortSignal): Promise<string | null>;
}

const target = {
  graph_id: Type.Optional(Type.String({ pattern: "^graph_[a-zA-Z0-9_-]+$" })),
  kind: Type.Optional(StringEnum(WorkGraphKindSchema.options))
};
const readParams = Type.Object({
  ...target,
  include: Type.Optional(
    Type.Array(StringEnum(["changed_sources", "script_scenes"] as const))
  )
});
function normalizePortablePatchSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizePortablePatchSchema);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (
    Array.isArray(record.anyOf) &&
    record.anyOf.length > 0 &&
    record.anyOf.every(
      (branch) =>
        branch &&
        typeof branch === "object" &&
        Object.prototype.hasOwnProperty.call(branch, "const")
    )
  ) {
    const values = record.anyOf.map(
      (branch) => (branch as Record<string, unknown>).const
    );
    const { anyOf: _anyOf, ...rest } = record;
    const first = values[0];
    return {
      ...rest,
      ...(typeof first === "number"
        ? { type: Number.isInteger(first) ? "integer" : "number" }
        : typeof first === "string"
          ? { type: "string" }
          : {}),
      enum: values
    };
  }
  const output: Record<string, unknown> = {};
  const modes =
    record.properties && typeof record.properties === "object"
      ? toolModeProperties(
          record.properties as Record<string, unknown>,
          record.required
        )
      : undefined;
  for (const [key, raw] of Object.entries(record)) {
    if (key === "$schema") continue;
    const child =
      modes && (key === "properties" || key === "required") ? modes[key] : raw;
    if (child === undefined) continue;
    // Draft-7 tuples emit array-form `items`, which OpenAI-compatible
    // providers reject; keep the length bounds and let zod enforce positions.
    if (key === "items" && Array.isArray(child)) {
      const branches = child.map(normalizePortablePatchSchema);
      const unique = branches.filter(
        (branch, index) =>
          branches.findIndex(
            (other) => JSON.stringify(other) === JSON.stringify(branch)
          ) === index
      );
      output.items = unique.length === 1 ? unique[0] : { anyOf: unique };
      output.minItems ??= child.length;
      output.maxItems ??= child.length;
      continue;
    }
    if (key === "const") {
      output.enum = [child];
      if (typeof child === "string" && output.type === undefined) {
        output.type = "string";
      } else if (typeof child === "number" && output.type === undefined) {
        output.type = Number.isInteger(child) ? "integer" : "number";
      }
      continue;
    }
    output[key] = normalizePortablePatchSchema(child);
  }
  return output;
}

const patchSchema = normalizePortablePatchSchema(
  WorkGraphProposePatchSchema.shape.patch.toJSONSchema({
    target: "draft-7"
  })
) as Record<string, unknown>;
const proposeParams = Type.Object({
  ...target,
  title: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
  description: Type.Optional(Type.String()),
  patch: Type.Unsafe<WorkGraphPatch>(patchSchema)
});
function result(text: string, details?: WorkGraphToolDetails) {
  return { content: [{ type: "text" as const, text }], details };
}

export function buildWorkGraphTools({
  book,
  bridge,
  writeApprovalMode,
  promptLocale = "zh-CN"
}: {
  book: WorkGraphBookRef;
  bridge: WorkGraphToolBridge;
  writeApprovalMode: AgentWriteApprovalMode;
  promptLocale?: PromptLocale | undefined;
}): AgentTool[] {
  const en = promptLocale === "en-US";
  const observedCursors = new Map<string, WorkGraphSourceCursor>();
  async function lookup(
    {
      graph_id,
      kind
    }: { graph_id?: string | undefined; kind?: WorkGraphKind | undefined },
    signal?: AbortSignal
  ) {
    if (!graph_id && !kind)
      throw new Error(
        en ? "Provide graph_id or kind." : "请提供 graph_id 或 kind。"
      );
    const id =
      graph_id ??
      (await bridge.list(signal)).graphs.find((g) => g.kind === kind)?.id;
    if (!id) return null;
    const doc = await bridge.read(id, signal);
    if (!doc || (kind && doc.kind !== kind))
      throw new Error(en ? "No matching graph." : "未找到匹配的图谱。");
    return doc;
  }
  const list: AgentTool = {
    name: "graph_list",
    label: en ? "List work graphs" : "列出作品图谱",
    description: en
      ? "List graph IDs, kinds, titles and item counts for this work."
      : "列出本书图谱、类型、标题与节点和关系数量。",
    parameters: Type.Object({}),
    execute: async (_id, _params, signal) =>
      result(JSON.stringify(await bridge.list(signal)))
  };
  const read: AgentTool<typeof readParams> = {
    name: "graph_read",
    label: en ? "Read work graph" : "读取作品图谱",
    description: en
      ? 'Read by graph_id or first matching kind. Add "changed_sources" to include for changed excerpts since sourceCursor. For scripts add "script_scenes" for local scene data.'
      : '按 graph_id 或 kind 读取图谱。增量更新时在 include 中加入 "changed_sources" 获取上次更新后的变更证据；剧本可加入 "script_scenes" 获取本地场次与角色共现。',
    parameters: readParams,
    execute: async (_id, params, signal) => {
      const doc = await lookup(params, signal);
      const include = new Set(params.include ?? []);
      const scenes =
        book.projectType === "script" &&
        (include.has("script_scenes") ||
          (doc?.kind ?? params.kind) === "world_map")
          ? await bridge.preparseScriptScenes?.(signal)
          : null;
      let changedEvidence: string | null = null;
      if (include.has("changed_sources") && doc && bridge.changedSources) {
        const changed = await bridge.changedSources(doc.id, signal);
        observedCursors.set(doc.id, changed.sourceCursor);
        changedEvidence = changed.evidence
          ? (en
              ? "Changed sources since last update:\n"
              : "上次更新后的变更证据：\n") + changed.evidence
          : en
            ? "No source documents changed since last update."
            : "上次更新后正文与设定文件无新增改动。";
      }
      return result(
        [JSON.stringify(toToolModes(doc)), changedEvidence, scenes]
          .filter(Boolean)
          .join("\n")
      );
    }
  };
  const propose: AgentTool<typeof proposeParams> = {
    name: "graph_propose_patch",
    label: en ? "Propose graph changes" : "提议更新图谱",
    description: en
      ? 'Submit an incremental graph patch by graph_id or kind. A missing kind match creates a graph. Use origin agent; keep pin_state "pinned" coordinates and suppressedKeys.'
      : '按 graph_id 或 kind 提交图谱增量补丁，无同类图时新建。使用 agent 来源，保留 pin_state 为 "pinned" 的坐标和 suppressedKeys。',
    parameters: proposeParams,
    executionMode: "sequential",
    execute: async (_id, raw, signal) => {
      const params = WorkGraphProposePatchSchema.parse(fromToolModes(raw));
      const { patch } = params;
      const existing = await lookup(params, signal);
      const kind = existing?.kind ?? WorkGraphKindSchema.parse(params.kind);
      const titles = {
        character_relation: en ? "Character Graph" : "人物关系图",
        faction_relation: en ? "Faction Graph" : "势力关系图",
        world_map:
          book.projectType === "script"
            ? en
              ? "Scene Map"
              : "场景地理图"
            : en
              ? "World Map"
              : "地理图",
        custom_network: en ? "Custom Graph" : "自定义图谱"
      };
      const title = existing?.title ?? (params.title?.trim() || titles[kind]);
      const metadata = {
        kind,
        title,
        ...(params.description ? { description: params.description } : {})
      };
      let sourceCursor = existing
        ? observedCursors.get(existing.id)
        : undefined;
      if (!sourceCursor && existing && bridge.changedSources) {
        try {
          sourceCursor = (await bridge.changedSources(existing.id, signal))
            .sourceCursor;
          observedCursors.set(existing.id, sourceCursor);
        } catch {
          // Proceed without cursor if source snapshot is unavailable.
        }
      }
      const patchWithCursor: WorkGraphPatch = sourceCursor
        ? { ...patch, sourceCursor }
        : patch;
      const beforePayload = existing?.payload ?? emptyWorkGraphPayload(kind);
      const now = new Date().toISOString();
      const preview = applyWorkGraphPatch(
        existing ?? {
          ...metadata,
          id: "graph_preview",
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
          sourceCursor: { lastUpdatedAt: now, documentHashes: {} },
          suppressedKeys: [],
          payload: beforePayload
        },
        patchWithCursor,
        { locale: promptLocale }
      );
      WorkGraphDocumentSchema.parse(preview.document);
      const common = {
        book,
        graphKind: kind,
        title,
        summary: patchWithCursor.summary,
        diffStats: preview.diffStats,
        summaryLines: preview.summaryLines
      };
      if (writeApprovalMode !== "auto-approve") {
        return result(
          [en ? "Awaiting approval" : "等待审批", ...preview.summaryLines].join(
            "\n"
          ),
          {
            ...common,
            kind: "work-graph-patch-proposal",
            ...(existing
              ? { graphId: existing.id, expectedUpdatedAt: existing.updatedAt }
              : {}),
            ...(metadata.description
              ? { description: metadata.description }
              : {}),
            beforePayload,
            patch: patchWithCursor
          }
        );
      }
      const graphId =
        existing?.id ?? (await bridge.create(metadata, signal)).id;
      const committed = await bridge.applyPatch(
        {
          graphId,
          patch: patchWithCursor,
          ...(existing ? { expectedUpdatedAt: existing.updatedAt } : {})
        },
        signal
      );
      const summaryLines = en ? committed.summaryLines : preview.summaryLines;
      return result([en ? "Applied" : "已应用", ...summaryLines].join("\n"), {
        ...common,
        kind: "work-graph-patch-applied",
        graphId,
        patch: patchWithCursor,
        beforePayload,
        diffStats: committed.diffStats,
        summaryLines
      });
    }
  };
  return [list, read, propose];
}

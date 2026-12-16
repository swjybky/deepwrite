import {
  emptyWorkGraphPayload,
  WorkGraphKindSchema,
  WorkGraphProposePatchSchema,
  WorkGraphDocumentSchema,
  type WorkGraphApplyPatchResult,
  type WorkGraphAutoUpdateTrigger,
  type WorkGraphBookRef,
  type WorkGraphIndexManifest,
  type WorkGraphKind,
  type WorkGraphDocument,
  type WorkGraphPatch,
  type WorkGraphToolDetails,
  type AgentWriteApprovalMode,
  type PromptLocale
} from "@deepwrite/contracts";
import { applyWorkGraphPatch } from "@deepwrite/shared";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { StringEnum } from "../string-enum";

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
      stageOnly?: boolean;
      trigger?: WorkGraphAutoUpdateTrigger;
      reason?: string;
    },
    signal?: AbortSignal
  ): Promise<WorkGraphApplyPatchResult>;
  preparseScriptScenes?(signal?: AbortSignal): Promise<string | null>;
}

const target = {
  graph_id: Type.Optional(Type.String({ pattern: "^graph_[a-zA-Z0-9_-]+$" })),
  kind: Type.Optional(StringEnum(WorkGraphKindSchema.options))
};
const readParams = Type.Object({
  ...target,
  include_script_scenes: Type.Optional(Type.Boolean())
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
  for (const [key, child] of Object.entries(record)) {
    if (key === "$schema") continue;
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
      ? "List graph IDs, kinds, counts, pending changes and update settings for this work."
      : "列出本书图谱、节点和关系数量、待确认状态与更新策略。",
    parameters: Type.Object({}),
    execute: async (_id, _params, signal) =>
      result(JSON.stringify(await bridge.list(signal)))
  };
  const read: AgentTool<typeof readParams> = {
    name: "graph_read",
    label: en ? "Read work graph" : "读取作品图谱",
    description: en
      ? "Read by graph_id or first matching kind. For scripts request local scene and co-occurrence data with include_script_scenes."
      : "按 graph_id 或 kind 读取图谱。剧本可用 include_script_scenes 获取本地场次与角色共现。",
    parameters: readParams,
    execute: async (_id, params, signal) => {
      const doc = await lookup(params, signal);
      const scenes =
        book.projectType === "script" &&
        (params.include_script_scenes ||
          (doc?.kind ?? params.kind) === "world_map")
          ? await bridge.preparseScriptScenes?.(signal)
          : null;
      return result([JSON.stringify(doc), scenes].filter(Boolean).join("\n"));
    }
  };
  const propose: AgentTool<typeof proposeParams> = {
    name: "graph_propose_patch",
    label: en ? "Propose graph changes" : "提议更新图谱",
    description: en
      ? "Submit an incremental graph patch by graph_id or kind. A missing kind match creates a graph. Use origin agent, preserve pinned coordinates and suppressedKeys."
      : "按 graph_id 或 kind 提交图谱增量补丁，无同类图时新建。使用 agent 来源，保留 pinned 坐标和 suppressedKeys。",
    parameters: proposeParams,
    executionMode: "sequential",
    execute: async (_id, raw, signal) => {
      const params = WorkGraphProposePatchSchema.parse(raw);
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
          payload: emptyWorkGraphPayload(kind)
        },
        patch,
        { locale: promptLocale }
      );
      WorkGraphDocumentSchema.parse(preview.document);
      const common = {
        book,
        graphKind: kind,
        title,
        summary: patch.summary,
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
            ...(existing ? { graphId: existing.id } : {}),
            ...(metadata.description
              ? { description: metadata.description }
              : {}),
            patch
          }
        );
      }
      const graphId =
        existing?.id ?? (await bridge.create(metadata, signal)).id;
      const committed = await bridge.applyPatch({ graphId, patch }, signal);
      const summaryLines = en ? committed.summaryLines : preview.summaryLines;
      return result([en ? "Applied" : "已应用", ...summaryLines].join("\n"), {
        ...common,
        kind: "work-graph-patch-applied",
        graphId,
        diffStats: committed.diffStats,
        summaryLines
      });
    }
  };
  return [list, read, propose];
}

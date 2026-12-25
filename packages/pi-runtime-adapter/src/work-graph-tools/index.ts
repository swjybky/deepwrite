import {
  emptyWorkGraphPayload,
  WorkGraphDocumentSchema,
  type AgentWriteApprovalMode,
  type PromptLocale,
  type WorkGraphApplyPatchResult,
  type WorkGraphBookRef,
  type WorkGraphDocument,
  type WorkGraphIndexManifest,
  type WorkGraphKind,
  type WorkGraphPatch,
  type WorkGraphSourceCursor,
  type WorkGraphToolDetails
} from "@deepwrite/contracts";
import { applyWorkGraphPatch, type GeoMapZone } from "@deepwrite/shared";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { compileMapPatch, compileNetworkPatch } from "./compile-patch";
import { projectGraphForRead } from "./project-read";
import {
  buildProposeMapParams,
  buildProposeNetworkParams,
  buildReadParams,
  type proposeMapParams,
  type proposeNetworkParams,
  type readParams
} from "./schemas";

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
  // Last graph version this run showed to the model. A patch compiled from
  // an older read must not land on top of edits saved since.
  const seenVersions = new Map<string, string>();
  const defaultTitles: Record<WorkGraphKind, string> = {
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

  async function commitOrPropose({
    existing,
    kind,
    titleInput,
    description,
    patch,
    locationZones,
    signal
  }: {
    existing: WorkGraphDocument | null;
    kind: WorkGraphKind;
    titleInput?: string | undefined;
    description?: string | undefined;
    patch: WorkGraphPatch;
    locationZones?: ReadonlyMap<string, GeoMapZone> | undefined;
    signal?: AbortSignal | undefined;
  }) {
    if (existing && seenVersions.get(existing.id) !== existing.updatedAt) {
      return result(
        seenVersions.has(existing.id)
          ? en
            ? "Not submitted: this graph changed after you read it. Call graph_read again, merge with the current content, then resubmit."
            : "未提交：读取后图谱已被修改。请重新调用 graph_read，基于当前内容合并后再提交。"
          : en
            ? "Not submitted: read this graph with graph_read first, then submit changes based on its current content."
            : "未提交：请先用 graph_read 读取该图谱，再基于当前内容提交修改。"
      );
    }
    const title =
      existing?.title ?? (titleInput?.trim() || defaultTitles[kind]);
    const metadata = {
      kind,
      title,
      ...(description ? { description } : {})
    };
    // Advance the sync position only to text the model was actually shown
    // through changed_sources; a plain graph edit keeps pending changes.
    const sourceCursor = existing
      ? observedCursors.get(existing.id)
      : undefined;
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
      {
        locale: promptLocale,
        ...(locationZones ? { locationZones } : {})
      }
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
    const graphId = existing?.id ?? (await bridge.create(metadata, signal)).id;
    const committed = await bridge.applyPatch(
      {
        graphId,
        patch: patchWithCursor,
        ...(existing ? { expectedUpdatedAt: existing.updatedAt } : {})
      },
      signal
    );
    seenVersions.set(graphId, committed.document.updatedAt);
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
      ? 'Read a graph by graph_id or kind. Add "changed_sources" to include for recent text diffs, or "script_scenes" for local script scene data. If no graph of that kind exists yet, returns { exists: false } with guidance to auto-create it directly via graph_propose_network or graph_propose_map.'
      : '按 graph_id 或 kind 读取图谱语义内容。增量更新时在 include 中加入 "changed_sources" 获取最新变更证据；剧本可加入 "script_scenes" 获取场次与角色共现。若尚无对应类型图谱，会返回 { exists: false } 及直接调用提议工具自动建图的指引。',
    parameters: buildReadParams(en),
    execute: async (_id, params, signal) => {
      const doc = await lookup(params, signal);
      if (doc) seenVersions.set(doc.id, doc.updatedAt);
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
        [
          JSON.stringify(projectGraphForRead(doc, { kind: params.kind, en })),
          changedEvidence,
          scenes
        ]
          .filter(Boolean)
          .join("\n")
      );
    }
  };

  const proposeNetwork: AgentTool<typeof proposeNetworkParams> = {
    name: "graph_propose_network",
    label: en ? "Create or update network graph" : "创建或更新关系图谱",
    description: en
      ? 'Create a new or incrementally update an existing character, faction or custom network graph. To create a new graph, omit graph_id and pass kind (plus optional title)—the system automatically creates the graph container without requiring manual UI setup. By default (target_mode="upsert_existing"), omitting graph_id updates an existing graph of the same kind or auto-creates one if none exists; pass target_mode="create_new" (without graph_id) to create an additional graph even when one of the same kind already exists. To update a specific graph, read it first with graph_read and pass graph_id. Nodes/edges/groups are upserted automatically by id or label; edges can reference nodes by id or label; layout and user pins are handled automatically.'
      : '创建新的或增量更新已有的人物、势力或自定义关系图。新建图谱时省略 graph_id，只传 kind 与可选 title，系统会自动创建图谱容器并写入，无需让用户在界面先建容器。默认（target_mode="upsert_existing"）省略 graph_id 时：尚无同 kind 图谱会自动新建，已有则增量更新；若已有同类图谱但需要新建第二张，请省略 graph_id 并传 target_mode="create_new"。更新指定图谱时先调用 graph_read 再传 graph_id。groups/nodes/edges 均自动按 id 或名称合并更新，edges 的 source/target 可直接填节点名称或 id，布局与手动锁定位置由系统自动维护。',
    parameters: buildProposeNetworkParams(en),
    executionMode: "sequential",
    execute: async (_id, params, signal) => {
      const createNew = params.target_mode === "create_new";
      if (createNew && params.graph_id) {
        throw new Error(
          en
            ? 'Do not pass graph_id when target_mode is "create_new". Omit graph_id and provide kind to create a new graph.'
            : '当 target_mode 为 "create_new" 时不得传入 graph_id；请省略 graph_id 并提供 kind 以新建图谱。'
        );
      }
      if (!params.graph_id && !params.kind) {
        throw new Error(
          en ? "Provide graph_id or kind." : "请提供 graph_id 或 kind。"
        );
      }
      const existing = createNew ? null : await lookup(params, signal);
      const kind = existing?.kind ?? params.kind;
      if (!kind || kind === "world_map") {
        throw new Error(
          en
            ? "graph_propose_network handles character_relation, faction_relation or custom_network graphs. Use graph_propose_map for world_map."
            : "graph_propose_network 仅用于人物/势力/自定义关系图，地理图请使用 graph_propose_map。"
        );
      }
      const patch = compileNetworkPatch({
        input: params,
        existing,
        book,
        kind,
        en
      });
      return commitOrPropose({
        existing,
        kind,
        titleInput: params.title,
        description: params.description,
        patch,
        signal
      });
    }
  };

  const proposeMap: AgentTool<typeof proposeMapParams> = {
    name: "graph_propose_map",
    label: en ? "Create or update map graph" : "创建或更新地理图谱",
    description: en
      ? 'Create a new or incrementally update an existing world_map (or script scene map). To create a new map, omit graph_id (and pass optional title)—the system automatically creates the map container without requiring manual UI setup. By default (target_mode="upsert_existing"), omitting graph_id updates an existing world_map or auto-creates one if none exists; pass target_mode="create_new" (without graph_id) to create an additional map even when one already exists. To update a specific map, read it first with graph_read and pass graph_id. Regions, locations and routes are upserted automatically by id or label; routes can reference locations by id or label; region polygons and coordinates are laid out automatically (optionally guided by zone).'
      : '创建新的或增量更新已有的地理图或剧本场景图。新建地理图时省略 graph_id（可传 title），系统会自动创建图谱容器并写入，无需让用户在界面先建容器。默认（target_mode="upsert_existing"）省略 graph_id 时：尚无地理图会自动新建，已有则增量更新；若已有地理图但需要新建第二张，请省略 graph_id 并传 target_mode="create_new"。更新指定地理图时先调用 graph_read 再传 graph_id。regions/locations/routes 均自动按 id 或名称合并更新，routes 的 source/target 可直接填地点名称或 id，区域轮廓与坐标由系统自动排版（可用 zone 指定大致方位）。',
    parameters: buildProposeMapParams(en),
    executionMode: "sequential",
    execute: async (_id, params, signal) => {
      const createNew = params.target_mode === "create_new";
      if (createNew && params.graph_id) {
        throw new Error(
          en
            ? 'Do not pass graph_id when target_mode is "create_new". Omit graph_id to create a new map.'
            : '当 target_mode 为 "create_new" 时不得传入 graph_id；请省略 graph_id 以新建地理图。'
        );
      }
      const existing = createNew
        ? null
        : await lookup(
            params.graph_id
              ? { graph_id: params.graph_id }
              : { kind: "world_map" },
            signal
          );
      const { patch, locationZones } = compileMapPatch({
        input: params,
        existing,
        book,
        en
      });
      return commitOrPropose({
        existing,
        kind: "world_map",
        titleInput: params.title,
        description: params.description,
        patch,
        locationZones,
        signal
      });
    }
  };

  return [list, read, proposeNetwork, proposeMap];
}

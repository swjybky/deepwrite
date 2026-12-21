import { z } from "zod";
import { BookImagePathSchema } from "./book-images";
import { EnvelopeBaseSchema } from "./envelope";

export const WORK_GRAPH_SCHEMA_VERSION = 1 as const;
export const WORK_GRAPH_WRITE_TOOL_NAMES = [
  "graph_propose_network",
  "graph_propose_map"
] as const;
export function isWorkGraphWriteToolName(name: string): boolean {
  return (
    name === "graph_propose_network" ||
    name === "graph_propose_map" ||
    name === "graph_propose_patch"
  );
}
const version = z.literal(WORK_GRAPH_SCHEMA_VERSION);
const id = z.string().trim().min(1).max(512);
const graphId = z
  .string()
  .regex(/^graph_[a-zA-Z0-9_-]+$/)
  .max(128);
const count = z.int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const ids = z.array(id);
const distinct = (items: string[]) => new Set(items).size === items.length;
const graphIds = z.array(graphId).refine(distinct);
export const WorkGraphKindSchema = z.enum([
  "character_relation",
  "faction_relation",
  "world_map",
  "custom_network"
]);
export const WorkGraphBookRefSchema = z.strictObject({
  projectType: z.enum(["short", "script", "long", "mystery"]),
  projectId: id
});
export const WorkGraphSourceRefSchema = z.strictObject({
  workspace: z.enum(["catalog", "long", "mystery"]),
  entityKind: z.enum([
    "catalog_character",
    "catalog_draft_section",
    "long_character",
    "long_worldbuilding_item",
    "long_worldbuilding_category",
    "document"
  ]),
  entityId: id
});
export const WorkGraphSourceCursorSchema = z.strictObject({
  lastUpdatedAt: timestamp,
  committedThroughChapterId: id.nullish(),
  documentHashes: z.record(id, z.string()),
  episodeSceneCounts: z.record(id, count).optional()
});
const point = z.strictObject({ x: z.number(), y: z.number() });
export const WorkGraphViewportSchema = point.extend({
  zoom: z.number().positive()
});
const colorToken = z.enum([
  "accent",
  "success",
  "warning",
  "danger",
  "neutral",
  "purple",
  "teal"
]);
const rank = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const origin = z.enum(["agent", "user"]);
const sourceRef = WorkGraphSourceRefSchema.optional();
const located = {
  id,
  label: id,
  aliases: ids.optional(),
  importance: rank,
  summary: z.string().optional(),
  sourceRef,
  sourceMissing: z.boolean().optional(),
  origin
};
const connection = { id, source: id, target: id, origin, sourceRef };
export const NetworkLayoutModeSchema = z.enum([
  "force_cluster",
  "radial_ego",
  "hierarchical"
]);
export const NetworkEdgePolaritySchema = z.enum([
  "positive",
  "negative",
  "neutral",
  "complex"
]);
export const CHARACTER_ROLE_TIERS = [
  "protagonist",
  "major_supporting",
  "minor_supporting",
  "passerby"
] as const;
export const CharacterRoleTierSchema = z.enum(CHARACTER_ROLE_TIERS);
export const WorkGraphGenerationPolicySchema = z.strictObject({
  excludePasserby: z.boolean().optional()
});
export const NetworkGraphGroupSchema = z.strictObject({
  id,
  label: id,
  colorToken,
  order: count
});
export const NetworkGraphNodeSchema = z.strictObject({
  ...located,
  subtitle: z.string().optional(),
  groupId: id.optional(),
  roleTier: CharacterRoleTierSchema.optional(),
  stages: ids.optional(),
  tags: ids.optional(),
  position: point.extend({ pinned: z.boolean() })
});
export const NetworkGraphEdgeSchema = z.strictObject({
  ...connection,
  label: id,
  relationType: id.optional(),
  directed: z.boolean(),
  polarity: NetworkEdgePolaritySchema,
  strength: rank,
  stage: id.optional(),
  description: z.string().optional(),
  evidence: z.string().optional()
});
const uniqueIds = (items: { id: string }[]) =>
  distinct(items.map((item) => item.id));
const validLinks = (
  nodes: { id: string }[],
  edges: { source: string; target: string }[]
) => {
  const known = new Set(nodes.map((n) => n.id));
  return edges.every((e) => known.has(e.source) && known.has(e.target));
};
export const NetworkGraphPayloadSchema = z
  .strictObject({
    renderer: z.literal("network"),
    layoutMode: NetworkLayoutModeSchema,
    groups: z.array(NetworkGraphGroupSchema).refine(uniqueIds),
    nodes: z.array(NetworkGraphNodeSchema).refine(uniqueIds),
    edges: z.array(NetworkGraphEdgeSchema).refine(uniqueIds)
  })
  .refine((p) => validLinks(p.nodes, p.edges), "Invalid network endpoints");
const vertices = z.array(z.tuple([z.number(), z.number()]));
export const GeoMapRegionSchema = z.strictObject({
  id,
  label: id,
  colorToken,
  polygon: vertices,
  labelAnchor: point,
  factionNodeId: id.optional(),
  sourceRef,
  summary: z.string().optional()
});
export const GeoMapLocationSchema = z.strictObject({
  ...located,
  ...point.shape,
  pinned: z.boolean(),
  category: z.enum([
    "capital",
    "city",
    "sect",
    "landmark",
    "hazard",
    "interior",
    "exterior",
    "set_hub",
    "other"
  ]),
  regionId: id.optional(),
  sceneCount: count.optional(),
  episodes: ids.optional()
});
export const GeoMapRouteSchema = z.strictObject({
  ...connection,
  label: id.optional(),
  routeType: z.enum([
    "road",
    "sea",
    "secret",
    "border",
    "portal",
    "transition"
  ]),
  travelConstraint: z.string().optional(),
  waypoints: vertices.optional()
});
const mapStyle = z.enum(["minimal", "parchment", "grid"]);
export const GeoMapPayloadSchema = z
  .strictObject({
    renderer: z.literal("geo_map"),
    canvasSize: z.strictObject({
      width: z.number().positive(),
      height: z.number().positive()
    }),
    mapStyle,
    backgroundImagePath: BookImagePathSchema.optional(),
    regions: z.array(GeoMapRegionSchema).refine(uniqueIds),
    locations: z.array(GeoMapLocationSchema).refine(uniqueIds),
    routes: z.array(GeoMapRouteSchema).refine(uniqueIds)
  })
  .refine((p) => validLinks(p.locations, p.routes), "Invalid route endpoints");
export const WorkGraphPayloadSchema = z.discriminatedUnion("renderer", [
  NetworkGraphPayloadSchema,
  GeoMapPayloadSchema
]);
export const WorkGraphPatchSchema = z.strictObject({
  summary: z.string(),
  sourceCursor: WorkGraphSourceCursorSchema.optional(),
  layoutMode: NetworkLayoutModeSchema.optional(),
  mapStyle: mapStyle.optional(),
  generationPolicy: WorkGraphGenerationPolicySchema.optional(),
  addGroups: z.array(NetworkGraphGroupSchema).optional(),
  updateGroups: z
    .array(NetworkGraphGroupSchema.partial().required({ id: true }))
    .optional(),
  addNodes: z.array(NetworkGraphNodeSchema).optional(),
  updateNodes: z
    .array(NetworkGraphNodeSchema.partial().required({ id: true }))
    .optional(),
  removeNodeIds: ids.optional(),
  addEdges: z.array(NetworkGraphEdgeSchema).optional(),
  updateEdges: z
    .array(NetworkGraphEdgeSchema.partial().required({ id: true }))
    .optional(),
  removeEdgeIds: ids.optional(),
  addRegions: z.array(GeoMapRegionSchema).optional(),
  updateRegions: z
    .array(GeoMapRegionSchema.partial().required({ id: true }))
    .optional(),
  removeRegionIds: ids.optional(),
  addLocations: z.array(GeoMapLocationSchema).optional(),
  updateLocations: z
    .array(GeoMapLocationSchema.partial().required({ id: true }))
    .optional(),
  removeLocationIds: ids.optional(),
  addRoutes: z.array(GeoMapRouteSchema).optional(),
  updateRoutes: z
    .array(GeoMapRouteSchema.partial().required({ id: true }))
    .optional(),
  removeRouteIds: ids.optional()
});
export const WorkGraphProposePatchSchema = z
  .strictObject({
    graph_id: graphId.optional(),
    kind: WorkGraphKindSchema.optional(),
    title: id.optional(),
    description: z.string().optional(),
    patch: WorkGraphPatchSchema.omit({ sourceCursor: true })
  })
  .refine(
    (input) => !!input.graph_id || !!input.kind,
    "Provide graph_id or kind"
  );
export const WorkGraphDiffStatsSchema = z.strictObject({
  addedNodes: count,
  updatedNodes: count,
  removedNodes: count,
  addedEdges: count,
  updatedEdges: count,
  removedEdges: count
});
const scope = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("book") }),
  z.strictObject({ kind: z.literal("volume"), volumeId: id }),
  z.strictObject({ kind: z.literal("episode"), episodeId: id })
]);
const metadata = {
  id: graphId,
  kind: WorkGraphKindSchema,
  title: id,
  updatedAt: timestamp
};
const details = {
  description: z.string().optional(),
  scope: scope.optional(),
  viewport: WorkGraphViewportSchema.optional(),
  generationPolicy: WorkGraphGenerationPolicySchema.optional()
};
export const WorkGraphDocumentSchema = z
  .strictObject({
    ...metadata,
    ...details,
    schemaVersion: version,
    payload: WorkGraphPayloadSchema,
    suppressedKeys: z.array(z.string().min(1)),
    sourceCursor: WorkGraphSourceCursorSchema,
    createdAt: timestamp
  })
  .refine(
    (doc) =>
      (doc.kind === "world_map") === (doc.payload.renderer === "geo_map"),
    "Invalid graph renderer"
  );
const counts = { nodeCount: count, edgeCount: count };
export const WorkGraphIndexEntrySchema = z.strictObject({
  ...metadata,
  ...counts,
  order: count
});
export const WorkGraphIndexManifestSchema = z.strictObject({
  schemaVersion: version,
  graphs: z.array(WorkGraphIndexEntrySchema).refine(uniqueIds)
});
const snapshotId = z.string().regex(/^snap_[1-9]\d*$/);
export const WorkGraphHistorySnapshotMetaSchema = z.strictObject({
  snapshotId,
  seq: z.int().positive(),
  createdAt: timestamp,
  reason: id,
  summary: z.string().optional(),
  ...counts
});

export const WorkGraphListInputSchema = z.strictObject({
  book: WorkGraphBookRefSchema
});
export const WorkGraphReadInputSchema = WorkGraphListInputSchema.extend({
  graphId
});
export const WorkGraphCreateInputSchema = WorkGraphListInputSchema.extend({
  ...details,
  kind: WorkGraphKindSchema,
  title: id,
  payload: WorkGraphPayloadSchema.optional()
}).refine(
  (input) =>
    !input.payload ||
    (input.kind === "world_map") === (input.payload.renderer === "geo_map"),
  "Invalid graph renderer"
);
export const WorkGraphSaveInputSchema = WorkGraphListInputSchema.extend({
  document: WorkGraphDocumentSchema
});
export const WorkGraphApplyPatchInputSchema = WorkGraphReadInputSchema.extend({
  reason: id.optional(),
  expectedUpdatedAt: timestamp.optional(),
  patch: WorkGraphPatchSchema
});
export const WorkGraphApplyPatchResultSchema = z.strictObject({
  document: WorkGraphDocumentSchema,
  diffStats: WorkGraphDiffStatsSchema,
  summaryLines: z.array(z.string())
});
export const WorkGraphChangedSourcesInputSchema =
  WorkGraphReadInputSchema.extend({
    locale: z.enum(["zh-CN", "en-US"]).optional()
  });
export const WorkGraphChangedSourcesResultSchema = z.strictObject({
  evidence: z.string(),
  sourceCursor: WorkGraphSourceCursorSchema
});
export const WorkGraphRenameInputSchema = WorkGraphReadInputSchema.extend({
  title: id
});
export const WorkGraphReorderInputSchema = WorkGraphListInputSchema.extend({
  graphIds
});
export const WorkGraphRestoreHistoryInputSchema =
  WorkGraphReadInputSchema.extend({ snapshotId });
export type WorkGraphKind = z.infer<typeof WorkGraphKindSchema>;
export type WorkGraphBookRef = z.infer<typeof WorkGraphBookRefSchema>;
export type WorkGraphSourceRef = z.infer<typeof WorkGraphSourceRefSchema>;
export type WorkGraphSourceCursor = z.infer<typeof WorkGraphSourceCursorSchema>;
export type WorkGraphViewport = z.infer<typeof WorkGraphViewportSchema>;
export type NetworkLayoutMode = z.infer<typeof NetworkLayoutModeSchema>;
export type NetworkEdgePolarity = z.infer<typeof NetworkEdgePolaritySchema>;
export type CharacterRoleTier = z.infer<typeof CharacterRoleTierSchema>;
export type WorkGraphGenerationPolicy = z.infer<
  typeof WorkGraphGenerationPolicySchema
>;
export type NetworkGraphGroup = z.infer<typeof NetworkGraphGroupSchema>;
export type NetworkGraphNode = z.infer<typeof NetworkGraphNodeSchema>;
export type NetworkGraphEdge = z.infer<typeof NetworkGraphEdgeSchema>;
export type NetworkGraphPayload = z.infer<typeof NetworkGraphPayloadSchema>;
export type GeoMapRegion = z.infer<typeof GeoMapRegionSchema>;
export type GeoMapLocation = z.infer<typeof GeoMapLocationSchema>;
export type GeoMapRoute = z.infer<typeof GeoMapRouteSchema>;
export type GeoMapPayload = z.infer<typeof GeoMapPayloadSchema>;
export type WorkGraphPayload = z.infer<typeof WorkGraphPayloadSchema>;
export type WorkGraphPatch = z.infer<typeof WorkGraphPatchSchema>;
export type WorkGraphDiffStats = z.infer<typeof WorkGraphDiffStatsSchema>;
export type WorkGraphDocument = z.infer<typeof WorkGraphDocumentSchema>;
export type WorkGraphIndexEntry = z.infer<typeof WorkGraphIndexEntrySchema>;
export type WorkGraphIndexManifest = z.infer<
  typeof WorkGraphIndexManifestSchema
>;
export type WorkGraphHistorySnapshotMeta = z.infer<
  typeof WorkGraphHistorySnapshotMetaSchema
>;
export type WorkGraphListInput = z.infer<typeof WorkGraphListInputSchema>;
export type WorkGraphReadInput = z.infer<typeof WorkGraphReadInputSchema>;
export type WorkGraphCreateInput = z.infer<typeof WorkGraphCreateInputSchema>;
export type WorkGraphSaveInput = z.infer<typeof WorkGraphSaveInputSchema>;
export type WorkGraphApplyPatchInput = z.infer<
  typeof WorkGraphApplyPatchInputSchema
>;
export type WorkGraphApplyPatchResult = z.infer<
  typeof WorkGraphApplyPatchResultSchema
>;
export type WorkGraphChangedSourcesInput = z.infer<
  typeof WorkGraphChangedSourcesInputSchema
>;
export type WorkGraphChangedSourcesResult = z.infer<
  typeof WorkGraphChangedSourcesResultSchema
>;
export type WorkGraphRenameInput = z.infer<typeof WorkGraphRenameInputSchema>;
export type WorkGraphReorderInput = z.infer<typeof WorkGraphReorderInputSchema>;
export type WorkGraphRestoreHistoryInput = z.infer<
  typeof WorkGraphRestoreHistoryInputSchema
>;
export const WorkGraphListHistoryResultSchema = z.array(
  WorkGraphHistorySnapshotMetaSchema
);
export const WorkGraphCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.list"),
    payload: WorkGraphListInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.read"),
    payload: WorkGraphReadInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.create"),
    payload: WorkGraphCreateInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.save"),
    payload: WorkGraphSaveInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.applyPatch"),
    payload: WorkGraphApplyPatchInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.changedSources"),
    payload: WorkGraphChangedSourcesInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.rename"),
    payload: WorkGraphRenameInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.reorder"),
    payload: WorkGraphReorderInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.delete"),
    payload: WorkGraphReadInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.clearSuppressedKeys"),
    payload: WorkGraphReadInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.listHistory"),
    payload: WorkGraphReadInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.restoreHistory"),
    payload: WorkGraphRestoreHistoryInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("workGraphs.clearAll"),
    payload: WorkGraphListInputSchema
  })
] as const;
export const WorkGraphCommandEnvelopeSchema = z.discriminatedUnion(
  "type",
  WorkGraphCommandSchemas
);
export type WorkGraphCommandEnvelope = z.infer<
  typeof WorkGraphCommandEnvelopeSchema
>;
export const WorkGraphResultSchemas = {
  "workGraphs.list": WorkGraphIndexManifestSchema,
  "workGraphs.read": WorkGraphDocumentSchema,
  "workGraphs.create": WorkGraphDocumentSchema,
  "workGraphs.save": WorkGraphDocumentSchema,
  "workGraphs.applyPatch": WorkGraphApplyPatchResultSchema,
  "workGraphs.changedSources": WorkGraphChangedSourcesResultSchema,
  "workGraphs.rename": WorkGraphDocumentSchema,
  "workGraphs.reorder": WorkGraphIndexManifestSchema,
  "workGraphs.delete": WorkGraphIndexManifestSchema,
  "workGraphs.clearSuppressedKeys": WorkGraphDocumentSchema,
  "workGraphs.listHistory": WorkGraphListHistoryResultSchema,
  "workGraphs.restoreHistory": WorkGraphDocumentSchema,
  "workGraphs.clearAll": WorkGraphIndexManifestSchema
} as const;
export interface WorkGraphsApi {
  list(input: WorkGraphListInput): Promise<WorkGraphIndexManifest>;
  read(input: WorkGraphReadInput): Promise<WorkGraphDocument>;
  create(input: WorkGraphCreateInput): Promise<WorkGraphDocument>;
  save(input: WorkGraphSaveInput): Promise<WorkGraphDocument>;
  applyPatch(
    input: WorkGraphApplyPatchInput
  ): Promise<WorkGraphApplyPatchResult>;
  rename(input: WorkGraphRenameInput): Promise<WorkGraphDocument>;
  reorder(input: WorkGraphReorderInput): Promise<WorkGraphIndexManifest>;
  delete(input: WorkGraphReadInput): Promise<WorkGraphIndexManifest>;
  clearSuppressedKeys(input: WorkGraphReadInput): Promise<WorkGraphDocument>;
  listHistory(
    input: WorkGraphReadInput
  ): Promise<WorkGraphHistorySnapshotMeta[]>;
  restoreHistory(
    input: WorkGraphRestoreHistoryInput
  ): Promise<WorkGraphDocument>;
  clearAll(input: WorkGraphListInput): Promise<WorkGraphIndexManifest>;
}

export function emptyWorkGraphPayload(kind: WorkGraphKind): WorkGraphPayload {
  return kind === "world_map"
    ? {
        renderer: "geo_map",
        canvasSize: { width: 1600, height: 1000 },
        mapStyle: "minimal",
        regions: [],
        locations: [],
        routes: []
      }
    : {
        renderer: "network",
        layoutMode: "force_cluster",
        groups: [],
        nodes: [],
        edges: []
      };
}

export type WorkGraphPatchDiffStats = WorkGraphDiffStats;
const toolDetails = {
  book: WorkGraphBookRefSchema,
  graphKind: WorkGraphKindSchema,
  title: id,
  summary: z.string(),
  diffStats: WorkGraphDiffStatsSchema,
  summaryLines: z.array(z.string())
};
export const WorkGraphToolDetailsSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...toolDetails,
    kind: z.literal("work-graph-patch-applied"),
    graphId,
    patch: WorkGraphPatchSchema.optional(),
    beforePayload: WorkGraphPayloadSchema.optional()
  }),
  z.strictObject({
    ...toolDetails,
    kind: z.literal("work-graph-patch-proposal"),
    graphId: graphId.optional(),
    description: z.string().optional(),
    expectedUpdatedAt: timestamp.optional(),
    beforePayload: WorkGraphPayloadSchema.optional(),
    patch: WorkGraphPatchSchema
  })
]);
export type WorkGraphToolDetails = z.infer<typeof WorkGraphToolDetailsSchema>;
export const WorkGraphUpdatedEventSchema = EnvelopeBaseSchema.extend({
  type: z.literal("workGraphs.updated"),
  payload: z.strictObject({
    book: WorkGraphBookRefSchema,
    graphId: graphId.optional(),
    reason: z.enum([
      "create",
      "save",
      "applyPatch",
      "rename",
      "reorder",
      "delete",
      "clearSuppressedKeys",
      "restoreHistory",
      "clearAll"
    ])
  })
});
export type WorkGraphUpdatedEvent = z.infer<typeof WorkGraphUpdatedEventSchema>;

import { readdir, rmdir } from "node:fs/promises";
import {
  WORK_GRAPH_SCHEMA_VERSION,
  WorkGraphDocumentSchema,
  WorkGraphIndexManifestSchema,
  WorkGraphBookRefSchema,
  type WorkGraphBookRef,
  type WorkGraphIndexManifest,
  type WorkGraphDocument,
  emptyWorkGraphPayload,
  type WorkGraphReadInput,
  type WorkGraphListInput,
  type WorkGraphCreateInput,
  type WorkGraphSaveInput,
  type WorkGraphApplyPatchInput,
  type WorkGraphRenameInput,
  type WorkGraphReorderInput,
  type WorkGraphRestoreHistoryInput,
  type WorkGraphsApi
} from "@deepwrite/contracts";
import {
  createId,
  isRecord,
  toJsonFileText,
  applyWorkGraphPatch,
  nodeSuppressionKey,
  edgeSuppressionKey,
  locationSuppressionKey,
  routeSuppressionKey
} from "@deepwrite/shared";
import { isMissing } from "../book-identity/io";
import {
  directory,
  graphFile,
  graphFilename,
  readBytes,
  removeFile,
  writeBytes
} from "./io";
import {
  deleteGraphHistory,
  graphCounts,
  listHistorySnapshots,
  readHistorySnapshot,
  writeHistorySnapshot
} from "./history";
import { markMissing, type EntityExists } from "./source-refs";

function nextTimestamp(old: WorkGraphDocument) {
  return new Date(
    Math.max(Date.now(), Date.parse(old.updatedAt) + 1)
  ).toISOString();
}
function emptyIndex(): WorkGraphIndexManifest {
  return {
    schemaVersion: WORK_GRAPH_SCHEMA_VERSION,
    graphs: []
  };
}
function stripLegacyIndexFields(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const { autoUpdate: _legacyAutoUpdate, ...rest } = raw;
  if (Array.isArray(rest.graphs)) {
    rest.graphs = rest.graphs.map((entry) => {
      if (!isRecord(entry)) return entry;
      const { hasPendingPatch: _legacyPending, ...cleanEntry } = entry;
      return cleanEntry;
    });
  }
  return rest;
}
function stripLegacyDocumentFields(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const { pendingPatch: _legacyPendingPatch, ...rest } = raw;
  return rest;
}
async function indexFor(root: string) {
  const dir = await directory(root, ["graphs"]);
  if (dir)
    try {
      return WorkGraphIndexManifestSchema.parse(
        stripLegacyIndexFields(
          JSON.parse((await readBytes(dir, "index.json")).toString("utf8"))
        )
      );
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  return emptyIndex();
}
async function persistIndex(root: string, index: WorkGraphIndexManifest) {
  const parsed = WorkGraphIndexManifestSchema.parse(index);
  const dir = await directory(root, ["graphs"], true);
  await writeBytes(dir!, "index.json", toJsonFileText(parsed));
  return parsed;
}
async function load(root: string, id: string) {
  const dir = await directory(root, ["graphs"]);
  if (!dir) throw new Error("Graph not found");
  const doc = WorkGraphDocumentSchema.parse(
    stripLegacyDocumentFields(
      JSON.parse((await readBytes(dir, graphFilename(id))).toString("utf8"))
    )
  );
  if (doc.id !== id) throw new Error("Mismatched graph ID");
  return doc;
}
function withoutRuntimeFlags(doc: WorkGraphDocument) {
  const parsed = WorkGraphDocumentSchema.parse(doc);
  const rows =
    parsed.payload.renderer === "network"
      ? parsed.payload.nodes
      : parsed.payload.locations;
  for (const row of rows) delete row.sourceMissing;
  return parsed;
}
async function persist(
  root: string,
  index: WorkGraphIndexManifest,
  document: WorkGraphDocument,
  previous?: WorkGraphDocument
) {
  const doc = withoutRuntimeFlags(document);
  const { id, kind, title, updatedAt } = doc;
  const order = index.graphs.findIndex((entry) => entry.id === id);
  if (previous && order < 0) throw new Error("Graph not listed");
  if (!previous && order >= 0) throw new Error("Graph already exists");
  const entry = {
    id,
    kind,
    title,
    updatedAt,
    order: order < 0 ? index.graphs.length : order,
    ...graphCounts(doc)
  };
  index.graphs[entry.order] = entry;
  const dir = await directory(root, ["graphs"], true);
  const name = graphFilename(id);
  await writeBytes(dir!, name, toJsonFileText(doc));
  try {
    await persistIndex(root, index);
  } catch (error) {
    if (previous) await writeBytes(dir!, name, toJsonFileText(previous));
    else await removeFile(dir!, name);
    throw error;
  }
  return doc;
}

function rememberDeletions(
  previous: WorkGraphDocument,
  doc: WorkGraphDocument
) {
  const before = previous.payload,
    after = doc.payload;
  const keys = new Set([...previous.suppressedKeys, ...doc.suppressedKeys]);
  function record<T extends { id: string }>(
    old: T[],
    next: T[],
    key: (item: T) => string
  ) {
    const keep = new Set(next.map((n) => n.id));
    for (const n of old) if (!keep.has(n.id)) keys.add(key(n));
  }
  if (before.renderer === "network" && after.renderer === "network") {
    record(before.nodes, after.nodes, nodeSuppressionKey);
    record(before.edges, after.edges, edgeSuppressionKey);
  } else if (before.renderer === "geo_map" && after.renderer === "geo_map") {
    record(before.locations, after.locations, locationSuppressionKey);
    record(before.routes, after.routes, routeSuppressionKey);
  }
  doc.suppressedKeys = [...keys];
}

export class WorkGraphStore implements WorkGraphsApi {
  private readonly queues = new Map<string, Promise<void>>();
  constructor(
    private readonly resolveProjectDirectory: (
      book: WorkGraphBookRef
    ) => Promise<string>,
    private readonly exists?: EntityExists
  ) {}
  private async run<T>(
    input: WorkGraphListInput,
    task: (root: string, book: WorkGraphBookRef) => Promise<T>
  ) {
    const book = WorkGraphBookRefSchema.parse(input.book);
    const key = JSON.stringify([book.projectType, book.projectId]);
    const previous = this.queues.get(key) ?? Promise.resolve();
    const result = previous.then(async () =>
      task(await this.resolveProjectDirectory(book), book)
    );
    const tail = result.then(
      () => undefined,
      () => undefined
    );
    this.queues.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    }
  }
  list(input: WorkGraphListInput) {
    return this.run(input, (root) => indexFor(root));
  }
  read(input: WorkGraphReadInput) {
    return this.run(input, async (root, book) =>
      markMissing(root, book, await load(root, input.graphId), this.exists)
    );
  }
  create(input: WorkGraphCreateInput) {
    return this.run(input, async (root) => {
      const index = await indexFor(root);
      const timestamp = new Date().toISOString();
      const { kind, title, scope, description, viewport, generationPolicy } =
        input;
      const doc: WorkGraphDocument = {
        schemaVersion: WORK_GRAPH_SCHEMA_VERSION,
        id: createId("graph"),
        title,
        kind,
        scope,
        description,
        viewport,
        ...(generationPolicy ? { generationPolicy } : {}),
        payload: input.payload ?? emptyWorkGraphPayload(kind),
        suppressedKeys: [],
        sourceCursor: { lastUpdatedAt: timestamp, documentHashes: {} },
        createdAt: timestamp,
        updatedAt: timestamp
      };
      return persist(root, index, doc);
    });
  }
  private edit(
    input: WorkGraphReadInput,
    change: (
      doc: WorkGraphDocument,
      root: string
    ) => WorkGraphDocument | Promise<WorkGraphDocument>
  ) {
    return this.run(input, async (root) => {
      const index = await indexFor(root),
        old = await load(root, input.graphId);
      const next = await change(structuredClone(old), root);
      return persist(
        root,
        index,
        { ...next, updatedAt: nextTimestamp(old) },
        old
      );
    });
  }
  save(input: WorkGraphSaveInput) {
    return this.edit(
      { book: input.book, graphId: input.document.id },
      (old) => {
        const next = withoutRuntimeFlags(input.document);
        if (old.kind !== next.kind || old.updatedAt !== next.updatedAt)
          throw new Error("Graph changed, reload before saving");
        rememberDeletions(old, next);
        return {
          ...next,
          createdAt: old.createdAt
        };
      }
    );
  }
  applyPatch(input: WorkGraphApplyPatchInput) {
    return this.run(input, async (root) => {
      const index = await indexFor(root),
        old = await load(root, input.graphId);
      if (input.expectedUpdatedAt && input.expectedUpdatedAt !== old.updatedAt)
        throw new Error("Graph changed during extraction");
      const { document, diffStats, summaryLines } = applyWorkGraphPatch(
        old,
        input.patch
      );
      const updatedAt = nextTimestamp(old);
      const next: WorkGraphDocument = {
        ...document,
        updatedAt
      };
      WorkGraphDocumentSchema.parse(next);
      await writeHistorySnapshot(
        root,
        old,
        input.reason ?? "applyPatch",
        input.patch.summary
      );
      return {
        document: await persist(root, index, next, old),
        diffStats,
        summaryLines
      };
    });
  }
  rename(input: WorkGraphRenameInput) {
    return this.edit(input, (doc) => ({ ...doc, title: input.title }));
  }
  clearSuppressedKeys(input: WorkGraphReadInput) {
    return this.edit(input, (doc) => ({ ...doc, suppressedKeys: [] }));
  }
  reorder(input: WorkGraphReorderInput) {
    return this.run(input, async (root) => {
      const index = await indexFor(root);
      if (input.graphIds.length !== index.graphs.length)
        throw new Error("Incomplete graph order");
      index.graphs = input.graphIds.map((id, order) => {
        const entry = index.graphs.find((g) => g.id === id);
        if (!entry) throw new Error("Unknown graph");
        return { ...entry, order };
      });
      return persistIndex(root, index);
    });
  }
  delete(input: WorkGraphReadInput) {
    return this.run(input, async (root) => {
      const index = await indexFor(root),
        dir = await directory(root, ["graphs"]);
      if (!dir || !index.graphs.some((g) => g.id === input.graphId))
        throw new Error("Unknown graph");
      const graphs = index.graphs
        .filter((g) => g.id !== input.graphId)
        .map((g, order) => ({ ...g, order }));
      const next = await persistIndex(root, { ...index, graphs });
      try {
        await removeFile(dir, graphFilename(input.graphId));
      } catch (error) {
        await persistIndex(root, index);
        throw error;
      }
      await deleteGraphHistory(root, input.graphId);
      return next;
    });
  }
  listHistory(input: WorkGraphReadInput) {
    return this.run(input, (root) => listHistorySnapshots(root, input.graphId));
  }
  restoreHistory(input: WorkGraphRestoreHistoryInput) {
    return this.edit(input, async (doc, root) => {
      const previous = await readHistorySnapshot(
        root,
        input.graphId,
        input.snapshotId
      );
      await writeHistorySnapshot(root, doc, "restoreHistory", input.snapshotId);
      return previous;
    });
  }
  clearAll(input: WorkGraphListInput) {
    return this.run(input, async (root) => {
      const dir = await directory(root, ["graphs"]);
      if (dir) {
        for (const name of await readdir(dir))
          if (graphFile.test(name)) await removeFile(dir, name);
        if (!(await readdir(dir)).length) await rmdir(dir);
      }
      const history = await directory(root, [".deepwrite", "graph-history"]);
      if (history)
        for (const name of await readdir(history))
          if (/^graph_[a-zA-Z0-9_-]+$/.test(name))
            await deleteGraphHistory(root, name);
      return emptyIndex();
    });
  }
}

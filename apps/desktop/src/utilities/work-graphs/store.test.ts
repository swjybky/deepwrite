import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  WorkGraphDocumentSchema,
  type CommandEnvelope,
  type WorkGraphBookRef,
  type NetworkGraphNode,
  createEnvelope,
  WorkGraphCommandEnvelopeSchema
} from "@deepwrite/contracts";
import { collectSafeProjectFiles } from "../local-backup/inventory";
import { handleWorkGraphCommands } from "../../main/ipc/work-graph-commands";
import { FolderCatalogStore } from "../folder-catalog-store";
import { LongWorkspaceService } from "../long-workspace-service";
import { withWorkGraphCommands } from "./commands";
import { readDeviceSyncFiles } from "../device-sync-files";
import { WorkGraphStore } from "./store";
import { copyWorkGraphs } from "./copy";

const roots: string[] = [];
const book: WorkGraphBookRef = { projectId: "original", projectType: "long" };
const node: NetworkGraphNode = {
  id: "n1",
  label: "Ada",
  importance: 2,
  position: { x: 30, y: 80, pinned: true },
  origin: "user",
  sourceRef: { workspace: "long", entityKind: "long_character", entityId: "c1" }
};
const patch = { summary: "Add Ada", addNodes: [node] };
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "dw-graphs-"));
  roots.push(root);
  const store = new WorkGraphStore(async () => root);
  return { root, store };
}
afterEach(async () => {
  for (const path of roots.splice(0))
    await rm(path, { recursive: true, force: true, maxRetries: 3 });
});
async function create(store: WorkGraphStore) {
  const doc = await store.create({
    book,
    kind: "character_relation",
    title: "Cast"
  });
  return { book, graphId: doc.id };
}
it("serializes simultaneous writes, preserves order and removes only graph data", async () => {
  const { root, store } = await setup();
  expect((await store.list({ book })).graphs).toEqual([]);
  expect(await readdir(root)).toEqual([]);
  const [a, b] = await Promise.all([
    create(store),
    store.create({ book, kind: "world_map", title: "Regions" })
  ]);
  const index = await store.list({ book });
  expect(index.graphs.map((g) => g.id)).toEqual([a.graphId, b.id]);
  await store.rename({ ...a, title: "Actors" });
  await store.reorder({ book, graphIds: [b.id, a.graphId] });
  const list = await store.list({ book });
  expect(list.graphs[1]).toMatchObject({ title: "Actors", order: 1 });
  for (const name of await readdir(join(root, "graphs"))) {
    expect(name).toMatch(/^(index|graph_\w+)\.json$/);
    const value = await readFile(join(root, "graphs", name), "utf8");
    expect(value).not.toContain("bookId");
    expect(value).not.toContain(book.projectId);
  }
  const next = await store.delete({ book, graphId: b.id });
  expect(next.graphs).toHaveLength(1);
  await expect(store.read({ book, graphId: b.id })).rejects.toThrow();
  await writeFile(join(root, "deepwrite.json"), "{}");
  await store.clearAll({ book });
  expect(await readdir(root)).toEqual(["deepwrite.json"]);
});
it("drops legacy pendingPatch and autoUpdate fields on read, checks expectedUpdatedAt, and records manual deletions", async () => {
  const { root, store } = await setup(),
    input = await create(store);
  const graphPath = join(root, "graphs", input.graphId + ".json");
  const indexPath = join(root, "graphs", "index.json");
  const rawGraph = JSON.parse(await readFile(graphPath, "utf8"));
  rawGraph.pendingPatch = {
    generatedAt: rawGraph.updatedAt,
    trigger: "manual",
    summary: "stale",
    patch
  };
  await writeFile(graphPath, JSON.stringify(rawGraph));
  const rawIndex = JSON.parse(await readFile(indexPath, "utf8"));
  rawIndex.autoUpdate = {
    trigger: "manual",
    applyMode: "stage_pending",
    enabledGraphIds: [],
    minDraftChars: 800,
    scriptPerSceneTrigger: false
  };
  rawIndex.graphs[0].hasPendingPatch = true;
  await writeFile(indexPath, JSON.stringify(rawIndex));

  const loaded = await store.read(input);
  expect("pendingPatch" in loaded).toBe(false);
  const listed = await store.list({ book });
  expect("autoUpdate" in listed).toBe(false);
  expect("hasPendingPatch" in listed.graphs[0]!).toBe(false);

  const { document } = await store.applyPatch({
    ...input,
    patch,
    expectedUpdatedAt: loaded.updatedAt
  });
  await expect(
    store.applyPatch({
      ...input,
      patch,
      expectedUpdatedAt: loaded.updatedAt
    })
  ).rejects.toThrow("Graph changed during extraction");
  if (document.payload.renderer !== "network") throw new Error();
  document.payload.nodes = [];
  const saved = await store.save({ book, document });
  expect(saved.suppressedKeys).toHaveLength(1);
  expect(
    (await store.applyPatch({ ...input, patch })).diffStats.addedNodes
  ).toBe(0);
  await store.clearSuppressedKeys(input);
  expect(
    (await store.applyPatch({ ...input, patch })).diffStats.addedNodes
  ).toBe(1);
});
it("keeps 30 gzipped pre-images, including the state before a restore, and deletes local history", async () => {
  const { store, root } = await setup(),
    input = await create(store);
  for (let i = 0; i < 32; i++)
    await store.applyPatch({
      ...input,
      patch: { summary: String(i), addNodes: [{ ...node, label: "Ada " + i }] }
    });
  const history = await store.listHistory(input);
  expect(history).toHaveLength(30);
  expect(history[0]?.seq).toBe(32);
  expect(history.at(-1)?.seq).toBe(3);
  const dir = join(root, ".deepwrite", "graph-history", input.graphId);
  expect(await readdir(dir)).toHaveLength(30);
  expect((await readFile(join(dir, "snap_3.json.gz"))).subarray(0, 2)).toEqual(
    Buffer.from([31, 139])
  );
  const restored = await store.restoreHistory({
    ...input,
    snapshotId: "snap_3"
  });
  expect(restored.payload).toMatchObject({ nodes: [{ label: "Ada 1" }] });
  expect((await store.listHistory(input))[0]).toMatchObject({
    seq: 33,
    reason: "restoreHistory"
  });
  const undone = await store.restoreHistory({
    ...input,
    snapshotId: "snap_33"
  });
  expect(undone.payload).toMatchObject({ nodes: [{ label: "Ada 31" }] });
  await store.delete(input);
  expect(await store.listHistory(input)).toEqual([]);
});
it("derives missing flags without persisting them or locking source edits", async () => {
  const { store, root } = await setup(),
    input = await create(store);
  await mkdir(join(root, "long"));
  const path = join(root, "long", "index.json");
  await writeFile(path, JSON.stringify({ characters: [{ id: "c1" }] }));
  await store.applyPatch({ ...input, patch });
  expect(JSON.stringify(await store.read(input))).not.toContain(
    "sourceMissing"
  );
  await writeFile(
    path,
    JSON.stringify({
      characterTypes: [{ id: "main", enabled: false }],
      characters: [{ id: "c1", group: "main" }]
    })
  );
  expect((await store.read(input)).payload).toMatchObject({
    nodes: [{ sourceMissing: true }]
  });
  await writeFile(path, '{"characters":[]}');
  const doc = await store.read(input);
  expect(doc.payload).toMatchObject({ nodes: [{ sourceMissing: true }] });
  await store.save({ book, document: doc });
  expect(
    await readFile(join(root, "graphs", input.graphId + ".json"), "utf8")
  ).not.toContain("sourceMissing");
  expect(await readFile(path, "utf8")).toBe('{"characters":[]}');
});
it("copies graphs to a new identity while keeping history out of duplicates and backups", async () => {
  const source = await setup(),
    target = await setup();
  const input = await create(source.store);
  await source.store.applyPatch({ ...input, patch });
  await writeFile(join(source.root, "graphs", "notes.json"), "{}");
  await copyWorkGraphs(source.root, target.root);
  expect(await readdir(target.root)).toEqual(["graphs"]);
  expect(await readdir(join(target.root, "graphs"))).toHaveLength(2);
  const other = { ...input, book: { ...book, projectId: "keep_both" } };
  expect(await target.store.read(other)).toEqual(
    await source.store.read(input)
  );
  expect(await target.store.listHistory(other)).toEqual([]);
  const paths = (
    await collectSafeProjectFiles(source.root, new Set())
  ).files.map((f) => f.relativePath);
  expect(paths).toContain("graphs/index.json");
  expect(paths.some((p) => p.includes("graph-history"))).toBe(false);
});
it.skipIf(process.platform === "win32")(
  "rejects links in graph or history paths and refuses path traversal",
  async () => {
    const { root, store } = await setup(),
      outside = await setup();
    await symlink(outside.root, join(root, "graphs"), "dir");
    await expect(create(store)).rejects.toThrow();
    await expect(copyWorkGraphs(root, outside.root)).rejects.toThrow();
    const input = await create(outside.store);
    await symlink(root, join(outside.root, ".deepwrite"), "dir");
    await expect(
      outside.store.applyPatch({ ...input, patch })
    ).rejects.toThrow();
    expect(await readdir(root)).toEqual(["graphs"]);
    await expect(
      outside.store.read({ ...input, graphId: "../deepwrite" })
    ).rejects.toThrow();
  }
);
it("validates forwarded results in handleWorkGraphCommands", async () => {
  const supervisor = {
    requestCommand: async () => ({
      status: "accepted" as const,
      requestId: "r",
      payload: { invalid: true }
    })
  };
  const envelope = (type: string, payload: unknown) =>
    WorkGraphCommandEnvelopeSchema.parse(
      createEnvelope(type, payload, { id: "r" })
    );
  expect(
    await handleWorkGraphCommands(
      supervisor,
      envelope("workGraphs.list", { book })
    )
  ).toMatchObject({ status: "rejected" });
});
it("routes through Main and Core and duplicates a real short book with syncable graph files", async () => {
  const { root } = await setup();
  const userDataPath = join(root, "user");
  const catalog = new FolderCatalogStore({ userDataPath });
  const source = await catalog.createShortBook(
    { title: "Graph source", genre: "其他" },
    join(root, "books")
  );
  const ref = { projectType: "short", projectId: source.resource.id };
  const handler = withWorkGraphCommands(
    async () => catalog,
    new LongWorkspaceService({ userDataPath }),
    () => {
      throw new Error("Unrouted graph command");
    }
  );
  const supervisor = {
    requestCommand: async (_worker: string, command: CommandEnvelope) =>
      handler(command, () => undefined)
  };
  const invoke = (type: string, payload: unknown) =>
    handleWorkGraphCommands(
      supervisor,
      WorkGraphCommandEnvelopeSchema.parse(
        createEnvelope(type, payload, { id: "r" })
      )
    );
  const created = await invoke("workGraphs.create", {
    book: ref,
    kind: "character_relation",
    title: "Cast"
  });
  expect(created).toMatchObject({ status: "accepted" });
  if (created?.status !== "accepted") throw new Error("Failed to create graph");
  const { id: graphId } = WorkGraphDocumentSchema.parse(created.payload);
  expect(
    await invoke("workGraphs.applyPatch", { book: ref, graphId, patch })
  ).toMatchObject({ status: "accepted" });
  const files = await readDeviceSyncFiles(
    await catalog.managedProjectDirectory(ref.projectId)
  );
  expect(Object.keys(files)).toContain("graphs/" + graphId + ".json");
  expect(
    Object.keys(files).some((path) => path.includes("graph-history"))
  ).toBe(false);
  const copy = await catalog.duplicateProject({
    domain: "book",
    projectId: ref.projectId
  });
  const copyBook = { ...ref, projectId: copy.projectId };
  expect(await invoke("workGraphs.list", { book: copyBook })).toMatchObject({
    payload: {
      graphs: [{ id: graphId, nodeCount: 1 }]
    }
  });
  expect(
    await invoke("workGraphs.listHistory", { book: copyBook, graphId })
  ).toMatchObject({ payload: [] });
});

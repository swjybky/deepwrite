import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyWorkGraphPayload } from "@deepwrite/contracts";
import { FolderCatalogStore } from "../folder-catalog-store";
import { LongWorkspaceService } from "../long-workspace-service";
import { createGraphBridge } from "./agent-bridge";
import { withWorkGraphCommands } from "./commands";
import { buildChangedSources, graphEvidence, sources } from "./evidence";

const roots: string[] = [];
afterEach(async () => {
  for (const path of roots.splice(0))
    await rm(path, { recursive: true, force: true, maxRetries: 3 });
});

describe("work graph changedSources & evidence", () => {
  it("computes deterministic document hashes and trims large excerpts within budget", () => {
    const book = { projectType: "short" as const, projectId: "short_1" };
    const snap = {
      documents: [
        {
          id: "doc_1",
          content: "Chapter 1 text",
          unitId: "s1",
          kind: "body" as const
        },
        {
          id: "doc_2",
          content: "A".repeat(100_000),
          unitId: "s2",
          kind: "body" as const
        }
      ]
    };
    const { cursor } = sources(book, snap);
    expect(Object.keys(cursor.documentHashes)).toEqual(["doc_1", "doc_2"]);
    expect(cursor.documentHashes.doc_1).toHaveLength(64);
    const evidence = graphEvidence(snap.documents, "s1", "");
    expect(evidence).toContain("Chapter 1 text");
    expect(evidence).toContain("…");
    expect(evidence.length).toBeLessThanOrEqual(90_500);
  });

  it("returns only documents changed since the graph sourceCursor via agent bridge", async () => {
    const root = await mkdtemp(join(tmpdir(), "dw-graph-evidence-"));
    roots.push(root);
    const userDataPath = join(root, "user");
    const catalog = new FolderCatalogStore({ userDataPath });
    const created = await catalog.createShortBook(
      { title: "Evidence Book", genre: "其他" },
      join(root, "books")
    );
    const book = {
      projectType: "short" as const,
      projectId: created.resource.id
    };
    const core = withWorkGraphCommands(
      async () => catalog,
      new LongWorkspaceService({ userDataPath }),
      () => {
        throw new Error("Unrouted");
      }
    );
    const bridge = createGraphBridge(
      book,
      "session",
      "run",
      "zh-CN",
      async (cmd) => core(cmd, () => undefined)
    );
    const graph = await bridge.create({
      kind: "character_relation",
      title: "人物关系图"
    });
    const section = created.resource.draft.sections[0]!;
    await catalog.saveDocument({
      bookId: book.projectId,
      documentId: section.body.id,
      content: "沈渡在渡口收柳青禾为徒。"
    });
    const first = await bridge.changedSources!(graph.id);
    expect(first.evidence).toContain("沈渡在渡口收柳青禾为徒");
    expect(first.sourceCursor.documentHashes[section.body.id]).toBeTruthy();

    await bridge.applyPatch({
      graphId: graph.id,
      patch: { summary: "Sync cursor", sourceCursor: first.sourceCursor }
    });
    const second = await bridge.changedSources!(graph.id);
    expect(second.evidence).toBe("");

    await catalog.saveDocument({
      bookId: book.projectId,
      documentId: section.body.id,
      content: "沈渡在渡口收柳青禾为徒。萧衍追杀沈渡。"
    });
    const third = await bridge.changedSources!(graph.id);
    expect(third.evidence).toContain("萧衍追杀沈渡");
  });

  it("reports deleted and emptied sources instead of an empty diff", () => {
    const book = { projectType: "short" as const, projectId: "short_1" };
    const before = sources(book, {
      documents: [
        { id: "body_a", content: "甲乙是朋友。", unitId: "a", kind: "body" },
        { id: "body_b", content: "乙丙相识。", unitId: "b", kind: "body" },
        { id: "body_c", content: "丙丁同行。", unitId: "c", kind: "body" }
      ]
    }).cursor;
    const now = new Date().toISOString();
    const graph = {
      schemaVersion: 1 as const,
      id: "graph_1",
      kind: "character_relation" as const,
      title: "人物关系图",
      createdAt: now,
      updatedAt: now,
      suppressedKeys: [],
      sourceCursor: before,
      payload: emptyWorkGraphPayload("character_relation")
    };
    const unchanged = { id: "body_c", content: "丙丁同行。" };
    const result = buildChangedSources(
      book,
      graph,
      { documents: [{ id: "body_b", content: "  \n" }, unchanged] },
      "zh-CN"
    );
    expect(result.evidence).toContain("已删除的来源文档： body_a");
    expect(result.evidence).toContain("已清空的来源文档： body_b");
    expect(result.evidence).not.toContain("body_c");
    expect(result.sourceCursor.documentHashes).not.toHaveProperty("body_a");

    const synced = buildChangedSources(
      book,
      { ...graph, sourceCursor: result.sourceCursor },
      { documents: [{ id: "body_b", content: "  \n" }, unchanged] },
      "en-US"
    );
    expect(synced.evidence).toBe("");
  });

  it("includes script scene summary in changedSources", () => {
    const book = { projectType: "script" as const, projectId: "script_1" };
    const now = new Date().toISOString();
    const res = buildChangedSources(
      book,
      {
        schemaVersion: 1,
        id: "graph_1",
        kind: "world_map",
        title: "场景图",
        createdAt: now,
        updatedAt: now,
        suppressedKeys: [],
        sourceCursor: { lastUpdatedAt: now, documentHashes: {} },
        payload: {
          renderer: "geo_map",
          canvasSize: { width: 1600, height: 1000 },
          mapStyle: "minimal",
          regions: [],
          locations: [],
          routes: []
        }
      },
      {
        documents: [
          {
            id: "ep1_body",
            unitId: "ep1",
            kind: "body",
            content: "1. INT. 茶馆 - 日\n沈渡：来了。"
          }
        ]
      },
      "zh-CN"
    );
    expect(res.evidence).toContain("茶馆");
    expect(res.sourceCursor.episodeSceneCounts).toEqual({ ep1: 1 });
  });
});

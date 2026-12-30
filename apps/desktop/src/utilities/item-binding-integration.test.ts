import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MATERIAL_KINDS } from "@deepwrite/contracts";
import { BookTemplateStore } from "../main/book-template-store";
import { FolderCatalogStore } from "./folder-catalog-store";
import { LongWorkspaceService } from "./long-workspace-service";
import { MaterialQueryService } from "./material-query-service";
import {
  MATERIAL_CATALOG_FIRST_PAGE,
  scopedMaterialCandidates
} from "./material-query-scope";
import { MysteryWorkspaceService } from "./mystery-store";

const tempRoots: string[] = [];

async function makeTempRoot(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("single-entry resource bindings across all 6 genres", () => {
  it("enforces zero-privilege-escalation reads across all 6 genres, supports isUnbound entry binding, omits empty fields, and handles missing entries", async () => {
    const root = await makeTempRoot("deepwrite-item-binding-");
    const userDataPath = join(root, "user-data");
    const worksDir = join(root, "works");

    const catalog = new FolderCatalogStore({ userDataPath });
    const longService = new LongWorkspaceService({ userDataPath });
    const mysteryService = new MysteryWorkspaceService({ userDataPath });
    const queryService = new MaterialQueryService(
      catalog,
      longService,
      mysteryService
    );

    // Create a 3-entry material library
    const { resource: matLib } = await catalog.createLibrary({
      domain: "material",
      name: "三条目素材库",
      libraryType: "short",
      materialKind: "character"
    });
    const m1 = await catalog.createLibraryEntry({
      domain: "material",
      libraryId: matLib.id,
      stageId: "character",
      title: "允许条目",
      content: "ALLOWED_MATERIAL_BODY"
    });
    const m2 = await catalog.createLibraryEntry({
      domain: "material",
      libraryId: matLib.id,
      stageId: "character",
      title: "禁止条目",
      content: "FORBIDDEN_MATERIAL_BODY"
    });
    await catalog.createLibraryEntry({
      domain: "material",
      libraryId: matLib.id,
      stageId: "character",
      title: "第三条目",
      content: "THIRD_MATERIAL_BODY"
    });

    // Also create an unbound (isUnbound) material entry
    const unboundRes = await catalog.createUnboundEntry({
      domain: "material",
      stageId: "character",
      title: "未入库素材",
      content: "UNBOUND_MATERIAL_BODY"
    });
    const unboundLibId = unboundRes.libraryId;
    const unboundEntryId = unboundRes.entryId;

    // Create books in all 6 genres, binding only m1 + unboundEntryId
    const entryMap = {
      [matLib.id]: [m1.id],
      [unboundLibId]: [unboundEntryId]
    };
    const { resource: shortBook, projectDirectory: shortDir } =
      await catalog.createShortBook({
        title: "短篇测试",
        genre: "悬疑",
        linkedMaterialEntries: entryMap
      });
    const { resource: scriptBook } = await catalog.createScriptBook({
      title: "剧本测试",
      genre: "悬疑",
      linkedMaterialEntries: entryMap
    });
    const { resource: wemediaBook } = await catalog.createWeMediaBook({
      title: "自媒体测试",
      genre: "行业分析",
      linkedMaterialEntries: entryMap
    });
    const { resource: academicBook } = await catalog.createAcademicBook({
      title: "学术测试",
      subtype: "empirical_paper",
      linkedMaterialEntries: entryMap
    });
    const longOpened = await longService.create(worksDir, {
      title: "长篇测试",
      genre: "悬疑",
      linkedMaterialEntries: entryMap
    });
    const mysteryOpened = await mysteryService.createAtPath(worksDir, {
      title: "剧本杀测试",
      genre: "硬核推理",
      linkedMaterialEntries: entryMap
    });

    // Whole-library binding of isUnbound library must still be rejected
    await expect(
      catalog.updateBook({
        bookId: shortBook.id,
        force: true,
        linkedMaterialIdsByKind: {
          character: [unboundLibId],
          gimmick: [],
          plot: [],
          draft: [],
          other: []
        }
      })
    ).rejects.toThrow();

    // Verify all 6 genres allow reading m1 & unboundEntryId, and forbid reading m2
    const cases = [
      { bookId: shortBook.id, bookType: "short" as const, stageId: "draft" },
      { bookId: scriptBook.id, bookType: "script" as const, stageId: "draft" },
      { bookId: wemediaBook.id, bookType: "wemedia" as const, stageId: "body" },
      {
        bookId: academicBook.id,
        bookType: "academic" as const,
        stageId: "thesis_overview"
      },
      {
        bookId: longOpened.book.id,
        bookType: "long" as const,
        stageId: "draft"
      },
      {
        bookId: mysteryOpened.book.id,
        bookType: "mystery" as const,
        stageId: "truth"
      }
    ];

    for (const c of cases) {
      const scope = {
        bookId: c.bookId,
        bookType: c.bookType,
        stageId: c.stageId,
        kinds: [...MATERIAL_KINDS]
      };
      const listed = await queryService.query({
        scope,
        mode: "list",
        limit: 64
      });
      expect(listed.entries.map((e) => e.entryId).sort()).toEqual(
        [m1.id, unboundEntryId].sort()
      );

      // Direct read of selected entry succeeds
      const allowedRead = await queryService.query({
        scope,
        mode: "read",
        limit: 32,
        entry_id: `material:${matLib.id}:${m1.id}`
      });
      expect(allowedRead.status).toBe("ok");
      expect(allowedRead.content).toContain("ALLOWED_MATERIAL_BODY");

      // Direct read of unselected sibling entry in the same library is denied
      const forbiddenRead = await queryService.query({
        scope,
        mode: "read",
        limit: 32,
        entry_id: `material:${matLib.id}:${m2.id}`
      });
      expect(forbiddenRead.status).toBe("not_found");
      expect(forbiddenRead.content).toBeUndefined();

      // Search never leaks unselected sibling entry
      const searchRes = await queryService.query({
        scope,
        mode: "search",
        limit: 32,
        query: "FORBIDDEN_MATERIAL_BODY"
      });
      expect(searchRes.entries).toEqual([]);
    }

    // Deleting a selected entry produces entry-not-found notice without crashing
    await catalog.removeLibraryEntry({
      domain: "material",
      libraryId: matLib.id,
      entryId: m1.id,
      force: true
    });
    const afterDelete = await queryService.query({
      scope: {
        bookId: shortBook.id,
        bookType: "short",
        stageId: "draft",
        kinds: [...MATERIAL_KINDS]
      },
      mode: "list",
      limit: 64
    });
    expect(afterDelete.entries.map((e) => e.entryId)).toEqual([unboundEntryId]);
    expect(afterDelete.notices.some((n) => n.includes("entry-not-found"))).toBe(
      true
    );

    // Clearing all entry bindings omits linkedMaterialEntries from deepwrite.json
    await catalog.updateBook({
      bookId: shortBook.id,
      force: true,
      linkedMaterialEntries: {}
    });
    const rawShortManifest = JSON.parse(
      await readFile(join(shortDir, "deepwrite.json"), "utf8")
    ) as Record<string, unknown>;
    expect("linkedMaterialEntries" in rawShortManifest).toBe(false);
    expect("linkedSkillEntries" in rawShortManifest).toBe(false);
  });

  it("prioritizes hand-picked single entries ahead of a 100-entry whole library within the 64-entry first-page budget", async () => {
    const root = await makeTempRoot("deepwrite-item-budget-");
    const catalog = new FolderCatalogStore({ userDataPath: root });

    const { resource: bigLib } = await catalog.createLibrary({
      domain: "material",
      name: "百条大库",
      libraryType: "short",
      materialKind: "plot"
    });
    for (let i = 0; i < 80; i += 1) {
      await catalog.createLibraryEntry({
        domain: "material",
        libraryId: bigLib.id,
        stageId: "pacing",
        title: `大库条目-${i}`,
        content: `BODY-${i}`
      });
    }

    const { resource: pickLib } = await catalog.createLibrary({
      domain: "material",
      name: "精选素材库",
      libraryType: "short",
      materialKind: "character"
    });
    const p1 = await catalog.createLibraryEntry({
      domain: "material",
      libraryId: pickLib.id,
      stageId: "character",
      title: "精选一",
      content: "PICK_1"
    });
    const p2 = await catalog.createLibraryEntry({
      domain: "material",
      libraryId: pickLib.id,
      stageId: "character",
      title: "精选二",
      content: "PICK_2"
    });

    const { resource: book } = await catalog.createShortBook({
      title: "预算测试",
      genre: "悬疑",
      linkedMaterialIdsByKind: { plot: [bigLib.id] },
      linkedMaterialEntries: { [pickLib.id]: [p1.id, p2.id] }
    });

    const index = await catalog.indexSnapshot();
    const candidates = scopedMaterialCandidates(index, {
      bookId: book.id,
      bookType: "short",
      stageId: "draft",
      kinds: [...MATERIAL_KINDS]
    });
    const firstPageIds = candidates
      .slice(0, MATERIAL_CATALOG_FIRST_PAGE)
      .map((c) => c.entryId);
    expect(firstPageIds.slice(0, 2).sort()).toEqual([p1.id, p2.id].sort());
    expect(candidates.length).toBe(82);
  });

  it("rewrites single-entry bindings across books and templates on cross-library move and absorbs when target library is whole-bound", async () => {
    const root = await makeTempRoot("deepwrite-item-move-");
    const userDataPath = join(root, "user-data");
    const worksDir = join(root, "works");
    const catalog = new FolderCatalogStore({ userDataPath });
    const longService = new LongWorkspaceService({ userDataPath });
    const mysteryService = new MysteryWorkspaceService({ userDataPath });
    const templateStore = new BookTemplateStore(userDataPath);

    const { resource: srcLib } = await catalog.createLibrary({
      domain: "skill",
      name: "来源技能库",
      libraryType: "short",
      skillKind: "general"
    });
    const { resource: dstLib } = await catalog.createLibrary({
      domain: "skill",
      name: "目标技能库",
      libraryType: "short",
      skillKind: "plot"
    });
    const s1 = await catalog.createLibraryEntry({
      domain: "skill",
      libraryId: srcLib.id,
      stageId: "plot_design",
      title: "移动技能",
      content: "SKILL_MOVE_BODY"
    });

    // Book 1: single-entry binding only -> should migrate to dstLib
    const { resource: book1 } = await catalog.createShortBook({
      title: "迁移测试书1",
      genre: "悬疑",
      linkedSkillEntries: { [srcLib.id]: [s1.id] }
    });
    // Book 2: already has dstLib bound as whole -> should absorb and omit linkedSkillEntries
    const { resource: book2 } = await catalog.createShortBook({
      title: "吸收测试书2",
      genre: "悬疑",
      linkedSkillIdsByKind: { plot: [dstLib.id] },
      linkedSkillEntries: { [srcLib.id]: [s1.id] }
    });
    // Long book + Mystery book + Template
    const longBook = await longService.create(worksDir, {
      title: "长篇迁移",
      genre: "悬疑",
      linkedSkillEntries: { [srcLib.id]: [s1.id] }
    });
    const mysteryBook = await mysteryService.createAtPath(worksDir, {
      title: "剧本杀迁移",
      genre: "硬核推理",
      linkedSkillEntries: { [srcLib.id]: [s1.id] }
    });
    const savedTemplate = await templateStore.save({
      configuration: {
        name: "单条技能模板",
        workspaceType: "short",
        genre: "悬疑",
        characterFormat: "text",
        defaultPlotStageIds: ["plot_design"],
        linkedMaterialIdsByKind: {
          character: [],
          gimmick: [],
          plot: [],
          draft: [],
          other: []
        },
        linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
        linkedSkillEntries: { [srcLib.id]: [s1.id] }
      }
    });

    // Move s1 from srcLib to dstLib
    await catalog.moveLibraryEntry(
      {
        domain: "skill",
        sourceLibraryId: srcLib.id,
        targetLibraryId: dstLib.id,
        entryId: s1.id,
        force: true
      },
      {
        onEntriesMoved: async (domain, moves) => {
          await longService.migrateMovedEntryBindings(domain, moves);
          await mysteryService.migrateMovedEntryBindings(domain, moves);
          await templateStore.migrateMovedEntryBindings(domain, moves);
        }
      }
    );

    const index = await catalog.indexSnapshot();
    const updated1 = index.books.find((b) => b.id === book1.id)!;
    const updated2 = index.books.find((b) => b.id === book2.id)!;
    expect(updated1.linkedSkillEntries).toEqual({ [dstLib.id]: [s1.id] });
    expect(updated2.linkedSkillEntries).toBeUndefined();

    const updatedLong = await longService.open({ bookId: longBook.book.id });
    expect(updatedLong.book.linkedSkillEntries).toEqual({
      [dstLib.id]: [s1.id]
    });

    const updatedMystery = await mysteryService.open({
      bookId: mysteryBook.book.id
    });
    expect(updatedMystery.book.linkedSkillEntries).toEqual({
      [dstLib.id]: [s1.id]
    });

    const templates = await templateStore.list();
    const updatedTpl = templates.find((t) => t.id === savedTemplate.id)!;
    expect(updatedTpl.configuration.linkedSkillEntries).toEqual({
      [dstLib.id]: [s1.id]
    });
  });
});

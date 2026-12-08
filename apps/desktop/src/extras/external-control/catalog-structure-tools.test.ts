import {
  CommandEnvelopeSchema,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import {
  ExternalManageCatalogStructureInputSchema,
  type ExternalCatalogStructureResult
} from "@deepwrite/contracts/external-control";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FolderCatalogConflictError,
  FolderCatalogStore
} from "../../utilities/folder-catalog-store";
import { testAppState } from "./external-control.test-support";
import {
  callExternalControlTool,
  type ExternalControlAppState
} from "./tool-routes";
import { createTrashStore, type TrashStore } from "./trash-store";

describe("external catalog structure changes against the native folder store", () => {
  let root: string;
  let store: FolderCatalogStore;
  let state: ExternalControlAppState;
  let trash: TrashStore;
  let shortId: string;
  let scriptId: string;
  let activeIds = new Set<string>();
  const broadcast = vi.fn();

  async function run(raw: CommandEnvelope): Promise<unknown> {
    const command = CommandEnvelopeSchema.parse(raw);
    switch (command.type) {
      case "catalog.index":
        return store.indexSnapshot();
      case "catalog.mutatePlotStructure":
        return store.mutatePlotStructure(command.payload);
      case "catalog.mutateCharacterStructure":
        return store.mutateCharacterStructure(command.payload);
      case "catalog.createDraftSection":
        return store.createDraftSection(command.payload);
      case "catalog.deleteDraftSection":
        return store.deleteDraftSection(command.payload);
      case "catalog.moveDraftSection":
        return store.moveDraftSection(command.payload);
      case "catalog.readDocument":
        return store.readDocument(command.payload);
      case "catalog.saveDocument":
        return store.saveDocument(command.payload);
      default:
        throw new Error(`unexpected command ${command.type}`);
    }
  }

  async function route(command: CommandEnvelope): Promise<CommandResult> {
    try {
      return {
        status: "accepted",
        requestId: command.id,
        payload: await run(command)
      };
    } catch (error: unknown) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code:
            error instanceof FolderCatalogConflictError
              ? "catalog.conflict"
              : "core.failed",
          message: error instanceof Error ? error.message : "failed"
        }
      };
    }
  }

  const call = (tool: string, args: Record<string, unknown>) =>
    callExternalControlTool(state, tool, args, {
      trash,
      client: { name: "test-client" }
    }) as Promise<ExternalCatalogStructureResult>;

  const get = (workId: string) => call("get_catalog_structure", { workId });
  const mutate = (
    current: ExternalCatalogStructureResult,
    domain: string,
    mutation: Record<string, unknown>,
    extra = {}
  ) =>
    call("manage_catalog_structure", {
      workId: current.workId,
      baseProjectRevision: current.projectRevision,
      domain,
      mutation,
      ...extra
    });

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "dw-structure-")));
    store = new FolderCatalogStore({ userDataPath: join(root, "user-data") });
    trash = createTrashStore({ directory: () => join(root, "trash") });
    activeIds = new Set();
    broadcast.mockClear();
    state = testAppState({
      core: route,
      command: route,
      activeRunCount: () => activeIds.size,
      activeResourceIds: () => activeIds,
      broadcastChange: broadcast
    });
    const projects = join(root, "projects");
    shortId = (
      await store.createShortBook(
        { title: "测试短篇", genre: "悬疑" },
        projects
      )
    ).resource.id;
    scriptId = (
      await store.createScriptBook(
        { title: "测试剧本", genre: "悬疑" },
        projects
      )
    ).resource.id;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("adds, updates, reorders, enables and deletes plot stages with global definitions and local enablement", async () => {
    const start = await get(shortId);
    const created = await mutate(start, "plot", {
      type: "create",
      stageId: "test-plot-stage",
      title: "新增剧情结构",
      description: "结构描述"
    });
    expect(created.plotStages.at(-1)).toEqual({
      id: "test-plot-stage",
      title: "新增剧情结构",
      description: "结构描述",
      enabled: true
    });
    expect(created.projectRevision).toBeGreaterThan(start.projectRevision);
    expect((await get(scriptId)).plotStages.at(-1)?.enabled).toBe(false);
    expect(broadcast).toHaveBeenCalledWith({
      domain: "work",
      resourceId: shortId
    });
    const renamed = await mutate(created, "plot", {
      type: "update",
      stageId: "test-plot-stage",
      title: "修改剧情",
      description: "修改说明"
    });
    expect((await get(scriptId)).plotStages.at(-1)?.title).toBe("修改剧情");
    const reordered = await mutate(renamed, "plot", {
      type: "reorder",
      stageId: "test-plot-stage",
      anchorId: renamed.plotStages[0]!.id,
      position: "before"
    });
    expect(reordered.plotStages[0]?.id).toBe("test-plot-stage");
    const enabled = await mutate(await get(scriptId), "plot", {
      type: "setEnabled",
      stageId: "test-plot-stage",
      enabled: true
    });
    expect(enabled.plotStages[0]?.enabled).toBe(true);
    const deleted = await mutate(
      await get(shortId),
      "plot",
      { type: "delete", stageId: "test-plot-stage" },
      { confirmDelete: true }
    );
    expect(deleted.plotStages.some(({ id }) => id === "test-plot-stage")).toBe(
      false
    );
    expect(
      (await get(scriptId)).plotStages.some(
        ({ id }) => id === "test-plot-stage"
      )
    ).toBe(false);
    await expect(
      store.readDocument({
        projectId: shortId,
        target: "document",
        documentId: "test-plot-stage"
      })
    ).rejects.toThrow();
  });

  it("refuses stale changes, global changes while another work runs, and built-in stage deletion", async () => {
    const start = await get(shortId);
    const builtIn = start.plotStages[0]!;
    activeIds.add(scriptId);
    await expect(
      mutate(start, "plot", {
        type: "update",
        stageId: builtIn.id,
        title: "不应修改",
        description: "说明"
      })
    ).rejects.toMatchObject({ code: "external.busy" });
    const toggled = await mutate(start, "plot", {
      type: "setEnabled",
      stageId: builtIn.id,
      enabled: !builtIn.enabled
    });
    activeIds.clear();
    await expect(
      mutate(start, "plot", {
        type: "setEnabled",
        stageId: builtIn.id,
        enabled: builtIn.enabled
      })
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    await expect(
      mutate(
        toggled,
        "plot",
        { type: "delete", stageId: builtIn.id },
        { confirmDelete: true }
      )
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect((await get(shortId)).plotStages).toEqual(toggled.plotStages);
  });

  it("refuses global deletion before touching any work if another work needs that stage", async () => {
    const stageId = "test-required-stage";
    await mutate(await get(shortId), "plot", {
      type: "create",
      stageId,
      title: "测试必须保留的阶段",
      description: "说明"
    });
    let script = await mutate(await get(scriptId), "plot", {
      type: "setEnabled",
      stageId,
      enabled: true
    });
    for (const stage of script.plotStages) {
      if (stage.id === stageId || !stage.enabled) continue;
      script = await mutate(script, "plot", {
        type: "setEnabled",
        stageId: stage.id,
        enabled: false
      });
    }
    const short = await get(shortId);
    broadcast.mockClear();
    await expect(
      mutate(
        short,
        "plot",
        { type: "delete", stageId },
        { confirmDelete: true }
      )
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect(await get(shortId)).toEqual(short);
    expect(await get(scriptId)).toEqual(script);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it.each(["short", "script"] as const)(
    "creates, renames, reorders and deletes %s character items, then merges text format",
    async (kind) => {
      const workId = kind === "short" ? shortId : scriptId;
      const first = await get(workId);
      const list = await mutate(first, "character", {
        type: "setFormat",
        format: "list"
      });
      const withItem = await mutate(list, "character", {
        type: "createItem",
        itemId: "test-person",
        title: "人物甲"
      });
      const two = await mutate(withItem, "character", {
        type: "createItem",
        itemId: "test-other",
        title: "人物乙"
      });
      const renamed = await mutate(two, "character", {
        type: "updateItem",
        itemId: "test-person",
        title: "新人物甲"
      });
      const moved = await mutate(renamed, "character", {
        type: "moveItem",
        itemId: "test-person",
        direction: "down"
      });
      expect(moved.characterStructure).toMatchObject({
        format: "list",
        items: [
          { id: "test-other", title: "人物乙", order: 1 },
          { id: "test-person", title: "新人物甲", order: 2 }
        ]
      });
      const deleted = await mutate(
        moved,
        "character",
        { type: "deleteItem", itemId: "test-other" },
        { confirmDelete: true }
      );
      expect(deleted.characterStructure).toMatchObject({
        format: "list",
        items: [{ id: "test-person", title: "新人物甲" }]
      });
      await store.saveDocument({
        bookId: workId,
        documentId: "test-person",
        content: "保留文本"
      });
      const latest = await get(workId);
      const merged = await mutate(
        latest,
        "character",
        { type: "setFormat", format: "text" },
        { confirmDelete: true }
      );
      expect(merged.characterStructure).toEqual({ format: "text" });
      expect(
        (
          await store.readDocument({
            projectId: workId,
            target: "document",
            documentId: "character_design"
          })
        ).content
      ).toContain("保留文本");
      expect(
        (await get(kind === "short" ? scriptId : shortId)).characterStructure
      ).toEqual({ format: "text" });
    }
  );

  it.each(["short", "script"] as const)(
    "adds, modifies, moves and trashes %s draft sections with stable document ids",
    async (kind) => {
      const workId = kind === "short" ? shortId : scriptId;
      const start = await get(workId);
      expect(start.bookType).toBe(kind);
      const first = start.draftSections[0]!;
      const added = await mutate(start, "draft", {
        type: "createSection",
        afterSectionId: first.id,
        title: "新增章节",
        wordCountRequirement: "2000"
      });
      const section = added.draftSections.find(
        ({ title }) => title === "新增章节"
      )!;
      expect(section.wordCountRequirement).toBe("2000");
      await store.saveDocument({
        bookId: workId,
        documentId: section.bodyDocumentId,
        content: "正文内容"
      });
      await store.saveDocument({
        bookId: workId,
        documentId: section.characterStateDocumentId,
        content: "状态内容"
      });
      const renamed = await mutate(await get(workId), "draft", {
        type: "renameSection",
        sectionId: section.id,
        title: "修改章节"
      });
      const requirement = await mutate(renamed, "draft", {
        type: "setWordCountRequirement",
        sectionId: section.id,
        wordCountRequirement: "3000"
      });
      const reordered = await mutate(requirement, "draft", {
        type: "reorderSection",
        sectionId: section.id,
        anchorSectionId: first.id,
        position: "before"
      });
      expect(reordered.draftSections[0]).toEqual({
        ...section,
        title: "修改章节",
        wordCountRequirement: "3000"
      });
      const deleted = await mutate(reordered, "draft", {
        type: "deleteSection",
        sectionId: section.id
      });
      expect(deleted.draftSections).toEqual(start.draftSections);
      expect(await trash.get(deleted.trashId!)).toMatchObject({
        title: "修改章节",
        body: "正文内容",
        characterState: "状态内容",
        wordCountRequirement: "3000"
      });
      let remaining = deleted;
      while (remaining.draftSections.length > 1) {
        remaining = await mutate(remaining, "draft", {
          type: "deleteSection",
          sectionId: remaining.draftSections[0]!.id
        });
      }
      await expect(
        mutate(remaining, "draft", {
          type: "deleteSection",
          sectionId: remaining.draftSections[0]!.id
        })
      ).rejects.toMatchObject({ code: "external.invalid_input" });
      expect(await trash.list()).toHaveLength(start.draftSections.length);
    }
  );

  it("rejects wrong domains, missing confirmation, misleading deletion, and force", async () => {
    const base = { workId: shortId, baseProjectRevision: 0 };
    for (const extra of [
      { domain: "draft", mutation: { type: "createItem", title: "人物" } },
      { domain: "plot", mutation: { type: "delete", stageId: "example" } },
      {
        domain: "plot",
        mutation: { type: "delete", stageId: "example", deleteContent: false },
        confirmDelete: true
      },
      { domain: "character", mutation: { type: "setFormat", format: "text" } },
      {
        domain: "character",
        mutation: { type: "deleteItem", itemId: "example" }
      },
      {
        domain: "draft",
        mutation: { type: "createSection", title: "节" },
        force: true
      }
    ]) {
      expect(
        ExternalManageCatalogStructureInputSchema.safeParse({
          ...base,
          ...extra
        }).success
      ).toBe(false);
      await expect(
        call("manage_catalog_structure", { ...base, ...extra })
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    }
    expect(broadcast).not.toHaveBeenCalled();
    await expect(get("missing-work")).rejects.toMatchObject({
      code: "external.not_found"
    });
  });

  it("creates a character entry and a manuscript section with text in one step", async () => {
    const create = (args: Record<string, unknown>) =>
      callExternalControlTool(state, "create_catalog_item", args, {
        trash,
        client: { name: "test-client" }
      }) as Promise<{ documentId: string; revision: string }>;
    const readText = async (workId: string, documentId: string) =>
      (
        await store.readDocument({
          projectId: workId,
          target: "document",
          documentId
        })
      ).content;

    await expect(
      create({ workId: shortId, kind: "character", title: "林舟" })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    await mutate(await get(shortId), "character", {
      type: "setFormat",
      format: "list"
    });
    const character = await create({
      workId: shortId,
      kind: "character",
      title: "林舟",
      content: "冷静的侦探。"
    });
    const structure = await get(shortId);
    expect(structure.characterStructure).toMatchObject({
      format: "list",
      items: [expect.objectContaining({ id: character.documentId })]
    });
    expect(await readText(shortId, character.documentId)).toBe("冷静的侦探。");

    const section = await create({
      workId: scriptId,
      kind: "section",
      title: "第二场",
      content: "夜，码头。",
      wordCountRequirement: "800字"
    });
    const sections = (await get(scriptId)).draftSections;
    expect(sections.at(-1)).toMatchObject({
      title: "第二场",
      wordCountRequirement: "800字",
      bodyDocumentId: section.documentId
    });
    expect(await readText(scriptId, section.documentId)).toBe("夜，码头。");
    await expect(
      create({
        workId: shortId,
        kind: "character",
        title: "x",
        afterSectionId: section.documentId
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    activeIds = new Set([shortId]);
    await expect(
      create({ workId: shortId, kind: "section", title: "忙" })
    ).rejects.toMatchObject({ code: "external.busy" });
  });
});

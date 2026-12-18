import {
  LongWorkspaceOperationError,
  createEmptyLongMarkdownFileReference,
  longChapterBodyFileId,
  longChapterCardFileId,
  longChapterCharacterStateFileId,
  longChapterFilePath,
  longChapterHandoffFileId,
  longWorldbuildingItemContentPath,
  longWorldbuildingItemFileId,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLongCoreCommand } from "../../utilities/long-core-commands";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import { testAppState } from "./external-control.test-support";
import { longStructurePreviewsFor } from "./long-structure-previews";
import {
  type getLongStructure,
  type manageLongStructure,
  type previewLongStructure
} from "./long-structure-tools";
import { callExternalControlTool } from "./tool-routes";
import { createTrashStore } from "./trash-store";

type Structure = Awaited<ReturnType<typeof getLongStructure>>;
type Preview = Awaited<ReturnType<typeof previewLongStructure>>;
type Applied = Awaited<ReturnType<typeof manageLongStructure>>;

const timestamp = "2026-12-05T12:00:00.000Z";
const volumeId = "volume_mcp";
const arcId = "arc_mcp";
const chapterId = "chapter_mcp";
const eventId = "event_mcp";
const chapterPath = longChapterFilePath(chapterId, "body.md");

function chapterFile(
  id: string,
  name: Parameters<typeof longChapterFilePath>[1]
) {
  return createEmptyLongMarkdownFileReference(
    id,
    longChapterFilePath(chapterId, name),
    timestamp
  );
}

describe("external long structure tools against the real project service", () => {
  let root: string;
  let service: LongWorkspaceService;
  let workId: string;
  let activeRuns = 0;
  let dirty = false;
  const broadcastChange = vi.fn();
  let trash: ReturnType<typeof createTrashStore>;

  async function route(command: CommandEnvelope): Promise<CommandResult> {
    try {
      const result = await handleLongCoreCommand(service, command);
      if (!result) throw new Error(`Unexpected command ${command.type}`);
      return result;
    } catch (error: unknown) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code:
            error instanceof LongWorkspaceOperationError
              ? `long.operation.${error.code}`
              : "core.failed",
          message: error instanceof Error ? error.message : "failed"
        }
      };
    }
  }
  const state = testAppState({
    core: route,
    command: route,
    activeRunCount: () => activeRuns,
    activeResourceIds: () => (activeRuns ? new Set([workId]) : new Set()),
    broadcastChange,
    windowRequest: async () => ({ dirty })
  });

  function call<T = unknown>(tool: string, args: Record<string, unknown>) {
    return callExternalControlTool(state, tool, args, {
      trash,
      client: { name: "test-client" }
    }) as Promise<T>;
  }

  function read() {
    return call<Structure>("get_long_structure", { workId });
  }

  function preview(operations: unknown[]) {
    return call<Preview>("preview_long_structure", { workId, operations });
  }

  function apply(operations: unknown[], reviewed: Preview) {
    return call<Applied>("manage_long_structure", {
      workId,
      operations,
      updatedAt: reviewed.updatedAt,
      expectedImpact: reviewed.preview.confirmation
    });
  }

  function applyToken({ previewToken }: Preview) {
    return call<Applied>("manage_long_structure", { previewToken });
  }

  async function mutate(operations: unknown[]) {
    return apply(operations, await preview(operations));
  }

  async function createStructure() {
    const original = await read();
    const operations = [
      {
        type: "volume.create",
        volume: {
          id: volumeId,
          title: "New volume",
          order: original.workspaceIndex.plot.volumes.length + 1,
          summary: ""
        }
      },
      {
        type: "arc.create",
        arc: {
          id: arcId,
          volumeId,
          title: "New arc",
          order: 1,
          outline: ""
        }
      },
      {
        type: "chapter.create",
        chapterCard: {
          id: chapterId,
          volumeId,
          primaryArcId: arcId,
          title: "New chapter",
          narrativeOrder: 1
        },
        files: {
          chapterCardId: chapterId,
          body: chapterFile(longChapterBodyFileId(chapterId), "body.md"),
          card: chapterFile(longChapterCardFileId(chapterId), "card.md"),
          characterState: chapterFile(
            longChapterCharacterStateFileId(chapterId),
            "character-state.md"
          ),
          handoff: chapterFile(
            longChapterHandoffFileId(chapterId),
            "handoff.md"
          ),
          commitId: null
        }
      },
      {
        type: "event.create",
        event: {
          id: eventId,
          title: "New event",
          summary: "",
          timeMode: "unknown",
          timeLabel: "",
          storyOrder: original.workspaceIndex.plot.storyEvents.length + 1,
          location: "",
          arcIds: [arcId],
          characterIds: []
        }
      }
    ];
    const reviewed = await preview(operations);
    expect(reviewed.preview.impact.createdEntityIds).toEqual(
      [arcId, chapterId, eventId, volumeId].sort()
    );
    expect(reviewed.requiresConfirmation).toBe(false);
    expect(await read()).toEqual(original);
    return apply(operations, reviewed);
  }

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "dw-mcp-long-")));
    service = new LongWorkspaceService({ userDataPath: join(root, "profile") });
    const created = await service.create(join(root, "works"), {
      title: "MCP structure sample",
      genre: "科幻"
    });
    workId = created.book.id;
    trash = createTrashStore({ directory: () => join(root, "trash") });
    activeRuns = 0;
    dirty = false;
    broadcastChange.mockClear();
  });

  afterEach(async () => {
    longStructurePreviewsFor(state).clear();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("creates a worldbuilding item once with just the token, without echoing arrays or nulls", async () => {
    const categoryId = "world_rules";
    const id = "worlditem_moon";
    const item = {
      id,
      title: "Moon tides",
      order: 1,
      file: createEmptyLongMarkdownFileReference(
        longWorldbuildingItemFileId(id),
        longWorldbuildingItemContentPath(categoryId, id),
        timestamp
      )
    };
    const reviewed = await preview([
      { type: "worldbuildingItem.create", categoryId, item }
    ]);
    expect(reviewed.requiresConfirmation).toBe(false);
    expect(reviewed.preview.confirmation.impact.deletedFileIds).toEqual([]);
    expect(reviewed.preview.confirmation.entityChanges).toContainEqual(
      expect.objectContaining({ id, action: "create", before: null })
    );
    expect(Date.parse(reviewed.previewExpiresAt)).toBeGreaterThan(Date.now());
    // A direct in-process caller may retain and mutate either object.
    item.title = "Changed by caller";
    reviewed.preview.confirmation.entityChanges.length = 0;
    const [first, retry] = await Promise.allSettled([
      applyToken(reviewed),
      applyToken(reviewed)
    ]);
    expect(first).toMatchObject({
      status: "fulfilled",
      value: { workId, impact: { createdEntityIds: [id] } }
    });
    expect(retry).toMatchObject({
      status: "rejected",
      reason: { code: "external.stale_revision" }
    });
    const { workspaceIndex } = await read();
    expect(
      workspaceIndex.worldbuilding.find((c) => c.id === categoryId)
    ).toMatchObject({
      items: [{ id, title: "Moon tides" }]
    });
    expect(broadcastChange).toHaveBeenCalledTimes(1);
  });

  it("binds the preview to its client, work, operations, timestamp and full impact", async () => {
    const operations = [
      {
        type: "volume.create",
        volume: { id: volumeId, title: "Second", order: 2, summary: "" }
      }
    ];
    const reviewed = await preview(operations);
    const { previewToken, updatedAt } = reviewed;
    const expectedImpact = reviewed.preview.confirmation;
    const full = {
      workId,
      operations,
      updatedAt,
      expectedImpact,
      previewToken
    };
    await expect(
      callExternalControlTool(
        state,
        "manage_long_structure",
        { previewToken },
        {
          trash,
          client: { name: "another-client" }
        }
      )
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    await expect(
      call("manage_long_structure", { ...full, previewToken: "unknown" })
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    for (const mismatch of [
      { workId: "longbook_other" },
      { operations: [{ type: "volume.delete", id: volumeId }] },
      { updatedAt: "2000-01-01T00:00:00.000Z" },
      { expectedImpact: { ...expectedImpact, entityChanges: [] } }
    ]) {
      await expect(
        call("manage_long_structure", { ...full, ...mismatch })
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    }
    expect(broadcastChange).not.toHaveBeenCalled();
    await expect(call("manage_long_structure", full)).resolves.toMatchObject({
      impact: { createdEntityIds: [volumeId] }
    });
  });

  it("reserves trash before a virtual directory deletion and restores through the real service", async () => {
    await createStructure();
    const remove = () =>
      callExternalControlTool(
        state,
        "manage_document",
        {
          workId,
          action: "delete",
          documentId: longChapterBodyFileId(chapterId)
        },
        { trash, client: { name: "test-client" }, virtualDirectory: true }
      );
    vi.spyOn(trash, "save").mockRejectedValueOnce(new Error("disk full"));
    await expect(remove()).rejects.toThrow();
    expect(
      (await read()).workspaceIndex.chapters.some(
        (c) => c.chapterCardId === chapterId
      )
    ).toBe(true);
    await remove();
    const [record] = await trash.list();
    expect(record).toMatchObject({
      structure: {
        type: "long",
        restorePointId: expect.stringMatching(/^restore_trash/u)
      }
    });
    expect(
      (await read()).workspaceIndex.chapters.some(
        (c) => c.chapterCardId === chapterId
      )
    ).toBe(false);
    await call("restore_trash_item", { trashId: record!.id });
    expect(
      (await read()).workspaceIndex.chapters.some(
        (c) => c.chapterCardId === chapterId
      )
    ).toBe(true);
  });

  it("keeps the token through a busy editor and restores a token-approved deletion", async () => {
    await createStructure();
    const reviewed = await preview([
      { type: "event.delete", id: eventId },
      { type: "volume.delete", id: volumeId }
    ]);
    expect(reviewed.requiresConfirmation).toBe(true);
    dirty = true;
    await expect(applyToken(reviewed)).rejects.toMatchObject({
      code: "external.busy"
    });
    dirty = false;
    const result = await applyToken(reviewed);
    expect(result.impact.deletedEntityIds).toContain(chapterId);
    expect(result.restorePoint?.id).toMatch(/^restore_/u);
    await call("restore_long_structure", {
      workId,
      restorePointId: result.restorePoint!.id
    });
    await expect(applyToken(reviewed)).rejects.toMatchObject({
      code: "external.stale_revision"
    });
    expect(
      (await read()).workspaceIndex.plot.chapterCards.map((c) => c.id)
    ).toContain(chapterId);
  });

  it("creates and updates volumes, plot points, chapter cards and story events", async () => {
    const created = await createStructure();
    const index = created.workspaceIndex;
    expect(index.plot.volumes).toContainEqual(
      expect.objectContaining({ id: volumeId, title: "New volume" })
    );
    expect(index.plot.arcs).toContainEqual(
      expect.objectContaining({ id: arcId, volumeId })
    );
    expect(index.plot.chapterCards).toContainEqual(
      expect.objectContaining({ id: chapterId, primaryArcId: arcId })
    );
    expect(index.plot.storyEvents).toContainEqual(
      expect.objectContaining({ id: eventId, arcIds: [arcId] })
    );
    const directory = await service.resolveProjectDirectory(workId);
    expect(await readFile(join(directory, chapterPath), "utf8")).toBe("");

    const result = await mutate([
      {
        type: "volume.update",
        id: volumeId,
        patch: { title: "Updated volume" }
      },
      { type: "arc.update", id: arcId, patch: { title: "Updated arc" } },
      {
        type: "chapter.update",
        id: chapterId,
        patch: { title: "Updated chapter" }
      },
      { type: "event.update", id: eventId, patch: { title: "Updated event" } }
    ]);
    const { workspaceIndex } = await read();
    expect(workspaceIndex).toEqual(result.workspaceIndex);
    expect(
      workspaceIndex.plot.volumes.find(({ id }) => id === volumeId)?.title
    ).toBe("Updated volume");
    expect(workspaceIndex.plot.arcs.find(({ id }) => id === arcId)?.title).toBe(
      "Updated arc"
    );
    expect(
      workspaceIndex.plot.chapterCards.find(({ id }) => id === chapterId)?.title
    ).toBe("Updated chapter");
    expect(
      workspaceIndex.plot.storyEvents.find(({ id }) => id === eventId)?.title
    ).toBe("Updated event");
    expect(JSON.stringify(result)).not.toContain(root);
    expect(broadcastChange.mock.calls).toEqual([
      [{ domain: "work", resourceId: workId }],
      [{ domain: "work", resourceId: workId }]
    ]);
  });

  it("previews deletion cascades, saves undo data and restores actual text", async () => {
    await createStructure();
    await service.writeDocument({
      bookId: workId,
      fileId: longChapterBodyFileId(chapterId),
      content: "Body to retain"
    });
    const operations = [
      { type: "event.delete", id: eventId },
      { type: "volume.delete", id: volumeId }
    ];
    const reviewed = await preview(operations);
    expect(reviewed.requiresConfirmation).toBe(true);
    expect(reviewed.preview.impact.deletedEntityIds).toEqual(
      expect.arrayContaining([volumeId, arcId, chapterId, eventId])
    );
    await expect(
      call("manage_long_structure", {
        workId,
        operations,
        updatedAt: reviewed.updatedAt
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });

    dirty = true;
    await expect(apply(operations, reviewed)).rejects.toMatchObject({
      code: "external.busy"
    });
    dirty = false;
    const deleted = await apply(operations, reviewed);
    expect(deleted.restorePoint?.id).toMatch(/^restore_/u);
    expect(
      deleted.workspaceIndex.plot.volumes.map(({ id }) => id)
    ).not.toContain(volumeId);
    expect(deleted.workspaceIndex.plot.arcs.map(({ id }) => id)).not.toContain(
      arcId
    );
    expect(
      deleted.workspaceIndex.plot.chapterCards.map(({ id }) => id)
    ).not.toContain(chapterId);
    expect(
      deleted.workspaceIndex.plot.storyEvents.map(({ id }) => id)
    ).not.toContain(eventId);
    const directory = await service.resolveProjectDirectory(workId);
    await expect(
      readFile(join(directory, chapterPath), "utf8")
    ).rejects.toMatchObject({
      code: "ENOENT"
    });
    dirty = true;
    await expect(
      call("restore_long_structure", {
        workId,
        restorePointId: deleted.restorePoint!.id
      })
    ).rejects.toMatchObject({ code: "external.busy" });
    dirty = false;
    expect(
      await call("restore_long_structure", {
        workId,
        restorePointId: deleted.restorePoint!.id
      })
    ).toMatchObject({ workId, restoredFileCount: expect.any(Number) });
    expect(
      (await read()).workspaceIndex.plot.chapterCards.map(({ id }) => id)
    ).toContain(chapterId);
    expect(await readFile(join(directory, chapterPath), "utf8")).toBe(
      "Body to retain"
    );
    expect(broadcastChange).toHaveBeenCalledTimes(3);
  });

  it("rejects a stale preview even for a non-destructive update and blocks active writes", async () => {
    await createStructure();
    const operations = [
      {
        type: "volume.update",
        id: volumeId,
        patch: { title: "Unreviewed title" }
      }
    ];
    const reviewed = await preview(operations);
    activeRuns = 1;
    await expect(applyToken(reviewed)).rejects.toMatchObject({
      code: "external.busy"
    });
    await expect(apply(operations, reviewed)).rejects.toMatchObject({
      code: "external.busy"
    });
    activeRuns = 0;
    await mutate([
      {
        type: "volume.update",
        id: volumeId,
        patch: { title: "Concurrent title" }
      }
    ]);
    await expect(apply(operations, reviewed)).rejects.toMatchObject({
      code: "external.stale_revision"
    });
    await expect(applyToken(reviewed)).rejects.toMatchObject({
      code: "external.stale_revision"
    });
    expect(
      (await read()).workspaceIndex.plot.volumes.find(
        ({ id }) => id === volumeId
      )?.title
    ).toBe("Concurrent title");
    expect(broadcastChange).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid ids, empty batches, raw document writes and invalid references", async () => {
    await expect(
      call("get_long_structure", { workId: "book-short" })
    ).rejects.toMatchObject({
      code: "external.invalid_input"
    });
    await expect(
      call("get_long_structure", { workId: "longbook_missing" })
    ).rejects.toMatchObject({
      code: "external.not_found"
    });
    await expect(preview([])).rejects.toMatchObject({
      code: "external.invalid_input"
    });
    await expect(
      call("preview_long_structure", {
        workId,
        operations: [{ type: "volume.delete", id: volumeId }],
        documentWrites: []
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    await expect(
      preview([{ type: "volume.delete", id: volumeId }])
    ).rejects.toMatchObject({
      code: "external.invalid_input"
    });
    expect(broadcastChange).not.toHaveBeenCalled();
  });

  it("creates a plot point and a chapter card with its text in one step", async () => {
    type Created = { id: string };
    const create = (args: Record<string, unknown>) =>
      call<Created>("create_long_item", { workId, ...args });
    const volume = await create({
      kind: "volume",
      meta: { title: "Volume one" }
    });
    const arc = await create({
      kind: "arc",
      meta: { title: "The letter arrives", volume_id: volume.id },
      content: "A mysterious letter reaches the protagonist."
    });
    const card = await create({
      kind: "chapter_card",
      meta: {
        title: "Chapter one",
        volume_id: volume.id,
        primary_arc_id: arc.id
      },
      content: "Goal: open the letter."
    });
    const { workspaceIndex } = await read();
    expect(workspaceIndex.plot.arcs).toContainEqual(
      expect.objectContaining({
        id: arc.id,
        volumeId: volume.id,
        summary: "A mysterious letter reaches the protagonist."
      })
    );
    expect(workspaceIndex.plot.chapterCards).toContainEqual(
      expect.objectContaining({ id: card.id, primaryArcId: arc.id })
    );
    const directory = await service.resolveProjectDirectory(workId);
    expect(
      await readFile(
        join(directory, longChapterFilePath(card.id, "card.md")),
        "utf8"
      )
    ).toBe("Goal: open the letter.");
    expect(broadcastChange).toHaveBeenCalledTimes(3);

    await expect(
      create({ kind: "chapter_card", meta: { title: "No volume" } })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    activeRuns = 1;
    await expect(
      create({ kind: "volume", meta: { title: "Busy" } })
    ).rejects.toMatchObject({ code: "external.busy" });
  });
});

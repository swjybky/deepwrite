import { mkdir, writeFile } from "node:fs/promises";
import {
  FolderCatalogStore,
  describe,
  expect,
  it,
  join,
  makeTemporaryRoot,
  readFile
} from "./folder-catalog-store.test-support";
import {
  DEFAULT_WEMEDIA_STAGE_TEMPLATES,
  DEFAULT_WEMEDIA_WRITING_CONTEXT,
  DEFAULT_WEMEDIA_STAGES,
  CurrentWeMediaBookProjectManifestSchema,
  WritingFileSchema,
  WeMediaWritingIndexSchema,
  createShortWorkspaceContentRevision,
  type WeMediaStageMutation
} from "@deepwrite/contracts";
async function setup() {
  const root = await makeTemporaryRoot("deepwrite-wemedia-");
  const store = new FolderCatalogStore({ userDataPath: root });
  const { resource: book, projectDirectory: dir } =
    await store.createWeMediaBook({ title: "测试文章", genre: "产品评测" });
  const bookId = book.id;
  const mutate = (
    mutation: WeMediaStageMutation,
    baseProjectRevision?: number
  ) => store.mutateWeMediaStages({ bookId, mutation, baseProjectRevision });
  const manifest = async () =>
    CurrentWeMediaBookProjectManifestSchema.parse(
      JSON.parse(await readFile(join(dir, "deepwrite.json"), "utf8"))
    );
  return { root, dir, store, book, bookId, mutate, manifest };
}
describe("WeMedia folder catalog", () => {
  it("writes all three enabled stages and guidance, isolated from global plot stages", async () => {
    const { root, dir, store, book, bookId, manifest } = await setup();
    expect(book.stages).toEqual(DEFAULT_WEMEDIA_STAGES);
    expect((await manifest()).stages).toEqual(book.stages);
    for (const { id } of DEFAULT_WEMEDIA_STAGES)
      expect(await readFile(join(dir, "stages", id + ".md"), "utf8")).toBe(
        DEFAULT_WEMEDIA_STAGE_TEMPLATES[id]
      );
    expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toBe(
      DEFAULT_WEMEDIA_WRITING_CONTEXT
    );
    expect(
      (await store.indexSnapshot()).books.find((b) => b.id === bookId)
    ).toMatchObject({
      bookType: "wemedia",
      documents: book.documents.map((d) => ({
        id: d.id,
        content: "",
        contentBytes: Buffer.byteLength(d.content)
      }))
    });
    expect(
      await readFile(join(root, "catalog-registry.json"), "utf8")
    ).not.toContain("stages/topic.md");
  });
  it("atomically creates, edits, toggles, reorders, moves and deletes custom stages", async () => {
    const { dir, book, mutate, manifest } = await setup();
    const created = await mutate({
      action: "create",
      title: " Review ",
      description: " 说明 ",
      content: "提问"
    });
    const stageId = created.stages.at(-1)!.id;
    expect(stageId).toMatch(/^stage_/u);
    const path = join(dir, "stages", stageId + ".md");
    expect(await readFile(path, "utf8")).toBe("提问");
    await expect(
      mutate(
        { action: "toggle", stageId, enabled: false },
        book.projectRevision
      )
    ).rejects.toThrow();
    await expect(
      mutate({ action: "create", title: "review", description: "检查" })
    ).rejects.toThrow();
    await expect(
      mutate({ action: "update", stageId, title: "正文", description: "检查" })
    ).rejects.toThrow();
    const updated = await mutate({
      action: "update",
      stageId,
      title: "问答",
      description: "问答说明"
    });
    expect(updated.documents.at(-1)).toMatchObject({
      title: "问答",
      content: "提问"
    });
    await mutate({ action: "toggle", stageId, enabled: false });
    expect(await readFile(path, "utf8")).toBe("提问");
    const reordered = await mutate({
      action: "reorder",
      stageId,
      anchorId: "topic",
      position: "before"
    });
    expect(reordered.stages[0]).toMatchObject({ id: stageId, enabled: false });
    const moved = await mutate({ action: "move", stageId, direction: "down" });
    expect(moved.stages[1]!.id).toBe(stageId);
    expect((await manifest()).documents.at(-1)!.path).toBe(
      "stages/" + stageId + ".md"
    );
    await mutate({ action: "delete", stageId });
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await manifest()).stages).toEqual(book.stages);
  });
  it("protects defaults and limits, retaining disabled files without allowing agent reads", async () => {
    const { dir, bookId, store, mutate, manifest } = await setup();
    for (const { id } of DEFAULT_WEMEDIA_STAGES)
      await expect(mutate({ action: "delete", stageId: id })).rejects.toThrow(
        "不可删除"
      );
    await expect(
      mutate({ action: "toggle", stageId: "body", enabled: false })
    ).rejects.toThrow("保持启用");
    for (const stageId of ["topic", "outline"])
      await mutate({ action: "toggle", stageId, enabled: false });
    const scope = { bookId, bookType: "wemedia" as const };
    await expect(
      store.readWritingWorkspace(
        { ...scope, query: { mode: "file", documentId: "topic" } },
        "run"
      )
    ).rejects.toThrow();
    await mkdir(join(dir, "images"));
    await writeFile(join(dir, "images", "chart.png"), "image");
    const index = WeMediaWritingIndexSchema.parse(
      await store.readWritingWorkspace(
        { ...scope, query: { mode: "index" } },
        "run"
      )
    );
    expect(index.stages.map((s) => s.id)).toEqual(["body"]);
    expect(index.existingImagePaths).toEqual(["images/chart.png"]);
    expect(index.agentsMd).toBe(DEFAULT_WEMEDIA_WRITING_CONTEXT);
    expect(await readFile(join(dir, "stages/topic.md"), "utf8")).toBe(
      DEFAULT_WEMEDIA_STAGE_TEMPLATES.topic
    );
    for (let i = 0; i < 13; i++)
      await mutate({
        action: "create",
        title: "阶段" + i,
        description: "详情"
      });
    await expect(
      mutate({ action: "create", title: "额外", description: "详情" })
    ).rejects.toThrow("16");
    expect((await manifest()).documents).toHaveLength(16);
  });
  it("saves with revision checks, validates agent images, copies content and local context", async () => {
    const { store, bookId, mutate } = await setup();
    const input = {
      bookId,
      documentId: "body",
      content: "正文内容",
      baseRevision: createShortWorkspaceContentRevision(
        DEFAULT_WEMEDIA_STAGE_TEMPLATES.body
      )
    };
    await store.saveDocument(input);
    await expect(store.saveDocument(input)).rejects.toThrow();
    await expect(
      store.saveDocument({
        ...input,
        baseRevision: createShortWorkspaceContentRevision(input.content),
        content: "![假图](images/missing.png)",
        versionOrigin: { runId: "r", sessionId: "s", summary: "插图" }
      })
    ).rejects.toThrow("图片不存在");
    await store.writeWritingContext({ bookId, content: "自定义口吻" });
    await mutate({
      action: "update",
      stageId: "body",
      title: "成稿",
      description: "文章"
    });
    await mutate({ action: "toggle", stageId: "topic", enabled: false });
    const copy = await store.duplicateProject({
      domain: "book",
      projectId: bookId
    });
    expect(
      (await store.readWritingContext({ bookId: copy.projectId })).content
    ).toBe("自定义口吻");
    expect(
      await store.readDocument({
        target: "document",
        projectId: copy.projectId,
        documentId: "body"
      })
    ).toMatchObject({ content: "正文内容", title: "成稿" });
    expect(
      (await store.snapshot()).books.find((b) => b.id === copy.projectId)
    ).toMatchObject({
      stages: [{ enabled: false }, { enabled: true }, { enabled: true }]
    });

    const scope = { bookId, bookType: "wemedia" as const };
    const index = WeMediaWritingIndexSchema.parse(
      await store.readWritingWorkspace(
        { ...scope, query: { mode: "index" } },
        "run-wm-agents"
      )
    );
    expect(index.agentsMd).toBe("自定义口吻");
    expect(index.agentsMdRevision).toBe(
      createShortWorkspaceContentRevision("自定义口吻")
    );
    const file = WritingFileSchema.parse(
      await store.readWritingWorkspace(
        { ...scope, query: { mode: "file", documentId: "agents_md" } },
        "run-wm-agents"
      )
    );
    expect(file).toMatchObject({
      mode: "file",
      id: "agents_md",
      content: "自定义口吻",
      revision: createShortWorkspaceContentRevision("自定义口吻")
    });
  });
});

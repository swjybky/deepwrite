import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow, Dialog } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOOK_SHARE_FORMAT,
  BookShareExportResultSchema,
  BookShareExportSummarySchema,
  BookShareImportPreviewSchema,
  BookShareImportResultSchema,
  createBlankDwPreset,
  createDwPresetMember,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import {
  createBookShareController,
  type BookShareCommandContext
} from "../../main/ipc/book-share-commands";
import { DwPresetStore } from "../dw-preset/store";
import { FolderCatalogStore } from "../folder-catalog-store";
import { withLocalBackupCommands } from "../local-backup/commands";
import { openVerifiedBackupZipArchive } from "../local-backup/zip-archive";
import { LongWorkspaceService } from "../long-workspace-service";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

interface TestEnv {
  root: string;
  userDataPath: string;
  workspaceDir: string;
  catalog: FolderCatalogStore;
  long: LongWorkspaceService;
  teams: AgentTeamConfigStore;
  presets: DwPresetStore;
  controller: ReturnType<typeof createBookShareController>;
  send: (
    type: CommandEnvelope["type"],
    payload: unknown
  ) => Promise<CommandResult>;
}

async function createTestEnv(prefix: string): Promise<TestEnv> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  tempDirs.push(root);
  const userDataPath = join(root, "user-data");
  const workspaceDir = join(root, "workspace");
  await mkdir(userDataPath, { recursive: true });
  await mkdir(workspaceDir, { recursive: true });

  const catalog = new FolderCatalogStore({ userDataPath });
  const long = new LongWorkspaceService({ userDataPath });
  const teams = new AgentTeamConfigStore(userDataPath);
  const presets = new DwPresetStore({
    directory: join(workspaceDir, "presets")
  });

  const coreHandler = withLocalBackupCommands(
    {
      userDataPath,
      requireCatalogStore: async () => catalog,
      longWorkspaceService: long
    },
    async (command) => ({
      status: "rejected",
      requestId: command.id,
      error: { code: "unhandled", message: `Unhandled: ${command.type}` }
    })
  );

  const controller = createBookShareController();
  const ctx: BookShareCommandContext = {
    supervisor: {
      requestCommand: async (_target, command) =>
        await coreHandler(command, () => undefined, {
          worker: "core",
          requestId: command.id,
          requestInternalCommand: async (_t, internalCmd) => ({
            status: "rejected",
            requestId: internalCmd.id,
            error: { code: "unsupported", message: "unsupported" }
          })
        })
    },
    agentTeamConfigStore: teams,
    window: {} as BrowserWindow,
    dialog: {
      showSaveDialog: vi.fn(async () => ({ canceled: true })),
      showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] }))
    } as unknown as Pick<Dialog, "showSaveDialog" | "showOpenDialog">,
    documentsPath: root,
    appVersion: "1.9.0",
    platform: "linux",
    isTestEnvironment: true,
    webContentsId: 1,
    isMainFrame: true,
    isAppBusy: () => false,
    flushRenderer: vi.fn(async () => undefined),
    workspaceDirectory: async () => workspaceDir,
    requireSelectedWorkspaceDirectory: async () => workspaceDir,
    showItemInFolder: vi.fn(),
    broadcastResourceChanged: vi.fn()
  };

  let seq = 0;
  const send = async (
    type: CommandEnvelope["type"],
    payload: unknown
  ): Promise<CommandResult> => {
    seq += 1;
    const envelope = createEnvelope(type, payload as never, {
      id: `cmd_${seq}`,
      correlationId: `cmd_${seq}`
    }) as CommandEnvelope;
    const res = await controller.handleCommand(ctx, envelope);
    if (!res) throw new Error(`Controller did not handle ${type}`);
    return res;
  };

  return {
    root,
    userDataPath,
    workspaceDir,
    catalog,
    long,
    teams,
    presets,
    controller,
    send
  };
}

async function seedLongBookWithAllDependencies(env: TestEnv) {
  const matLib = await env.catalog.createLibrary({
    domain: "material",
    name: "玄幻世界素材库",
    materialKind: "plot",
    parentDirectory: join(env.workspaceDir, "materials")
  });
  await env.catalog.createLibraryEntry({
    domain: "material",
    libraryId: matLib.resource.id,
    stageId: "intro",
    title: "秘境设定",
    content: "混沌秘境灵气浓度十倍于外界。"
  });
  const skillLib = await env.catalog.createLibrary({
    domain: "skill",
    name: "修仙文风技能库",
    skillKind: "style",
    parentDirectory: join(env.workspaceDir, "skills")
  });
  await env.catalog.createLibraryEntry({
    domain: "skill",
    libraryId: skillLib.resource.id,
    stageId: "outline",
    title: "节奏控场",
    content: "章末留钩子。"
  });

  const createdLong = await env.long.create(join(env.workspaceDir, "books"), {
    title: "杂灵根修士",
    genre: "玄幻",
    linkedMaterialIdsByKind: {
      character: [],
      gimmick: [],
      plot: [matLib.resource.id],
      draft: [],
      other: []
    },
    linkedSkillIdsByKind: {
      general: [],
      plot: [],
      style: [skillLib.resource.id],
      other: []
    }
  });
  const bookId = createdLong.book.id;

  const createdPreset = await env.presets.create("古风掌世预设");
  const updatedPreset = await env.presets.save({
    ...createdPreset,
    description: "测试关联预设描述"
  });

  const createdTeamCatalog = await env.teams.create({
    workspaceType: "long",
    name: "修仙专用团队"
  });
  const team = createdTeamCatalog.teams.find((t) => t.name === "修仙专用团队")!;
  const dwMember = createDwPresetMember(updatedPreset);
  const nextSettings = structuredClone(team.settings);
  nextSettings.teams[0]!.subagents.push({
    id: "preset_writer",
    name: "古风写手",
    description: "基于 DW 预设写正文",
    systemPrompt: "DW 预设成员",
    enabled: true,
    agentMode: "pure-bare",
    modelMode: "inherit",
    dwPreset: dwMember
  });
  await env.teams.save({
    teamId: team.id,
    settings: nextSettings
  });
  await env.teams.setBookBinding({
    bookId,
    workspaceType: "long",
    teamIds: [team.id]
  });

  return {
    bookId,
    matLibId: matLib.resource.id,
    skillLibId: skillLib.resource.id,
    teamId: team.id,
    presetId: updatedPreset.id
  };
}

describe("Book Share 迁移分享导出与导入", () => {
  it("round trips a WeMedia ZIP including a disabled custom stage and its context", async () => {
    const source = await createTestEnv("dw-wemedia-src-");
    const target = await createTestEnv("dw-wemedia-dst-");
    const bookId = (
      await source.catalog.createWeMediaBook(
        { title: "专栏", genre: "人物故事" },
        join(source.workspaceDir, "books")
      )
    ).resource.id;
    await source.catalog.mutateWeMediaStages({
      bookId,
      mutation: {
        action: "create",
        stageId: "stage_custom",
        title: "采访",
        description: "记录",
        content: "问答"
      }
    });
    await source.catalog.mutateWeMediaStages({
      bookId,
      mutation: { action: "toggle", stageId: "stage_custom", enabled: false }
    });
    await source.catalog.writeWritingContext({ bookId, content: "专栏口吻" });
    const savePath = join(source.root, "article.zip");
    await source.send("bookShare.setTestDialogPaths", { savePath });
    expect(
      await source.send("bookShare.export", {
        kind: "book",
        bookId,
        scope: "book"
      })
    ).toMatchObject({ status: "accepted" });
    await target.send("bookShare.setTestDialogPaths", { openPath: savePath });
    const result = await target.send("bookShare.chooseImportPackage", {});
    const preview = BookShareImportPreviewSchema.parse(
      result.status === "accepted" ? result.payload : null
    );
    expect(preview.book.workSubtype).toBe("wemedia");
    const apply = await target.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: [],
      selectedSkillKeys: [],
      selectedTeamIds: [],
      selectedPresetIds: [],
      conflictPolicy: "keep_both"
    });
    const id = BookShareImportResultSchema.parse(
      apply.status === "accepted" ? apply.payload : null
    ).importedBook.id;
    expect(
      (await target.catalog.readWritingContext({ bookId: id })).content
    ).toBe("专栏口吻");
    const book = (await target.catalog.snapshot()).books.find(
      (b) => b.id === id
    );
    expect(book?.bookType).toBe("wemedia");
    if (book?.bookType !== "wemedia") throw new Error("Expected WeMedia book");
    expect(book.stages.at(-1)).toMatchObject({
      id: "stage_custom",
      enabled: false
    });
    expect(book.documents.at(-1)?.content).toBe("问答");
  });
  it("导出本书生成底层文件夹 ZIP，并可在目标环境通过预览直接导入", async () => {
    const source = await createTestEnv("dw-share-src-book-");
    const target = await createTestEnv("dw-share-dst-book-");
    const seeded = await seedLongBookWithAllDependencies(source);
    const zipPath = join(source.root, "only-book.zip");

    await source.send("bookShare.setTestDialogPaths", { savePath: zipPath });
    const exportRes = await source.send("bookShare.export", {
      kind: "long-book",
      bookId: seeded.bookId,
      scope: "book"
    });
    expect(exportRes.status).toBe("accepted");
    const exported = BookShareExportResultSchema.parse(
      exportRes.status === "accepted" ? exportRes.payload : null
    );
    expect(exported.scope).toBe("book");
    expect(exported.materialCount).toBe(0);
    expect(exported.teamCount).toBe(0);

    // Verify raw folder layout (no manifest.json, clean single root folder)
    const zip = await openVerifiedBackupZipArchive(zipPath);
    try {
      expect(zip.has("manifest.json")).toBe(false);
      expect(zip.entryNames.some((n) => n.endsWith("/deepwrite.json"))).toBe(
        true
      );
      expect(zip.entryNames.some((n) => n.endsWith("/long/index.json"))).toBe(
        true
      );
    } finally {
      await zip.close();
    }

    // Import into clean target environment
    await target.send("bookShare.setTestDialogPaths", { openPath: zipPath });
    const previewRes = await target.send("bookShare.chooseImportPackage", {});
    expect(previewRes.status).toBe("accepted");
    const preview = BookShareImportPreviewSchema.parse(
      previewRes.status === "accepted" ? previewRes.payload : null
    );
    expect(preview.packageType).toBe("book-only");
    expect(preview.book.title).toBe("杂灵根修士");
    expect(preview.book.status).toBe("new");
    expect(preview.materials).toHaveLength(0);
    expect(preview.teams).toHaveLength(0);
    expect(preview.presets).toHaveLength(0);

    const applyRes = await target.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: [],
      selectedSkillKeys: [],
      selectedTeamIds: [],
      selectedPresetIds: [],
      conflictPolicy: "keep_both"
    });
    expect(applyRes.status).toBe("accepted");
    const applied = BookShareImportResultSchema.parse(
      applyRes.status === "accepted" ? applyRes.payload : null
    );
    expect(applied.importedBook.title).toBe("杂灵根修士");
    expect(applied.importedBook.outcome).toBe("added");

    const targetBooks = await target.long.list();
    expect(
      targetBooks.books.some((b) => b.id === applied.importedBook.id)
    ).toBe(true);
  });

  it("导出所有完整打包作品、关联素材、技能、绑定团队及 DW 预设并完整还原", async () => {
    const source = await createTestEnv("dw-share-src-all-");
    const target = await createTestEnv("dw-share-dst-all-");
    const seeded = await seedLongBookWithAllDependencies(source);

    // Inspect summary first
    const inspectRes = await source.send("bookShare.inspectExport", {
      kind: "long-book",
      bookId: seeded.bookId
    });
    expect(inspectRes.status).toBe("accepted");
    const summary = BookShareExportSummarySchema.parse(
      inspectRes.status === "accepted" ? inspectRes.payload : null
    );
    expect(summary.materials.map((m) => m.title)).toEqual(["玄幻世界素材库"]);
    expect(summary.skills.map((s) => s.title)).toEqual(["修仙文风技能库"]);
    expect(summary.teams.map((t) => t.name)).toEqual(["修仙专用团队"]);
    expect(summary.presets.map((p) => p.name)).toEqual(["古风掌世预设"]);

    // Export full share bundle
    const zipPath = join(source.root, "full-bundle.zip");
    await source.send("bookShare.setTestDialogPaths", { savePath: zipPath });
    const exportRes = await source.send("bookShare.export", {
      kind: "long-book",
      bookId: seeded.bookId,
      scope: "all"
    });
    expect(exportRes.status).toBe("accepted");
    const exported = BookShareExportResultSchema.parse(
      exportRes.status === "accepted" ? exportRes.payload : null
    );
    expect(exported.scope).toBe("all");
    expect(exported.materialCount).toBe(1);
    expect(exported.skillCount).toBe(1);
    expect(exported.teamCount).toBe(1);
    expect(exported.presetCount).toBe(1);

    const zip = await openVerifiedBackupZipArchive(zipPath);
    try {
      const manifest = await zip.readJsonObject("manifest.json");
      expect(manifest?.format).toBe(BOOK_SHARE_FORMAT);
    } finally {
      await zip.close();
    }

    // Preview & Import into clean target environment
    await target.send("bookShare.setTestDialogPaths", { openPath: zipPath });
    const previewRes = await target.send("bookShare.chooseImportPackage", {});
    expect(previewRes.status).toBe("accepted");
    const preview = BookShareImportPreviewSchema.parse(
      previewRes.status === "accepted" ? previewRes.payload : null
    );
    expect(preview.packageType).toBe("book-bundle");
    expect(preview.materials).toHaveLength(1);
    expect(preview.skills).toHaveLength(1);
    expect(preview.teams).toHaveLength(1);
    expect(preview.presets).toHaveLength(1);

    const applyRes = await target.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: preview.materials.map((m) => m.key),
      selectedSkillKeys: preview.skills.map((s) => s.key),
      selectedTeamIds: preview.teams.map((t) => t.id),
      selectedPresetIds: preview.presets.map((p) => p.id),
      conflictPolicy: "keep_both"
    });
    expect(applyRes.status).toBe("accepted");
    const applied = BookShareImportResultSchema.parse(
      applyRes.status === "accepted" ? applyRes.payload : null
    );
    expect(applied.importedBook.outcome).toBe("added");
    expect(applied.materials.added).toBe(1);
    expect(applied.skills.added).toBe(1);
    expect(applied.teams.added).toBe(1);
    expect(applied.presets.added).toBe(1);
    expect(applied.boundTeamCount).toBe(1);

    // Verify recipient has the book, linked libraries, bound team, and DW preset!
    const targetBooks = await target.long.list();
    const importedBook = targetBooks.books.find(
      (b) => b.id === applied.importedBook.id
    )!;
    expect(importedBook.linkedMaterialIdsByKind.plot).toEqual([
      seeded.matLibId
    ]);
    expect(importedBook.linkedSkillIdsByKind.style).toEqual([
      seeded.skillLibId
    ]);

    const targetTeams = await target.teams.list();
    expect(targetTeams.bookBindings?.[applied.importedBook.id]).toEqual([
      seeded.teamId
    ]);
    expect(targetTeams.teams.some((t) => t.id === seeded.teamId)).toBe(true);

    const targetPresets = await target.presets.listFull();
    expect(targetPresets.some((p) => p.id === seeded.presetId)).toBe(true);
    expect(
      targetPresets.find((p) => p.id === seeded.presetId)?.description
    ).toBe("测试关联预设描述");
  });

  it("冲突时 keep_both 生成新副本并重映射团队与预设关联，replace 需确认后覆盖", async () => {
    const source = await createTestEnv("dw-share-src-conflict-");
    const seeded = await seedLongBookWithAllDependencies(source);
    const zipPath = join(source.root, "conflict-bundle.zip");

    await source.send("bookShare.setTestDialogPaths", { savePath: zipPath });
    const exportRes = await source.send("bookShare.export", {
      kind: "long-book",
      bookId: seeded.bookId,
      scope: "all"
    });
    expect(exportRes.status).toBe("accepted");

    // Mutate local team & DW preset in source so re-importing causes conflicts!
    const localPreset = await source.presets.get(seeded.presetId);
    await source.presets.save({
      ...localPreset,
      description: "本地已修改的预设描述"
    });
    const localCatalog = await source.teams.list();
    const localTeam = localCatalog.teams.find((t) => t.id === seeded.teamId)!;
    const mutatedSettings = structuredClone(localTeam.settings);
    mutatedSettings.parallelSubagents = true;
    await source.teams.save({
      teamId: localTeam.id,
      settings: mutatedSettings
    });

    // Preview detects team & preset conflicts
    await source.send("bookShare.setTestDialogPaths", { openPath: zipPath });
    const previewRes = await source.send("bookShare.chooseImportPackage", {});
    expect(previewRes.status).toBe("accepted");
    const preview = BookShareImportPreviewSchema.parse(
      previewRes.status === "accepted" ? previewRes.payload : null
    );
    expect(preview.teams[0]?.status).toBe("conflict_same_id");
    expect(preview.presets[0]?.status).toBe("conflict_same_id");

    // Attempting replace without confirmReplace is rejected
    const rejectedReplace = await source.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: preview.materials.map((m) => m.key),
      selectedSkillKeys: preview.skills.map((s) => s.key),
      selectedTeamIds: preview.teams.map((t) => t.id),
      selectedPresetIds: preview.presets.map((p) => p.id),
      conflictPolicy: "replace"
    });
    expect(rejectedReplace.status).toBe("rejected");

    // keep_both duplicates conflicting team & preset and keeps member.dwPreset.preset.id linked to the new preset!
    const keepBothRes = await source.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: preview.materials.map((m) => m.key),
      selectedSkillKeys: preview.skills.map((s) => s.key),
      selectedTeamIds: preview.teams.map((t) => t.id),
      selectedPresetIds: preview.presets.map((p) => p.id),
      conflictPolicy: "keep_both"
    });
    expect(keepBothRes.status).toBe("accepted");
    const keepBoth = BookShareImportResultSchema.parse(
      keepBothRes.status === "accepted" ? keepBothRes.payload : null
    );
    expect(keepBoth.teams.duplicated).toBe(1);
    expect(keepBoth.presets.duplicated).toBe(1);

    const afterPresets = await source.presets.listFull();
    expect(afterPresets).toHaveLength(2);
    const duplicatedPreset = afterPresets.find(
      (p) => p.id !== seeded.presetId
    )!;
    expect(duplicatedPreset.description).toBe("测试关联预设描述");

    const afterTeams = await source.teams.list();
    const duplicatedTeam = afterTeams.teams.find(
      (t) => t.name.startsWith("修仙专用团队 (") && t.id !== seeded.teamId
    )!;
    const presetMember = duplicatedTeam.settings.teams[0]!.subagents.find(
      (s) => s.id === "preset_writer"
    );
    expect(presetMember?.dwPreset?.preset.id).toBe(duplicatedPreset.id);

    // Replace with confirmReplace overwrites local preset & team cleanly
    await source.send("bookShare.setTestDialogPaths", { openPath: zipPath });
    const preview2Res = await source.send("bookShare.chooseImportPackage", {});
    const preview2 = BookShareImportPreviewSchema.parse(
      preview2Res.status === "accepted" ? preview2Res.payload : null
    );
    const replaceRes = await source.send("bookShare.applyImport", {
      previewId: preview2.previewId,
      selectedMaterialKeys: preview2.materials.map((m) => m.key),
      selectedSkillKeys: preview2.skills.map((s) => s.key),
      selectedTeamIds: preview2.teams.map((t) => t.id),
      selectedPresetIds: preview2.presets.map((p) => p.id),
      conflictPolicy: "replace",
      confirmReplace: true
    });
    expect(replaceRes.status).toBe("accepted");
    const replaced = BookShareImportResultSchema.parse(
      replaceRes.status === "accepted" ? replaceRes.payload : null
    );
    expect(replaced.teams.replaced).toBe(1);
    expect(replaced.presets.replaced).toBe(1);
    const restoredPreset = await source.presets.get(seeded.presetId);
    expect(restoredPreset.description).toBe("测试关联预设描述");
  });

  it("未显式绑定团队的作品导出所有时不带出全局默认团队，且短篇作品同样支持", async () => {
    const source = await createTestEnv("dw-share-short-src-");
    const target = await createTestEnv("dw-share-short-dst-");

    // Create a short book with NO explicit team binding
    const shortBook = (
      await source.catalog.createShortBook(
        { title: "雨夜短篇", genre: "悬疑" },
        join(source.workspaceDir, "books")
      )
    ).resource;

    // Ensure there IS a custom preset/team in source, NOT bound to shortBook
    const extraPreset = createBlankDwPreset({
      id: "dwp_unrelated",
      name: "无关预设"
    });
    await source.presets.importPreset(extraPreset);

    const zipPath = join(source.root, "short-all.zip");
    await source.send("bookShare.setTestDialogPaths", { savePath: zipPath });
    const exportRes = await source.send("bookShare.export", {
      kind: "book",
      bookId: shortBook.id,
      scope: "all"
    });
    expect(exportRes.status).toBe("accepted");
    const exported = BookShareExportResultSchema.parse(
      exportRes.status === "accepted" ? exportRes.payload : null
    );
    expect(exported.teamCount).toBe(0);
    expect(exported.presetCount).toBe(0);

    await target.send("bookShare.setTestDialogPaths", { openPath: zipPath });
    const previewRes = await target.send("bookShare.chooseImportPackage", {});
    const preview = BookShareImportPreviewSchema.parse(
      previewRes.status === "accepted" ? previewRes.payload : null
    );
    expect(preview.book.workSubtype).toBe("short");
    expect(preview.teams).toHaveLength(0);
    expect(preview.presets).toHaveLength(0);

    const applyRes = await target.send("bookShare.applyImport", {
      previewId: preview.previewId,
      selectedMaterialKeys: [],
      selectedSkillKeys: [],
      selectedTeamIds: [],
      selectedPresetIds: [],
      conflictPolicy: "keep_both"
    });
    expect(applyRes.status).toBe("accepted");
    const applied = BookShareImportResultSchema.parse(
      applyRes.status === "accepted" ? applyRes.payload : null
    );
    expect(applied.importedBook.kind).toBe("book");
    expect(applied.importedBook.workSubtype).toBe("short");
    expect(applied.importedBook.title).toBe("雨夜短篇");
  });
});

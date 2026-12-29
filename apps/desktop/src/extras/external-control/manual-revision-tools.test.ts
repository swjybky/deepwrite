import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ManualRevisionCommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope
} from "@deepwrite/contracts";
import type {
  ExternalControlResourceChange,
  ExternalWindowRequest
} from "@deepwrite/contracts/external-control";
import { joinManualRevisionShareFile } from "@deepwrite/shared";
import { sha256Hex } from "@deepwrite/shared/node";
import { handleManualRevisionCommands } from "../../main/ipc/manual-revision-commands";
import { FolderCatalogStore } from "../../utilities/folder-catalog-store";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import { withManualRevisionCommands } from "../../utilities/manual-revisions/commands";
import { MysteryWorkspaceService } from "../../utilities/mystery-store";
import { testAppState } from "./external-control.test-support";
import { callExternalControlTool } from "./tool-routes";
import { createTrashStore } from "./trash-store";

describe("external-control manual revision MCP tools", () => {
  let root: string;
  let workId: string;
  let workDir: string;
  let sectionDocId: string;
  let broadcast: ReturnType<
    typeof vi.fn<(change: ExternalControlResourceChange) => void>
  >;
  let windowRequest: ReturnType<
    typeof vi.fn<(request: ExternalWindowRequest) => Promise<unknown>>
  >;
  let core: (
    command: CommandEnvelope
  ) => Promise<
    ReturnType<typeof handleManualRevisionCommands> extends Promise<infer R>
      ? NonNullable<R>
      : never
  >;
  let commandInterceptor:
    ((command: CommandEnvelope) => Promise<void> | void) | undefined;
  let trash: ReturnType<typeof createTrashStore>;
  let call: (
    tool: string,
    args?: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "dw-ext-mr-")));
    const options = { userDataPath: join(root, "profile") };
    const catalog = new FolderCatalogStore(options);
    const longs = new LongWorkspaceService(options);
    const mysteries = new MysteryWorkspaceService(options);
    const created = await catalog.createShortBook(
      { title: "测试短篇", genre: "悬疑" },
      root
    );
    workId = created.resource.id;
    workDir = created.projectDirectory;
    const section = await catalog.createDraftSection({
      bookId: workId,
      title: "第03节"
    });
    sectionDocId = section.body.id;

    const coreHandler = withManualRevisionCommands(
      async () => catalog,
      longs,
      async (command) => {
        if (command.type === "catalog.index") {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await catalog.indexSnapshot()
          };
        }
        if (command.type === "dwPreset.listTrash") {
          return {
            status: "accepted",
            requestId: command.id,
            payload: { items: [] }
          };
        }
        throw new Error(`Unhandled core command: ${command.type}`);
      },
      mysteries
    );

    commandInterceptor = undefined;
    core = async (command: CommandEnvelope) =>
      coreHandler(command, () => undefined);
    const supervisor = {
      requestCommand: async (_worker: string, command: CommandEnvelope) =>
        core(command)
    };
    broadcast = vi.fn();
    windowRequest = vi.fn(async (request: ExternalWindowRequest) => {
      if (request.action === "start_run") {
        return {
          runId: "run_opt_1",
          sessionId: "sess_opt_1",
          workId: request.target.id,
          status: "running",
          mode: "normal",
          reply: "",
          changes: []
        };
      }
      return { dirty: false };
    });

    const appState = testAppState({
      core,
      command: async (command) => {
        await commandInterceptor?.(command);
        if (command.type.startsWith("manualRevisions.")) {
          const parsed = ManualRevisionCommandEnvelopeSchema.parse(command);
          const handled = await handleManualRevisionCommands(
            { supervisor },
            parsed
          );
          if (handled) return handled;
        }
        return core(command);
      },
      broadcastChange: broadcast,
      windowRequest,
      dataDirectory: () => join(root, "profile")
    });
    trash = createTrashStore({ directory: () => join(root, "trash") });
    call = (tool, args = {}) =>
      callExternalControlTool(appState, tool, args, {
        trash,
        client: { name: "test-agent" }
      }) as Promise<Record<string, unknown>>;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  async function readIndexCache() {
    const text = await readFile(
      join(workDir, ".deepwrite", "manual-revisions", "index-cache.json"),
      "utf8"
    );
    return JSON.parse(text) as Record<string, unknown>;
  }

  it("writes and reads distilled experience with optimistic revision guard and broadcast", async () => {
    const initial = await call("get_manual_revisions", { workId });
    expect(initial).toMatchObject({
      workId,
      workspace: "short",
      recordCount: 0,
      records: [],
      experience: { exists: false, content: "", revision: null }
    });

    const written = await call("write_manual_experience", {
      workId,
      content: "# 改稿总纲\n\n- 少用抽象形容词\n",
      baseRevision: null
    });
    expect(written).toMatchObject({
      workId,
      exists: true,
      characters: expect.any(Number)
    });
    expect(typeof written.revision).toBe("string");
    expect(broadcast).toHaveBeenCalledWith({
      domain: "manual_revisions",
      resourceId: workId
    });

    await expect(
      call("write_manual_experience", {
        workId,
        content: "stale",
        baseRevision: "2020-01-01T00:00:00.000Z"
      })
    ).rejects.toMatchObject({ code: "external.stale_revision" });

    const withoutExp = await call("get_manual_revisions", {
      workId,
      includeExperience: false
    });
    expect(withoutExp.experience).toBeUndefined();
  });

  it("imports structured payload in append and replace modes, computes metadata, backs up to trash, and restores", async () => {
    const beforeText = "前文铺垫。\n\n他非常愤怒地推开门。\n\n门外下着雨。";
    const afterText = "前文铺垫。\n\n他一脚踹开门，指节发白。\n\n门外下着雨。";

    const imported = await call("import_manual_revisions", {
      workId,
      mode: "append",
      payload: {
        experience: "# 专属改稿经验\n\n- 情绪改动作细节\n",
        records: [
          {
            section: "第03节",
            title: "第03节动作精修",
            summary: "去掉直白情绪词",
            beforeText,
            afterText,
            changes: [
              {
                before: "他非常愤怒地推开门。",
                after: "他一脚踹开门，指节发白。",
                reason: "用肢体动作代替情绪直白陈述"
              }
            ]
          }
        ]
      }
    });

    expect(imported).toMatchObject({
      workId,
      mode: "append",
      added: 1,
      skipped: 0,
      invalid: 0,
      totalRecords: 1,
      experienceUpdated: true
    });
    expect(broadcast).toHaveBeenCalledWith({
      domain: "manual_revisions",
      resourceId: workId
    });

    const detailed = await call("get_manual_revisions", {
      workId,
      includeRecords: true
    });
    const records = detailed.records as Array<Record<string, unknown>>;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      title: "第03节动作精修",
      overallNote: "去掉直白情绪词",
      documentTitle: "第03节 · 正文",
      beforeSha256: sha256Hex(beforeText),
      afterSha256: sha256Hex(afterText),
      stats: { changeCount: 1, includedCount: 1 }
    });
    const firstChange = (
      records[0]!.changes as Array<Record<string, unknown>>
    )[0]!;
    expect(firstChange).toMatchObject({
      beforeStart: 3,
      afterStart: 3,
      contextBefore: "前文铺垫。",
      contextAfter: "门外下着雨。",
      reason: "用肢体动作代替情绪直白陈述"
    });
    const cacheAfterAppend = await readIndexCache();
    expect(Object.keys(cacheAfterAppend)).toEqual([records[0]!.id]);

    // Replace mode with a new structured record backs up old records & experience to trash
    const replaced = await call("import_manual_revisions", {
      workId,
      mode: "replace",
      payload: {
        experience: "# 新版改稿总纲\n\n- 只保留短句\n",
        records: [
          {
            section: sectionDocId,
            title: "覆盖后的新记录",
            summary: "新版样本",
            beforeText: "旧句一",
            afterText: "新句一"
          }
        ]
      }
    });

    expect(replaced).toMatchObject({
      mode: "replace",
      added: 1,
      totalRecords: 1,
      experienceUpdated: true,
      trashId: expect.any(String)
    });
    const afterReplace = await call("get_manual_revisions", { workId });
    expect((afterReplace.experience as { content: string }).content).toContain(
      "新版改稿总纲"
    );
    expect(
      (afterReplace.records as Array<{ title: string }>).map((r) => r.title)
    ).toEqual(["覆盖后的新记录"]);

    const cacheAfterReplace = await readIndexCache();
    expect(Object.keys(cacheAfterReplace)).toHaveLength(1);

    // Restoring trash brings back the previous record & experience
    await call("restore_trash_item", { trashId: replaced.trashId });
    const afterRestore = await call("get_manual_revisions", { workId });
    expect((afterRestore.experience as { content: string }).content).toContain(
      "专属改稿经验"
    );
    expect(
      (afterRestore.records as Array<{ title: string }>).map((r) => r.title)
    ).toContain("第03节动作精修");
  });

  it("imports standard bundleMarkdown and deletes selected or all records and experience", async () => {
    // Seed one record via payload first, read raw markdown from disk to construct a valid bundle
    await call("import_manual_revisions", {
      workId,
      mode: "replace",
      payload: {
        experience: "初版经验",
        records: [
          {
            section: "第03节",
            title: "样本甲",
            beforeText: "A旧",
            afterText: "A新"
          },
          {
            section: "第03节",
            title: "样本乙",
            beforeText: "B旧",
            afterText: "B新"
          }
        ]
      }
    });
    const seeded = await call("get_manual_revisions", { workId });
    const [first, second] = seeded.records as Array<{ id: string }>;
    const rawFirst = await readFile(
      join(workDir, "manual-revisions", `${first!.id}.md`),
      "utf8"
    );
    const bundle = joinManualRevisionShareFile({
      experience: "# Bundle 导入经验\n\n- 对白短促",
      records: [{ id: first!.id, text: rawFirst }]
    });

    const bundleResult = await call("import_manual_revisions", {
      workId,
      mode: "replace",
      sourceTitle: "外部经验包",
      bundleMarkdown: bundle
    });
    expect(bundleResult).toMatchObject({
      mode: "replace",
      added: 1,
      totalRecords: 1,
      experienceUpdated: true
    });

    // Delete single record by id
    const deletedOne = await call("delete_manual_revisions", {
      workId,
      recordIds: [first!.id]
    });
    expect(deletedOne).toMatchObject({
      workId,
      deletedRecordIds: [first!.id],
      deletedRecords: 1,
      clearedExperience: false,
      trashId: expect.any(String)
    });
    expect(await readIndexCache()).toEqual({});

    // Re-add two records and clear everything at once
    await call("import_manual_revisions", {
      workId,
      mode: "append",
      payload: {
        records: [
          { title: "待清一", beforeText: "1", afterText: "2" },
          { title: "待清二", beforeText: "3", afterText: "4" }
        ]
      }
    });
    expect(second!.id).toBeTruthy();

    const clearedAll = await call("delete_manual_revisions", {
      workId,
      clearAllRecords: true,
      clearExperience: true
    });
    expect(clearedAll).toMatchObject({
      workId,
      deletedRecords: 2,
      clearedExperience: true,
      trashId: expect.any(String)
    });

    const empty = await call("get_manual_revisions", { workId });
    expect(empty).toMatchObject({
      recordCount: 0,
      records: [],
      experience: { exists: false, content: "", revision: null }
    });
    expect(await readIndexCache()).toEqual({});
  });

  it("triggers native refine optimization via run_manual_revision_optimize and validates preconditions", async () => {
    await expect(
      call("run_manual_revision_optimize", {
        workId,
        documentIds: ["nonexistent-doc"]
      })
    ).rejects.toMatchObject({ code: "external.not_found" });

    await expect(
      call("run_manual_revision_optimize", {
        workId,
        documentIds: [sectionDocId]
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });

    await call("write_manual_experience", {
      workId,
      content: "# 精修规则\n\n- 增强悬疑节奏"
    });

    const started = await call("run_manual_revision_optimize", {
      workId,
      documentIds: [sectionDocId],
      instruction: "重点压缩冗长心理描写"
    });
    expect(started).toMatchObject({
      runId: "run_opt_1",
      sessionId: "sess_opt_1",
      workId,
      status: "running"
    });
    expect(windowRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "start_run",
        target: { kind: "short", id: workId },
        newConversation: true,
        message: expect.stringContaining("/基于修改记录精修正文")
      })
    );
    const sent = windowRequest.mock.calls[0]![0] as Extract<
      ExternalWindowRequest,
      { action: "start_run" }
    >;
    expect(sent.message).toContain(sectionDocId);
    expect(sent.message).toContain("重点压缩冗长心理描写");
  });

  it("backs up and restores full-text snapshots, target binding, and analysis links, and preserves trash on conflict or failure", async () => {
    const beforeText = "原稿第一段。\n\n原稿第二段。";
    const afterText = "精修第一段。\n\n原稿第二段。";
    await call("import_manual_revisions", {
      workId,
      mode: "replace",
      payload: {
        experience: "# 初始经验\n\n- 保留动作细节\n",
        records: [
          {
            section: sectionDocId,
            title: "完整快照样本",
            summary: "带全文快照和分析链接",
            beforeText,
            afterText
          }
        ]
      }
    });
    const initialList = (
      await call("get_manual_revisions", { workId, includeRecords: true })
    ).records as Array<Record<string, unknown>>;
    const recordId = initialList[0]!.id as string;
    const originalTarget = initialList[0]!.target;
    const originalTargetKey = initialList[0]!.targetKey;
    const originalDocTitle = initialList[0]!.documentTitle;

    // Attach an analysisLink via core updateMeta
    const analysisLink = {
      sessionId: "sess-distill-1",
      experienceFile: "manual-revisions/distilled-experience.md",
      analyzedAt: "2026-12-28T10:00:00.000Z"
    } as const;
    const updateRes = await core(
      createEnvelope(
        "manualRevisions.updateMeta",
        {
          workspace: "short" as const,
          bookId: workId,
          recordId,
          appendAnalysisLink: analysisLink
        },
        { id: "cmd-link" }
      )
    );
    expect(updateRes.status).toBe("accepted");

    // Delete record and experience into trash
    const deleted = await call("delete_manual_revisions", {
      workId,
      clearAllRecords: true,
      clearExperience: true
    });
    const trashId = deleted.trashId as string;
    expect(trashId).toBeTruthy();

    // Restore from trash: fullText, target binding, documentTitle, and analysisLinks must all survive
    await call("restore_trash_item", { trashId });
    const readFull = await core(
      createEnvelope(
        "manualRevisions.read",
        {
          workspace: "short" as const,
          bookId: workId,
          recordId,
          includeFullText: true
        },
        { id: "cmd-read-full" }
      )
    );
    expect(readFull.status).toBe("accepted");
    expect(
      (readFull as { payload: Record<string, unknown> }).payload
    ).toMatchObject({
      id: recordId,
      target: originalTarget,
      targetKey: originalTargetKey,
      documentTitle: originalDocTitle,
      analysisLinks: [analysisLink],
      fullTextAvailable: true,
      beforeText,
      afterText
    });

    // Trash item is removed after verified restore
    const remainingTrash = (await call("list_trash")).items as Array<{
      trashId: string;
    }>;
    expect(remainingTrash.some((item) => item.trashId === trashId)).toBe(false);

    // Same-ID conflict during restore must fail AND retain the trash backup
    const deletedAgain = await call("delete_manual_revisions", {
      workId,
      recordIds: [recordId]
    });
    const conflictTrashId = deletedAgain.trashId as string;
    // Re-insert the same native record directly so ID collides on restore
    const savedTrash = await trash.get(conflictTrashId);
    expect(savedTrash?.kind).toBe("manual_revisions");
    if (savedTrash?.kind === "manual_revisions" && savedTrash.nativeRecords) {
      await core(
        createEnvelope(
          "manualRevisions.importRecords",
          {
            workspace: "short" as const,
            bookId: workId,
            sourceTitle: "conflict",
            source: {
              kind: "native" as const,
              records: savedTrash.nativeRecords
            }
          },
          { id: "cmd-reinsert" }
        )
      );
    }
    await expect(
      call("restore_trash_item", { trashId: conflictTrashId })
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    // Trash backup must still be present
    const trashAfterConflict = (await call("list_trash")).items as Array<{
      trashId: string;
    }>;
    expect(
      trashAfterConflict.some((item) => item.trashId === conflictTrashId)
    ).toBe(true);
  });

  it("refuses deletion when a full-text snapshot is corrupt and cannot be backed up completely", async () => {
    await call("import_manual_revisions", {
      workId,
      mode: "replace",
      payload: {
        records: [
          {
            section: sectionDocId,
            title: "待校验快照",
            beforeText: "原句",
            afterText: "新句"
          }
        ]
      }
    });
    const list = (await call("get_manual_revisions", { workId }))
      .records as Array<{ id: string }>;
    const recordId = list[0]!.id;

    // Corrupt the compressed snapshot file on disk
    await writeFile(
      join(
        workDir,
        ".deepwrite",
        "manual-revisions",
        "snapshots",
        `${recordId}.json.gz`
      ),
      "corrupted-gzip-bytes",
      "utf8"
    );

    await expect(
      call("delete_manual_revisions", {
        workId,
        clearAllRecords: true
      })
    ).rejects.toMatchObject({ code: "external.not_ready" });

    // Record must NOT have been deleted
    const afterRefusal = await call("get_manual_revisions", { workId });
    expect(afterRefusal.recordCount).toBe(1);
  });

  it("retries and merges experience on concurrent desktop edits during MCP append import", async () => {
    await call("write_manual_experience", {
      workId,
      content: "# 初始经验\n\n- 规则一\n"
    });

    // Simulate a desktop save landing right before MCP's first writeExperience call
    let injectedRace = false;
    commandInterceptor = async (command) => {
      if (command.type === "manualRevisions.writeExperience" && !injectedRace) {
        injectedRace = true;
        await core(
          createEnvelope(
            "manualRevisions.writeExperience",
            {
              workspace: "short" as const,
              bookId: workId,
              content: "# 初始经验\n\n- 规则一\n- 桌面刚保存的新规则\n"
            },
            { id: "cmd-desktop-race" }
          )
        );
      }
    };

    const imported = await call("import_manual_revisions", {
      workId,
      mode: "append",
      sourceTitle: "并发来源",
      payload: {
        experience: "- MCP 追加的新规则\n"
      }
    });
    expect(imported.experienceUpdated).toBe(true);
    expect(injectedRace).toBe(true);

    const latest = await call("get_manual_revisions", { workId });
    const content = (latest.experience as { content: string }).content;
    expect(content).toContain("桌面刚保存的新规则");
    expect(content).toContain("MCP 追加的新规则");
  });
});

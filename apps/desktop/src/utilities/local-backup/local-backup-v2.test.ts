import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  LOCAL_BACKUP_FORMAT_VERSION,
  createBlankDwPreset,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { DwPresetStore } from "../dw-preset/store";
import { FolderCatalogStore } from "../folder-catalog-store";
import { LongWorkspaceService } from "../long-workspace-service";
import { exportLocalBackupAtPath, withLocalBackupCommands } from "./commands";
import { getLocalBackupInventory } from "./inventory";
import {
  previewLocalBackupArchive,
  readAndValidateBackupArchive
} from "./remap-and-validate";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(
      () => undefined
    );
  }
});

async function makeEnv(prefix: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  tempDirs.push(root);
  const userDataPath = join(root, "user-data");
  const workspaceDir = join(root, "workspace");
  await mkdir(userDataPath, { recursive: true });
  await mkdir(workspaceDir, { recursive: true });
  const catalog = new FolderCatalogStore({ userDataPath });
  const long = new LongWorkspaceService({ userDataPath });
  return { root, userDataPath, workspaceDir, catalog, long };
}

function createSampleSqliteDb(dbPath: string, title: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL);
      INSERT INTO sessions (id, title) VALUES ('sess_1', '${title}');
    `);
  } finally {
    db.close();
  }
}

function readSampleSqliteTitle(dbPath: string): string | undefined {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT title FROM sessions WHERE id = 'sess_1'")
      .get() as { title?: string } | undefined;
    return row?.title;
  } finally {
    db.close();
  }
}

describe("Core 本地备份 v2（DW 预设、工作目录拆书辅助数据、对话历史分片快照）", () => {
  it("完整导出并跨机导入 DW 预设、拆书来源与对话历史库（支持仅选扩展数据）", async () => {
    const src = await makeEnv("dw-v2-src-");
    const dst = await makeEnv("dw-v2-dst-");

    // 1. Seed DW preset in source workspace/presets
    const presetStoreSrc = new DwPresetStore({
      directory: join(src.workspaceDir, "presets")
    });
    const preset = createBlankDwPreset({
      id: "dwp_migration_1",
      name: "悬疑主笔预设"
    });
    await presetStoreSrc.importPreset(preset);

    // 2. Seed workspace auxiliary analysis data
    await mkdir(join(src.workspaceDir, "short-book-analysis-sources"), {
      recursive: true
    });
    await writeFile(
      join(src.workspaceDir, "short-book-analysis-sources", "src_1.json"),
      JSON.stringify({ id: "src_1", title: "短篇拆书样本" }),
      "utf8"
    );
    await mkdir(
      join(src.workspaceDir, "long-book-decomposition-jobs", "job_1"),
      { recursive: true }
    );
    await writeFile(
      join(
        src.workspaceDir,
        "long-book-decomposition-jobs",
        "job_1",
        "state.json"
      ),
      JSON.stringify({ id: "job_1", status: "done" }),
      "utf8"
    );

    // 3. Seed SQLite conversation database
    const srcDbDir = join(src.userDataPath, "renderer-state");
    await mkdir(srcDbDir, { recursive: true });
    const srcDbPath = join(srcDbDir, "conversations.sqlite");
    createSampleSqliteDb(srcDbPath, "来自旧电脑的对话");

    // Verify inventory discovers presets + workspace-analysis-data + conversation-history
    const inv = await getLocalBackupInventory(
      src.userDataPath,
      src.workspaceDir
    );
    expect(inv.presets?.map((p) => p.id)).toEqual(["dwp_migration_1"]);
    expect(inv.bundles?.map((b) => b.id).sort()).toEqual([
      "conversation-history",
      "workspace-analysis-data"
    ]);

    // Export ONLY extension keys (no works selected)
    const archivePath = join(src.root, "full-v2.dwbackup.zip");
    const exported = await exportLocalBackupAtPath({
      userDataPath: src.userDataPath,
      workspaceDirectory: src.workspaceDir,
      targetPath: archivePath,
      selectedKeys: [
        "dw-preset:dwp_migration_1",
        "bundle:workspace-analysis-data",
        "bundle:conversation-history"
      ],
      appVersion: "1.10.0",
      platform: "darwin"
    });
    expect(exported.itemCount).toBe(3);

    const validated = await readAndValidateBackupArchive(archivePath);
    expect(validated.manifest.formatVersion).toBe(LOCAL_BACKUP_FORMAT_VERSION);
    expect(validated.presets).toHaveLength(1);
    expect(validated.bundles?.has("workspace-analysis-data")).toBe(true);
    expect(validated.bundles?.has("conversation-history")).toBe(true);

    // Preview on clean destination machine
    const preview = await previewLocalBackupArchive({
      archivePath,
      userDataPath: dst.userDataPath,
      workspaceDirectory: dst.workspaceDir
    });
    expect(preview.preview.presets?.[0]).toMatchObject({
      key: "dw-preset:dwp_migration_1",
      status: "new"
    });
    expect(preview.preview.bundles?.map((b) => b.id).sort()).toEqual([
      "conversation-history",
      "workspace-analysis-data"
    ]);

    // Apply via Core command handler
    const handler = withLocalBackupCommands(
      {
        userDataPath: dst.userDataPath,
        requireCatalogStore: async () => dst.catalog,
        longWorkspaceService: dst.long
      },
      async (cmd: CommandEnvelope): Promise<CommandResult> => ({
        status: "rejected",
        requestId: cmd.id,
        error: { code: "unhandled", message: "unhandled" }
      })
    );

    const applyCmd = createEnvelope(
      "localBackup.coreApplyImportAtPath",
      {
        archivePath,
        workspaceDirectory: dst.workspaceDir,
        selectedKeys: [
          "dw-preset:dwp_migration_1",
          "bundle:workspace-analysis-data",
          "bundle:conversation-history"
        ],
        conflictPolicy: "keep_both" as const,
        expectedLocalHashes: preview.localHashes
      },
      { id: "cmd_v2_apply", correlationId: "cmd_v2_apply" }
    );
    const result = await handler(applyCmd, () => undefined, {
      worker: "core",
      requestId: applyCmd.id,
      requestInternalCommand: async () => ({
        status: "rejected",
        requestId: "noop",
        error: { code: "noop", message: "noop" }
      })
    });
    expect(result.status).toBe("accepted");

    // Verify DW preset imported
    const dstPresets = await new DwPresetStore({
      directory: join(dst.workspaceDir, "presets")
    }).listFull();
    expect(dstPresets.map((p) => p.id)).toEqual(["dwp_migration_1"]);

    // Verify workspace analysis data imported
    const importedSource = JSON.parse(
      await readFile(
        join(dst.workspaceDir, "short-book-analysis-sources", "src_1.json"),
        "utf8"
      )
    ) as { title: string };
    expect(importedSource.title).toBe("短篇拆书样本");

    // Verify conversation history SQLite imported cleanly
    const dstDbPath = join(
      dst.userDataPath,
      "renderer-state",
      "conversations.sqlite"
    );
    expect(readSampleSqliteTitle(dstDbPath)).toBe("来自旧电脑的对话");
  });
});

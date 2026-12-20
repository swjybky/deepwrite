import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  DwPresetSchema,
  hashDwPreset,
  type DwPreset,
  type LocalBackupBundleId,
  type LocalBackupConflictPolicy,
  type LocalBackupInventoryBundleItem,
  type LocalBackupInventoryPresetItem,
  type LocalBackupManifestBundleItem,
  type LocalBackupManifestPresetItem,
  type LocalBackupManifestTeamItem,
  type LocalBackupManifestTeamState,
  type LocalBackupPreviewBundleItem,
  type LocalBackupPreviewPresetItem,
  type LocalBackupStagedUserDataInput
} from "@deepwrite/contracts";
import { isRecord, randomHex8, toJsonFileText } from "@deepwrite/shared";
import { isNodeError, sha256Hex } from "@deepwrite/shared/node";
import { DwPresetStore } from "../dw-preset/store";
import type { RendererStateStore } from "../renderer-state-store";
import { LocalBackupError } from "./errors";
import { computeProjectFilesHash } from "./inventory";
import {
  assertPathContained,
  caseFoldPathKey,
  ensureRealBackupDirectory,
  normalizeBackupArchivePath
} from "./paths";
import type { BackupArchiveWriteEntry } from "./zip-archive";

export const WORKSPACE_ANALYSIS_SUBDIRS = [
  "short-book-analysis-sources",
  "long-book-analysis-sources",
  "long-book-decomposition-jobs",
  "long-material-packs"
] as const;

const CONVERSATION_CHUNK_BYTES = 32 * 1024 * 1024;
const SKIP_AUX_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

export function presetBackupKey(id: string): string {
  return `dw-preset:${id}`;
}

export function bundleBackupKey(id: LocalBackupBundleId): string {
  return `bundle:${id}`;
}

export function isWorkspaceAnalysisSubdir(name: string): boolean {
  return (WORKSPACE_ANALYSIS_SUBDIRS as readonly string[]).includes(name);
}

function shouldSkipAuxEntry(name: string): boolean {
  if (SKIP_AUX_NAMES.has(name)) return true;
  if (name.startsWith(".deepwrite-") || name.startsWith(".deleted-")) {
    return true;
  }
  if (name.endsWith(".tmp") || name.endsWith(".part")) return true;
  return false;
}

async function walkRegularFiles(
  rootDir: string
): Promise<
  Array<{ relativePath: string; fullPath: string; sizeBytes: number }>
> {
  let rootReal: string;
  try {
    const info = await lstat(rootDir);
    if (info.isSymbolicLink() || !info.isDirectory()) return [];
    rootReal = await realpath(rootDir);
  } catch (error: unknown) {
    if (isNodeError(error, "ENOENT", "ENOTDIR")) return [];
    throw error;
  }

  const results: Array<{
    relativePath: string;
    fullPath: string;
    sizeBytes: number;
  }> = [];

  async function walk(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (shouldSkipAuxEntry(entry.name)) continue;
      const fullPath = join(current, entry.name);
      let info;
      try {
        info = await lstat(fullPath);
      } catch (error: unknown) {
        if (isNodeError(error, "ENOENT")) continue;
        throw error;
      }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      if (!info.isFile()) continue;
      const relativePath = relative(rootReal, fullPath)
        .split(sep)
        .join("/")
        .normalize("NFC");
      results.push({ relativePath, fullPath, sizeBytes: info.size });
    }
  }

  await walk(rootReal);
  results.sort((a, b) =>
    a.relativePath < b.relativePath
      ? -1
      : a.relativePath > b.relativePath
        ? 1
        : 0
  );
  return results;
}

async function fileSizeIfExists(path: string): Promise<number> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : 0;
  } catch (error: unknown) {
    if (isNodeError(error, "ENOENT")) return 0;
    throw error;
  }
}

export async function collectCoreExtensionInventory(options: {
  userDataPath: string;
  workspaceDirectory?: string;
}): Promise<{
  presets: LocalBackupInventoryPresetItem[];
  bundles: LocalBackupInventoryBundleItem[];
}> {
  const presets: LocalBackupInventoryPresetItem[] = [];
  const bundles: LocalBackupInventoryBundleItem[] = [];

  if (options.workspaceDirectory) {
    try {
      const store = new DwPresetStore({
        directory: join(options.workspaceDirectory, "presets")
      });
      const fullPresets = await store.listFull();
      for (const preset of fullPresets) {
        const bytes = Buffer.from(toJsonFileText(preset), "utf8");
        presets.push({
          key: presetBackupKey(preset.id),
          id: preset.id,
          title: preset.name,
          sizeBytes: bytes.byteLength
        });
      }
      presets.sort((a, b) => a.title.localeCompare(b.title));
    } catch {
      // Ignore unreadable presets directory during inventory scan.
    }

    let analysisBytes = 0;
    let analysisItemCount = 0;
    for (const sub of WORKSPACE_ANALYSIS_SUBDIRS) {
      const subDir = join(options.workspaceDirectory, sub);
      const files = await walkRegularFiles(subDir).catch(() => []);
      if (files.length > 0) {
        analysisBytes += files.reduce((sum, file) => sum + file.sizeBytes, 0);
        try {
          const topEntries = await readdir(subDir);
          analysisItemCount += topEntries.filter(
            (name) => !shouldSkipAuxEntry(name)
          ).length;
        } catch {
          analysisItemCount += files.length;
        }
      }
    }
    if (analysisBytes > 0) {
      bundles.push({
        key: bundleBackupKey("workspace-analysis-data"),
        id: "workspace-analysis-data",
        scope: "workspace",
        defaultSelected: false,
        available: true,
        sizeBytes: analysisBytes,
        itemCount: Math.max(1, analysisItemCount)
      });
    }
  }

  const dbPath = join(
    options.userDataPath,
    "renderer-state",
    "conversations.sqlite"
  );
  const dbSize =
    (await fileSizeIfExists(dbPath)) +
    (await fileSizeIfExists(`${dbPath}-wal`));
  if (dbSize > 0) {
    bundles.push({
      key: bundleBackupKey("conversation-history"),
      id: "conversation-history",
      scope: "user-data",
      defaultSelected: false,
      available: true,
      sizeBytes: dbSize,
      itemCount: 1,
      replacesLocal: true
    });
  }

  return { presets, bundles };
}

export async function prepareCoreExtensionExport(options: {
  userDataPath: string;
  workspaceDirectory?: string;
  selectedKeys: ReadonlySet<string>;
  stagedUserData?: LocalBackupStagedUserDataInput;
  rendererStateStore?: Pick<RendererStateStore, "exportBackupSnapshot">;
  signal?: AbortSignal;
}): Promise<{
  entries: BackupArchiveWriteEntry[];
  manifestPresets: LocalBackupManifestPresetItem[];
  manifestTeams: LocalBackupManifestTeamItem[];
  teamState?: LocalBackupManifestTeamState;
  manifestBundles: LocalBackupManifestBundleItem[];
  includesApiKeys: boolean;
  rawBytes: number;
  cleanup: () => Promise<void>;
}> {
  const entries: BackupArchiveWriteEntry[] = [];
  const manifestPresets: LocalBackupManifestPresetItem[] = [];
  const manifestTeams: LocalBackupManifestTeamItem[] = [];
  const manifestBundles: LocalBackupManifestBundleItem[] = [];
  let teamState: LocalBackupManifestTeamState | undefined;
  let includesApiKeys = false;
  let rawBytes = 0;
  const tempPathsToClean: string[] = [];

  const cleanup = async (): Promise<void> => {
    for (const path of tempPathsToClean) {
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  try {
    // 1. DW Presets from workspaceDirectory/presets
    const selectedPresetIds = new Set(
      [...options.selectedKeys]
        .filter((key) => key.startsWith("dw-preset:"))
        .map((key) => key.slice("dw-preset:".length))
    );
    if (selectedPresetIds.size > 0 && options.workspaceDirectory) {
      const store = new DwPresetStore({
        directory: join(options.workspaceDirectory, "presets")
      });
      const allPresets = await store.listFull();
      for (const preset of allPresets) {
        if (!selectedPresetIds.has(preset.id)) continue;
        if (options.signal?.aborted) {
          throw new LocalBackupError(
            "local_backup.canceled",
            "已取消导出备份包。"
          );
        }
        const bytes = Buffer.from(toJsonFileText(preset), "utf8");
        const sha256 = sha256Hex(bytes);
        rawBytes += bytes.byteLength;
        entries.push({
          archivePath: `presets/${preset.id}.json`,
          readBytes: async () => bytes,
          sha256
        });
        manifestPresets.push({
          id: preset.id,
          name: preset.name,
          sizeBytes: bytes.byteLength,
          hash: sha256
        });
      }
      manifestPresets.sort((a, b) => a.id.localeCompare(b.id));
    }

    // 2. Workspace analysis data (short/long book sources, decomposition jobs, material packs)
    if (
      options.selectedKeys.has(bundleBackupKey("workspace-analysis-data")) &&
      options.workspaceDirectory
    ) {
      const filesForHash: Array<{ relativePath: string; bytes: Buffer }> = [];
      let topItemCount = 0;
      for (const sub of WORKSPACE_ANALYSIS_SUBDIRS) {
        const subDir = join(options.workspaceDirectory, sub);
        const files = await walkRegularFiles(subDir).catch(() => []);
        if (files.length === 0) continue;
        try {
          const top = await readdir(subDir);
          topItemCount += top.filter(
            (name) => !shouldSkipAuxEntry(name)
          ).length;
        } catch {
          topItemCount += files.length;
        }
        for (const file of files) {
          if (options.signal?.aborted) {
            throw new LocalBackupError(
              "local_backup.canceled",
              "已取消导出备份包。"
            );
          }
          const bytes = await readFile(file.fullPath);
          const relInBundle = `${sub}/${file.relativePath}`;
          const sha256 = sha256Hex(bytes);
          rawBytes += bytes.byteLength;
          filesForHash.push({ relativePath: relInBundle, bytes });
          entries.push({
            archivePath: `bundles/workspace-analysis-data/${relInBundle}`,
            readBytes: async () => bytes,
            sha256
          });
        }
      }
      if (filesForHash.length > 0) {
        const computed = computeProjectFilesHash(filesForHash);
        manifestBundles.push({
          id: "workspace-analysis-data",
          scope: "workspace",
          sizeBytes: computed.sizeBytes,
          itemCount: Math.max(1, topItemCount),
          hash: computed.hash
        });
      }
    }

    // 3. Conversation history SQLite snapshot (chunked at 32 MiB to stay under per-entry limit)
    if (options.selectedKeys.has(bundleBackupKey("conversation-history"))) {
      const dbPath = join(
        options.userDataPath,
        "renderer-state",
        "conversations.sqlite"
      );
      const exists = (await fileSizeIfExists(dbPath)) > 0;
      if (exists) {
        const tmpSnapshotPath = join(
          options.userDataPath,
          `.local-backup-conv-snap-${randomHex8()}.sqlite`
        );
        tempPathsToClean.push(tmpSnapshotPath);
        let sessionCount = 0;
        let snapshotPath = tmpSnapshotPath;
        if (options.rendererStateStore) {
          const snap =
            await options.rendererStateStore.exportBackupSnapshot(
              tmpSnapshotPath
            );
          sessionCount = snap.sessionCount;
        } else {
          snapshotPath = dbPath;
        }

        const sqliteBytes = await readFile(snapshotPath);
        const totalSha256 = sha256Hex(sqliteBytes);
        const partNames: string[] = [];
        const filesForHash: Array<{ relativePath: string; bytes: Buffer }> = [];
        const totalChunks = Math.max(
          1,
          Math.ceil(sqliteBytes.byteLength / CONVERSATION_CHUNK_BYTES)
        );
        for (let idx = 0; idx < totalChunks; idx += 1) {
          if (options.signal?.aborted) {
            throw new LocalBackupError(
              "local_backup.canceled",
              "已取消导出备份包。"
            );
          }
          const start = idx * CONVERSATION_CHUNK_BYTES;
          const end = Math.min(
            sqliteBytes.byteLength,
            start + CONVERSATION_CHUNK_BYTES
          );
          const chunk = Buffer.from(sqliteBytes.subarray(start, end));
          const partName = `part-${String(idx).padStart(4, "0")}.bin`;
          partNames.push(partName);
          const sha256 = sha256Hex(chunk);
          rawBytes += chunk.byteLength;
          filesForHash.push({ relativePath: partName, bytes: chunk });
          entries.push({
            archivePath: `bundles/conversation-history/${partName}`,
            readBytes: async () => chunk,
            sha256
          });
        }
        const metaBytes = Buffer.from(
          toJsonFileText({
            version: 1,
            totalBytes: sqliteBytes.byteLength,
            totalSha256,
            sessionCount,
            parts: partNames
          }),
          "utf8"
        );
        const metaSha = sha256Hex(metaBytes);
        rawBytes += metaBytes.byteLength;
        filesForHash.push({ relativePath: "meta.json", bytes: metaBytes });
        entries.push({
          archivePath: "bundles/conversation-history/meta.json",
          readBytes: async () => metaBytes,
          sha256: metaSha
        });
        const computed = computeProjectFilesHash(filesForHash);
        manifestBundles.push({
          id: "conversation-history",
          scope: "user-data",
          sizeBytes: computed.sizeBytes,
          itemCount: Math.max(1, sessionCount),
          hash: computed.hash,
          replacesLocal: true
        });
      }
    }

    // 4. Main-staged user-data teams & bundles
    if (options.stagedUserData) {
      const staged = options.stagedUserData;
      const stageRoot = resolve(staged.stagingDir);
      for (const teamMeta of staged.agentTeams) {
        const teamFilePath = join(stageRoot, "teams", `${teamMeta.id}.json`);
        const bytes = await readFile(teamFilePath);
        const sha256 = sha256Hex(bytes);
        if (sha256 !== teamMeta.hash) {
          throw new LocalBackupError(
            "local_backup.target_changed",
            `智能体团队「${teamMeta.name}」暂存校验失败，请重试导出。`
          );
        }
        rawBytes += bytes.byteLength;
        entries.push({
          archivePath: `teams/${teamMeta.id}.json`,
          readBytes: async () => bytes,
          sha256
        });
        manifestTeams.push(teamMeta);
      }
      if (staged.teamState) {
        teamState = staged.teamState;
      }
      if (staged.includesApiKeys) {
        includesApiKeys = true;
      }
      for (const bundleMeta of staged.bundles) {
        const bundleDir = join(stageRoot, "bundles", bundleMeta.id);
        const files = await walkRegularFiles(bundleDir);
        const filesForHash: Array<{ relativePath: string; bytes: Buffer }> = [];
        for (const file of files) {
          const bytes = await readFile(file.fullPath);
          const sha256 = sha256Hex(bytes);
          rawBytes += bytes.byteLength;
          filesForHash.push({ relativePath: file.relativePath, bytes });
          entries.push({
            archivePath: `bundles/${bundleMeta.id}/${file.relativePath}`,
            readBytes: async () => bytes,
            sha256
          });
        }
        const computed = computeProjectFilesHash(filesForHash);
        if (computed.hash !== bundleMeta.hash) {
          throw new LocalBackupError(
            "local_backup.target_changed",
            `配置数据包「${bundleMeta.id}」暂存校验失败，请重试导出。`
          );
        }
        manifestBundles.push(bundleMeta);
      }
    }

    return {
      entries,
      manifestPresets,
      manifestTeams,
      ...(teamState ? { teamState } : {}),
      manifestBundles,
      includesApiKeys,
      rawBytes,
      cleanup
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export async function previewCoreExtensionArchive(options: {
  userDataPath: string;
  workspaceDirectory: string;
  archivePresets: ReadonlyArray<{
    meta: LocalBackupManifestPresetItem;
    preset: DwPreset;
  }>;
  archiveBundles: ReadonlyMap<
    LocalBackupBundleId,
    { meta: LocalBackupManifestBundleItem; files: ReadonlyMap<string, Buffer> }
  >;
}): Promise<{
  presets: LocalBackupPreviewPresetItem[];
  coreBundles: LocalBackupPreviewBundleItem[];
  candidateBytes: number;
}> {
  const presets: LocalBackupPreviewPresetItem[] = [];
  const coreBundles: LocalBackupPreviewBundleItem[] = [];
  let candidateBytes = 0;

  if (options.archivePresets.length > 0) {
    const store = new DwPresetStore({
      directory: join(options.workspaceDirectory, "presets")
    });
    const localPresets = await store.listFull().catch(() => [] as DwPreset[]);
    const localById = new Map(
      localPresets.map((preset) => [preset.id.toLowerCase(), preset])
    );
    const localNameSet = new Set(
      localPresets.map((preset) => caseFoldPathKey(preset.name))
    );

    for (const { meta, preset } of options.archivePresets) {
      const existing = localById.get(meta.id.toLowerCase());
      const incomingHash = hashDwPreset(preset);
      let status: LocalBackupPreviewPresetItem["status"];
      if (!existing) {
        status = "new";
      } else if (hashDwPreset(existing) === incomingHash) {
        status = "identical";
      } else {
        status = "conflict_same_id";
      }
      if (status === "new" || status === "conflict_same_id") {
        candidateBytes += meta.sizeBytes;
      }
      presets.push({
        key: presetBackupKey(meta.id),
        id: meta.id,
        title: meta.name,
        sizeBytes: meta.sizeBytes,
        status,
        ...(!existing && localNameSet.has(caseFoldPathKey(meta.name))
          ? { hasTitleCollision: true }
          : {})
      });
    }
  }

  const analysisBundle = options.archiveBundles.get("workspace-analysis-data");
  if (analysisBundle) {
    let localHasAny = false;
    for (const sub of WORKSPACE_ANALYSIS_SUBDIRS) {
      const files = await walkRegularFiles(
        join(options.workspaceDirectory, sub)
      ).catch(() => []);
      if (files.length > 0) {
        localHasAny = true;
        break;
      }
    }
    candidateBytes += analysisBundle.meta.sizeBytes;
    coreBundles.push({
      key: bundleBackupKey("workspace-analysis-data"),
      id: "workspace-analysis-data",
      scope: "workspace",
      sizeBytes: analysisBundle.meta.sizeBytes,
      itemCount: analysisBundle.meta.itemCount,
      status: localHasAny ? "conflict_same_id" : "new",
      defaultSelected: false
    });
  }

  const convBundle = options.archiveBundles.get("conversation-history");
  if (convBundle) {
    const dbPath = join(
      options.userDataPath,
      "renderer-state",
      "conversations.sqlite"
    );
    const localHasDb = (await fileSizeIfExists(dbPath)) > 0;
    candidateBytes += convBundle.meta.sizeBytes;
    coreBundles.push({
      key: bundleBackupKey("conversation-history"),
      id: "conversation-history",
      scope: "user-data",
      sizeBytes: convBundle.meta.sizeBytes,
      itemCount: convBundle.meta.itemCount,
      status: localHasDb ? "conflict_same_id" : "new",
      replacesLocal: true,
      defaultSelected: false
    });
  }

  return { presets, coreBundles, candidateBytes };
}

export async function applyCoreExtensionImports(options: {
  userDataPath: string;
  workspaceDirectory: string;
  selectedKeys: ReadonlySet<string>;
  conflictPolicy: LocalBackupConflictPolicy;
  archivePresets: ReadonlyArray<{
    meta: LocalBackupManifestPresetItem;
    preset: DwPreset;
  }>;
  archiveTeams: ReadonlyMap<
    string,
    { meta: LocalBackupManifestTeamItem; bytes: Buffer }
  >;
  archiveBundles: ReadonlyMap<
    LocalBackupBundleId,
    { meta: LocalBackupManifestBundleItem; files: ReadonlyMap<string, Buffer> }
  >;
  extractUserDataToDir?: string;
  rendererStateStore?: Pick<RendererStateStore, "replaceFromBackup">;
}): Promise<{
  added: number;
  duplicated: number;
  replaced: number;
  skipped: number;
  warnings: string[];
  presetIdMap: Record<string, string>;
  importedCoreBundles: LocalBackupBundleId[];
  extractedTeams: LocalBackupManifestTeamItem[];
  extractedUserBundles: LocalBackupManifestBundleItem[];
}> {
  let added = 0;
  let duplicated = 0;
  let replaced = 0;
  let skipped = 0;
  const warnings: string[] = [];
  const presetIdMap: Record<string, string> = {};
  const importedCoreBundles: LocalBackupBundleId[] = [];
  const extractedTeams: LocalBackupManifestTeamItem[] = [];
  const extractedUserBundles: LocalBackupManifestBundleItem[] = [];

  // 1. Import selected DW Presets
  const selectedPresets = options.archivePresets.filter(({ meta }) =>
    options.selectedKeys.has(presetBackupKey(meta.id))
  );
  if (selectedPresets.length > 0) {
    const store = new DwPresetStore({
      directory: join(options.workspaceDirectory, "presets")
    });
    for (const { meta, preset } of selectedPresets) {
      const parsed = DwPresetSchema.parse(preset);
      const res = await store.importSharePreset(parsed, options.conflictPolicy);
      presetIdMap[meta.id] = res.preset.id;
      if (res.outcome === "added") added += 1;
      else if (res.outcome === "duplicated") duplicated += 1;
      else if (res.outcome === "replaced") replaced += 1;
      else skipped += 1;
    }
  }

  // 2. Import workspace analysis auxiliary data
  if (options.selectedKeys.has(bundleBackupKey("workspace-analysis-data"))) {
    const bundle = options.archiveBundles.get("workspace-analysis-data");
    if (bundle) {
      const realWorkspace = await ensureRealBackupDirectory(
        options.workspaceDirectory
      );
      let writtenCount = 0;
      for (const [relativePath, bytes] of bundle.files) {
        const cleanRel = normalizeBackupArchivePath(relativePath);
        const firstSegment = cleanRel.split("/")[0] ?? "";
        if (!isWorkspaceAnalysisSubdir(firstSegment)) continue;
        const destination = resolve(realWorkspace, cleanRel);
        assertPathContained(realWorkspace, destination);
        const exists = (await fileSizeIfExists(destination)) > 0;
        if (exists && options.conflictPolicy !== "replace") {
          continue;
        }
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        await writeFile(destination, bytes, { mode: 0o600 });
        writtenCount += 1;
      }
      if (writtenCount > 0) {
        importedCoreBundles.push("workspace-analysis-data");
        if (options.conflictPolicy === "replace") replaced += 1;
        else added += 1;
      } else {
        skipped += 1;
      }
    }
  }

  // 3. Import conversation history SQLite database
  if (options.selectedKeys.has(bundleBackupKey("conversation-history"))) {
    const bundle = options.archiveBundles.get("conversation-history");
    if (bundle) {
      const metaRaw = bundle.files.get("meta.json");
      if (!metaRaw) {
        throw new LocalBackupError(
          "local_backup.invalid_archive",
          "对话历史备份缺少 meta.json 清单。"
        );
      }
      const meta = JSON.parse(metaRaw.toString("utf8")) as unknown;
      if (
        !isRecord(meta) ||
        meta.version !== 1 ||
        typeof meta.totalSha256 !== "string" ||
        !Array.isArray(meta.parts) ||
        meta.parts.length === 0
      ) {
        throw new LocalBackupError(
          "local_backup.invalid_archive",
          "对话历史备份元数据格式无效。"
        );
      }
      const chunks: Buffer[] = [];
      const digest = createHash("sha256");
      for (const partName of meta.parts) {
        if (typeof partName !== "string") {
          throw new LocalBackupError(
            "local_backup.invalid_archive",
            "对话历史备份分片声明无效。"
          );
        }
        const partBytes = bundle.files.get(partName);
        if (!partBytes) {
          throw new LocalBackupError(
            "local_backup.invalid_archive",
            `对话历史备份缺少分片：${partName}`
          );
        }
        chunks.push(partBytes);
        digest.update(partBytes);
      }
      if (digest.digest("hex") !== meta.totalSha256) {
        throw new LocalBackupError(
          "local_backup.checksum_mismatch",
          "对话历史备份校验和不匹配。"
        );
      }
      const combined = Buffer.concat(chunks);
      const sqliteHeader = combined.subarray(0, 16).toString("utf8");
      if (sqliteHeader !== "SQLite format 3\0") {
        throw new LocalBackupError(
          "local_backup.invalid_archive",
          "对话历史备份不是有效的 SQLite 数据库文件。"
        );
      }

      const tmpImportPath = join(
        options.userDataPath,
        `.local-backup-conv-import-${randomHex8()}.sqlite`
      );
      try {
        await writeFile(tmpImportPath, combined, { mode: 0o600 });
        if (options.rendererStateStore) {
          const res =
            await options.rendererStateStore.replaceFromBackup(tmpImportPath);
          if (res.previousBackupPath) {
            warnings.push("已导入对话历史并自动保留原对话库备份文件。");
          }
        } else {
          const targetDb = join(
            options.userDataPath,
            "renderer-state",
            "conversations.sqlite"
          );
          await mkdir(dirname(targetDb), { recursive: true, mode: 0o700 });
          await writeFile(targetDb, combined, { mode: 0o600 });
        }
        importedCoreBundles.push("conversation-history");
        replaced += 1;
      } finally {
        await rm(tmpImportPath, { force: true }).catch(() => undefined);
      }
    }
  }

  // 4. Extract Main-owned user-data teams & bundles for Main process to apply
  if (options.extractUserDataToDir) {
    const extractRoot = await ensureRealBackupDirectory(
      options.extractUserDataToDir
    );
    for (const [id, entry] of options.archiveTeams) {
      if (!options.selectedKeys.has(`agent-team:${id}`)) continue;
      const dest = resolve(extractRoot, "teams", `${id}.json`);
      assertPathContained(extractRoot, dest);
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
      await writeFile(dest, entry.bytes, { mode: 0o600 });
      extractedTeams.push(entry.meta);
    }
    for (const [bundleId, entry] of options.archiveBundles) {
      if (
        bundleId === "workspace-analysis-data" ||
        bundleId === "conversation-history"
      ) {
        continue;
      }
      if (!options.selectedKeys.has(bundleBackupKey(bundleId))) continue;
      for (const [relPath, bytes] of entry.files) {
        const cleanRel = normalizeBackupArchivePath(relPath);
        const dest = resolve(extractRoot, "bundles", bundleId, cleanRel);
        assertPathContained(extractRoot, dest);
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        await writeFile(dest, bytes, { mode: 0o600 });
      }
      extractedUserBundles.push(entry.meta);
    }
  }

  return {
    added,
    duplicated,
    replaced,
    skipped,
    warnings,
    presetIdMap,
    importedCoreBundles,
    extractedTeams,
    extractedUserBundles
  };
}

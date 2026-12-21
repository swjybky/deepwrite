import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  AgentTeamProfileSchema,
  BOOK_SHARE_FORMAT,
  BOOK_SHARE_FORMAT_VERSION,
  BOOK_SHARE_MIN_APP_VERSION,
  BookProjectManifestSchema,
  BookShareCoreApplyResultSchema,
  BookShareCoreInspectResultSchema,
  BookShareCorePreviewResultSchema,
  BookShareExportResultSchema,
  BookShareManifestSchema,
  DwPresetSchema,
  LOCAL_BACKUP_FORMAT_VERSION,
  LOCAL_BACKUP_MAX_ARCHIVE_BYTES,
  LOCAL_BACKUP_MAX_ENTRIES,
  LOCAL_BACKUP_MAX_ENTRY_BYTES,
  LibraryOrganizationSchema,
  LongProjectManifestSchema,
  MysteryBookManifestSchema,
  createDefaultCreativePlotStages,
  hashDwPreset,
  isBuiltinCreativePlotStageId,
  toCreativePlotStage,
  type AgentTeamProfile,
  type BookShareAuxiliaryStatus,
  type BookShareCategoryCounts,
  type BookShareCoreApplyResult,
  type BookShareCoreInspectResult,
  type BookShareCorePreviewResult,
  type BookShareExportPresetSummary,
  type BookShareExportResult,
  type BookShareManifest,
  type BookShareManifestPresetEntry,
  type BookShareManifestTeamEntry,
  type BookSharePackageType,
  type BookSharePreviewPresetItem,
  type BookShareScope,
  type BookShareWorkKind,
  type CreativePlotStage,
  type DwPreset,
  type LibraryOrganization,
  type LocalBackupConflictPolicy,
  type LocalBackupManifest,
  type LocalBackupManifestItem,
  type LocalBackupPlatform,
  type LocalBackupWorkSubtype
} from "@deepwrite/contracts";
import { isRecord, nowIso, toJsonFileText } from "@deepwrite/shared";
import {
  isNodeError,
  sha256Hex,
  writeZipFile,
  type ZipErrorKind,
  type ZipFileWriteEntry
} from "@deepwrite/shared/node";
import { DwPresetStore } from "../dw-preset/store";
import { stripLegacyLongVersionMetadata } from "../long-version-metadata";
import {
  assertSufficientDiskSpace,
  requiredExportDiskBytes,
  type StatFsFn
} from "../local-backup/disk-space";
import { LocalBackupError } from "../local-backup/errors";
import {
  commitStagedBackupImport,
  type ImportCommitHooks
} from "../local-backup/import-transaction";
import {
  backupItemKey,
  collectRegisteredRealRoots,
  computeProjectFilesHash,
  computeProjectHashFromDigests,
  discoverExportableProjects,
  verifyProjectDirectoryMatchesCapture,
  type DiscoveredBackupProject
} from "../local-backup/inventory";
import {
  normalizeBackupArchivePath,
  sanitizeBackupFolderName
} from "../local-backup/paths";
import {
  BACKUP_MANIFEST_FILENAME,
  backupItemArchivePrefix,
  computeRegistryFingerprints,
  previewValidatedBackupBundle,
  stageValidatedBackupImport,
  validateItemPayload,
  type ValidatedArchiveBundle,
  type ValidatedArchiveItem
} from "../local-backup/remap-and-validate";
import {
  openVerifiedBackupZipArchive,
  writeBackupZipArchive
} from "../local-backup/zip-archive";

const PREFER_STORE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".gz",
  ".zip"
]);

const IGNORED_RAW_ARCHIVE_BASENAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  ".draft-recovery.json"
]);

function createBookShareZipError(
  kind: ZipErrorKind,
  message: string
): LocalBackupError {
  return new LocalBackupError(`local_backup.${kind}`, message);
}

function emptyCounts(): BookShareCategoryCounts {
  return { added: 0, duplicated: 0, replaced: 0, skipped: 0 };
}

function incrementCount(
  counts: BookShareCategoryCounts,
  outcome: "added" | "duplicated" | "replaced" | "skipped"
): void {
  counts[outcome] += 1;
}

function sliceLibraryOrganization(
  source: LibraryOrganization | undefined,
  selectedKeys: ReadonlySet<string>,
  unboundIds: ReadonlySet<string>
): LibraryOrganization | undefined {
  if (!source) return undefined;
  const isMatIncluded = (id: string) =>
    selectedKeys.has(`material-library:${id}`);
  const isSkillIncluded = (id: string) =>
    selectedKeys.has(`skill-library:${id}`);
  return LibraryOrganizationSchema.parse({
    revision: source.revision,
    material: source.material.filter(isMatIncluded),
    skill: source.skill.filter(isSkillIncluded),
    groups: {},
    unboundLibraryIds: [...unboundIds].filter(
      (id) =>
        selectedKeys.has(`material-library:${id}`) ||
        selectedKeys.has(`skill-library:${id}`)
    )
  });
}

function workspacePresetsDir(workspaceDirectory: string): string {
  return join(workspaceDirectory, "presets");
}

async function resolvePresetsForExport(
  workspaceDirectory: string | null | undefined,
  embeddedPresets: readonly DwPreset[]
): Promise<DwPreset[]> {
  if (embeddedPresets.length === 0) return [];
  const byId = new Map<string, DwPreset>();
  for (const preset of embeddedPresets) {
    if (!byId.has(preset.id)) {
      byId.set(preset.id, preset);
    }
  }
  if (workspaceDirectory) {
    try {
      const store = new DwPresetStore({
        directory: workspacePresetsDir(workspaceDirectory)
      });
      const localPresets = await store.listFull();
      for (const local of localPresets) {
        if (byId.has(local.id)) {
          byId.set(local.id, local);
        }
      }
    } catch {
      // Fall back to embedded preset snapshots when workspace presets cannot be read.
    }
  }
  return [...byId.values()];
}

function classifySharePreset(
  incoming: DwPreset,
  existingPresets: readonly DwPreset[]
): {
  status: BookShareAuxiliaryStatus;
  existingPresetId?: string;
  existingPresetName?: string;
} {
  const incomingHash = hashDwPreset(incoming);
  const byId = existingPresets.find(
    (candidate) => candidate.id.toLowerCase() === incoming.id.toLowerCase()
  );
  const byName = existingPresets.find(
    (candidate) => candidate.name === incoming.name
  );
  const sameContent = (candidate: DwPreset | undefined) => {
    if (!candidate) return false;
    const normalized =
      candidate.id === incoming.id
        ? incoming
        : { ...incoming, id: candidate.id };
    return (
      hashDwPreset(candidate) === incomingHash ||
      hashDwPreset(candidate) === hashDwPreset(normalized)
    );
  };
  if (byId) {
    if (sameContent(byId)) {
      return {
        status: "identical",
        existingPresetId: byId.id,
        existingPresetName: byId.name
      };
    }
    return {
      status: "conflict_same_id",
      existingPresetId: byId.id,
      existingPresetName: byId.name
    };
  }
  if (byName) {
    if (sameContent(byName)) {
      return {
        status: "identical",
        existingPresetId: byName.id,
        existingPresetName: byName.name
      };
    }
    return {
      status: "conflict_same_name",
      existingPresetId: byName.id,
      existingPresetName: byName.name
    };
  }
  return { status: "new" };
}

function findLinkedProjects(
  book: DiscoveredBackupProject,
  allProjects: readonly DiscoveredBackupProject[]
): {
  materials: DiscoveredBackupProject[];
  skills: DiscoveredBackupProject[];
} {
  const byKey = new Map(allProjects.map((project) => [project.key, project]));
  const materials: DiscoveredBackupProject[] = [];
  const seenMat = new Set<string>();
  for (const id of book.linkedMaterialIds) {
    const key = backupItemKey("material-library", id);
    if (seenMat.has(key)) continue;
    const found = byKey.get(key);
    if (found && !found.isBuiltin) {
      seenMat.add(key);
      materials.push(found);
    }
  }
  const skills: DiscoveredBackupProject[] = [];
  const seenSkill = new Set<string>();
  for (const id of book.linkedSkillIds) {
    const key = backupItemKey("skill-library", id);
    if (seenSkill.has(key)) continue;
    const found = byKey.get(key);
    if (found && !found.isBuiltin) {
      seenSkill.add(key);
      skills.push(found);
    }
  }
  return { materials, skills };
}

export async function inspectBookShareExportCore(options: {
  userDataPath: string;
  kind: BookShareWorkKind;
  bookId: string;
  workspaceDirectory?: string | null;
  embeddedPresets?: readonly DwPreset[];
}): Promise<BookShareCoreInspectResult> {
  const { projects, unavailable } = await discoverExportableProjects(
    options.userDataPath,
    { strict: false }
  );
  const bookKey = backupItemKey(options.kind, options.bookId);
  const unavailableBook = unavailable.find((item) => item.key === bookKey);
  if (unavailableBook) throw unavailableBook.error;
  const book = projects.find((project) => project.key === bookKey);
  if (!book || !book.workSubtype) {
    throw new LocalBackupError(
      "local_backup.inconsistent_project",
      "未找到要导出的作品，请刷新工作区后重试。"
    );
  }
  const { materials, skills } = findLinkedProjects(book, projects);
  const resolvedPresets = await resolvePresetsForExport(
    options.workspaceDirectory,
    options.embeddedPresets ?? []
  );
  const presets: BookShareExportPresetSummary[] = resolvedPresets.map(
    (preset) => ({
      id: preset.id,
      name: preset.name,
      version: preset.version
    })
  );
  return BookShareCoreInspectResultSchema.parse({
    book: {
      key: book.key,
      kind: options.kind,
      id: book.id,
      title: book.title,
      workSubtype: book.workSubtype,
      sizeBytes: book.rawBytes
    },
    materials: materials.map((item) => ({
      key: item.key,
      id: item.id,
      title: item.title,
      sizeBytes: item.rawBytes
    })),
    skills: skills.map((item) => ({
      key: item.key,
      id: item.id,
      title: item.title,
      sizeBytes: item.rawBytes
    })),
    presets
  });
}

async function captureAndVerifyProjects(options: {
  userDataPath: string;
  onlyKeys: ReadonlySet<string>;
  targetPath: string;
  statfsImpl?: StatFsFn;
}) {
  const preRegHashes = await computeRegistryFingerprints(options.userDataPath);
  const { registries, projects } = await discoverExportableProjects(
    options.userDataPath,
    { strict: true, onlyKeys: options.onlyKeys }
  );
  if (projects.length === 0) {
    throw new LocalBackupError(
      "local_backup.inconsistent_project",
      "未找到可导出的有效作品，请刷新后重试。"
    );
  }
  const missingKey = [...options.onlyKeys].find(
    (key) => !projects.some((project) => project.key === key)
  );
  if (missingKey) {
    throw new LocalBackupError(
      "local_backup.inconsistent_project",
      `选中的项目「${missingKey}」不存在或不可导出。`
    );
  }
  const totalRawBytes = projects.reduce((sum, item) => sum + item.rawBytes, 0);
  await assertSufficientDiskSpace({
    targetPath: options.targetPath,
    requiredBytes: requiredExportDiskBytes(totalRawBytes),
    purpose: "export",
    ...(options.statfsImpl ? { statfsImpl: options.statfsImpl } : {})
  });

  const captured: Array<
    ValidatedArchiveItem & { project: DiscoveredBackupProject }
  > = [];

  for (const project of projects) {
    const digests: Array<{
      relativePath: string;
      sizeBytes: number;
      sha256: string;
    }> = [];
    const filesMap = new Map<string, Buffer>();
    for (const entry of project.files) {
      let bytes: Buffer;
      try {
        bytes = await readFile(entry.fullPath);
      } catch (error: unknown) {
        if (isNodeError(error, "ENOENT")) {
          throw new LocalBackupError(
            "local_backup.target_changed",
            `导出过程中项目「${project.title}」文件发生变化，已中止导出，请重试。`
          );
        }
        throw error;
      }
      const sha256 = sha256Hex(bytes);
      digests.push({
        relativePath: entry.relativePath,
        sizeBytes: bytes.byteLength,
        sha256
      });
      filesMap.set(entry.relativePath, bytes);
    }
    const computed = computeProjectHashFromDigests(digests);
    const meta: LocalBackupManifestItem = {
      kind: project.kind,
      id: project.id,
      title: project.title,
      ...(project.workSubtype ? { workSubtype: project.workSubtype } : {}),
      ...(project.isUnbound ? { isUnbound: true } : {}),
      sizeBytes: computed.sizeBytes,
      hash: computed.hash
    };
    captured.push({
      project,
      key: project.key,
      files: filesMap,
      meta,
      payload: validateItemPayload(meta, filesMap)
    });
  }

  const postRegHashes = await computeRegistryFingerprints(options.userDataPath);
  for (const [key, value] of Object.entries(preRegHashes)) {
    if (postRegHashes[key] !== value) {
      throw new LocalBackupError(
        "local_backup.target_changed",
        "导出过程中注册表发生变化，已中止导出以保证快照一致，请重试。"
      );
    }
  }
  const realRoots = await collectRegisteredRealRoots(registries);
  for (const entry of captured) {
    const unchanged = await verifyProjectDirectoryMatchesCapture(
      entry.project.projectDirectory,
      entry.project.files,
      entry.meta.hash,
      realRoots
    );
    if (!unchanged) {
      throw new LocalBackupError(
        "local_backup.target_changed",
        `导出过程中项目「${entry.project.title}」内容发生变化，已中止导出，请重试。`
      );
    }
  }
  return { registries, captured };
}

// Short stories and scripts inherit empty, disabled documents for every other
// book's stages. Scope only the verified in-memory copy, including older bundles.
function scopeSharedPlotStages(
  book: ValidatedArchiveItem,
  sha256ByPath?: Record<string, string>
): CreativePlotStage[] {
  const { payload, files, meta } = book;
  if (payload.kind !== "book" || !("plotStages" in payload.manifest)) {
    return createDefaultCreativePlotStages();
  }
  const manifest = payload.manifest;
  const paths = new Map(manifest.documents.map(({ id, path }) => [id, path]));
  const unused = new Set<string>();
  for (const stage of manifest.plotStages) {
    if (stage.enabled || isBuiltinCreativePlotStageId(stage.id)) continue;
    const path = paths.get(stage.id);
    if (path && files.get(path)?.toString("utf8").trim() === "") {
      unused.add(stage.id);
    }
  }
  const plotStages = manifest.plotStages.filter(({ id }) => !unused.has(id));
  if (unused.size > 0) {
    const prefix = backupItemArchivePrefix(meta.kind, meta.id);
    for (const id of unused) {
      const path = paths.get(id)!;
      files.delete(path);
      if (sha256ByPath) delete sha256ByPath[prefix + path];
    }
    const bytes = Buffer.from(
      toJsonFileText({
        ...manifest,
        plotStages,
        documents: manifest.documents.filter(({ id }) => !unused.has(id))
      }),
      "utf8"
    );
    files.set("deepwrite.json", bytes);
    if (sha256ByPath)
      sha256ByPath[prefix + "deepwrite.json"] = sha256Hex(bytes);
    book.payload = validateItemPayload(meta, files);
    Object.assign(
      meta,
      computeProjectFilesHash(
        [...files].map(([relativePath, bytes]) => ({ relativePath, bytes }))
      )
    );
  }
  return plotStages.map(toCreativePlotStage);
}

export async function exportBookShareAtPath(options: {
  userDataPath: string;
  targetPath: string;
  kind: BookShareWorkKind;
  bookId: string;
  scope: BookShareScope;
  appVersion: string;
  platform: LocalBackupPlatform;
  workspaceDirectory?: string | null;
  boundTeamIds?: readonly string[];
  teams?: readonly AgentTeamProfile[];
  embeddedPresets?: readonly DwPreset[];
  statfsImpl?: StatFsFn;
}): Promise<BookShareExportResult> {
  const bookKey = backupItemKey(options.kind, options.bookId);

  if (options.scope === "book") {
    const { captured } = await captureAndVerifyProjects({
      userDataPath: options.userDataPath,
      onlyKeys: new Set([bookKey]),
      targetPath: options.targetPath,
      ...(options.statfsImpl ? { statfsImpl: options.statfsImpl } : {})
    });
    const bookCaptured = captured[0]!;
    const rootFolder = sanitizeBackupFolderName(
      bookCaptured.project.title,
      "book"
    );
    const entries: ZipFileWriteEntry[] = [...bookCaptured.files.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([relativePath, bytes]) => ({
        archivePath: `${rootFolder}/${relativePath}`,
        readBytes: async () => bytes,
        sha256: sha256Hex(bytes)
      }));
    const { archiveBytes } = await writeZipFile({
      targetPath: options.targetPath,
      entries,
      maxEntries: LOCAL_BACKUP_MAX_ENTRIES,
      maxEntryBytes: LOCAL_BACKUP_MAX_ENTRY_BYTES,
      maxArchiveBytes: LOCAL_BACKUP_MAX_ARCHIVE_BYTES,
      preferStoreExtensions: PREFER_STORE_EXTENSIONS,
      normalizePath: normalizeBackupArchivePath,
      createError: createBookShareZipError
    });
    return BookShareExportResultSchema.parse({
      filePath: options.targetPath,
      scope: "book",
      bookTitle: bookCaptured.project.title,
      archiveBytes,
      materialCount: 0,
      skillCount: 0,
      teamCount: 0,
      presetCount: 0
    });
  }

  // Scope === "all": gather book + linked non-builtin material & skill libraries + teams + presets
  const initialDiscovery = await discoverExportableProjects(
    options.userDataPath,
    { strict: false }
  );
  const unavailableBook = initialDiscovery.unavailable.find(
    (item) => item.key === bookKey
  );
  if (unavailableBook) throw unavailableBook.error;
  const targetBook = initialDiscovery.projects.find(
    (project) => project.key === bookKey
  );
  if (!targetBook) {
    throw new LocalBackupError(
      "local_backup.inconsistent_project",
      "未找到要导出的作品，请刷新后重试。"
    );
  }
  const linked = findLinkedProjects(targetBook, initialDiscovery.projects);
  const selectedKeys = new Set<string>([
    bookKey,
    ...linked.materials.map((item) => item.key),
    ...linked.skills.map((item) => item.key)
  ]);

  const { registries, captured } = await captureAndVerifyProjects({
    userDataPath: options.userDataPath,
    onlyKeys: selectedKeys,
    targetPath: options.targetPath,
    ...(options.statfsImpl ? { statfsImpl: options.statfsImpl } : {})
  });
  const bookCaptured = captured.find((item) => item.project.key === bookKey)!;
  const creativePlotStages = scopeSharedPlotStages(bookCaptured);

  const resolvedPresets = await resolvePresetsForExport(
    options.workspaceDirectory,
    options.embeddedPresets ?? []
  );

  const archiveEntries: ZipFileWriteEntry[] = [];
  const manifestItems: LocalBackupManifestItem[] = [];
  for (const item of captured) {
    manifestItems.push(item.meta);
    const prefix = backupItemArchivePrefix(item.project.kind, item.project.id);
    for (const [relativePath, bytes] of item.files.entries()) {
      archiveEntries.push({
        archivePath: `${prefix}${relativePath}`,
        readBytes: async () => bytes,
        sha256: sha256Hex(bytes)
      });
    }
  }

  const teamEntries: BookShareManifestTeamEntry[] = [];
  for (const rawTeam of options.teams ?? []) {
    const team = AgentTeamProfileSchema.parse(rawTeam);
    const jsonBytes = Buffer.from(toJsonFileText(team), "utf8");
    const archivePath = `teams/${team.id}.json`;
    const hash = sha256Hex(jsonBytes);
    teamEntries.push({
      id: team.id,
      name: team.name,
      workspaceType: team.workspaceType,
      archivePath,
      hash
    });
    archiveEntries.push({
      archivePath,
      readBytes: async () => jsonBytes,
      sha256: hash
    });
  }

  const presetEntries: BookShareManifestPresetEntry[] = [];
  for (const rawPreset of resolvedPresets) {
    const preset = DwPresetSchema.parse(rawPreset);
    const jsonBytes = Buffer.from(toJsonFileText(preset), "utf8");
    const archivePath = `presets/${preset.id}.json`;
    const hash = hashDwPreset(preset);
    presetEntries.push({
      id: preset.id,
      name: preset.name,
      version: preset.version,
      archivePath,
      hash
    });
    archiveEntries.push({
      archivePath,
      readBytes: async () => jsonBytes,
      sha256: sha256Hex(jsonBytes)
    });
  }

  const selectedUnboundIds = new Set(
    captured
      .filter((entry) => entry.project.isUnbound)
      .map((entry) => entry.project.id)
  );
  const slicedOrg = sliceLibraryOrganization(
    registries.catalog.libraryOrganization,
    selectedKeys,
    selectedUnboundIds
  );

  const { archiveBytes } = await writeBackupZipArchive({
    targetPath: options.targetPath,
    entries: archiveEntries,
    manifestEntryName: BACKUP_MANIFEST_FILENAME,
    buildManifest: (sha256ByPath) => {
      const manifest: BookShareManifest = BookShareManifestSchema.parse({
        format: BOOK_SHARE_FORMAT,
        formatVersion: BOOK_SHARE_FORMAT_VERSION,
        minAppVersion: BOOK_SHARE_MIN_APP_VERSION,
        appVersion: options.appVersion,
        exportedAt: nowIso(),
        platform: options.platform,
        primaryBookKey: bookKey,
        creativePlotStages,
        ...(slicedOrg ? { libraryOrganization: slicedOrg } : {}),
        items: manifestItems,
        boundTeamIds: [...(options.boundTeamIds ?? [])],
        teams: teamEntries,
        presets: presetEntries,
        sha256ByPath
      });
      return Buffer.from(toJsonFileText(manifest), "utf8");
    }
  });

  return BookShareExportResultSchema.parse({
    filePath: options.targetPath,
    scope: "all",
    bookTitle: bookCaptured.project.title,
    archiveBytes,
    materialCount: linked.materials.length,
    skillCount: linked.skills.length,
    teamCount: teamEntries.length,
    presetCount: presetEntries.length
  });
}

function parseJsonBuffer(bytes: Buffer, label: string): unknown {
  try {
    return JSON.parse(
      bytes.toString("utf8").replace(/^\uFEFF/u, "")
    ) as unknown;
  } catch {
    throw new LocalBackupError(
      "local_backup.invalid_archive",
      `压缩包中的「${label}」不是有效的 JSON 文件。`
    );
  }
}

function isIgnoredRawArchivePath(archivePath: string): boolean {
  const segments = archivePath.split("/");
  if (segments[0] === "__MACOSX") return true;
  const base = segments[segments.length - 1] ?? "";
  if (IGNORED_RAW_ARCHIVE_BASENAMES.has(base)) return true;
  if (base.startsWith("._")) return true;
  if (base.startsWith(".deepwrite-")) return true;
  if (base.endsWith(".tmp") || base.endsWith(".part")) return true;
  return false;
}

function detectRawBookMetadata(rawManifest: unknown): {
  kind: BookShareWorkKind;
  id: string;
  title: string;
  workSubtype: LocalBackupWorkSubtype;
} {
  if (!isRecord(rawManifest)) {
    throw new LocalBackupError(
      "local_backup.invalid_archive",
      "压缩包中的 deepwrite.json 格式无效。"
    );
  }
  if (rawManifest.kind === "deepwrite.long-book") {
    const parsed = LongProjectManifestSchema.safeParse(
      stripLegacyLongVersionMetadata(rawManifest).value
    );
    if (!parsed.success) {
      throw new LocalBackupError(
        "local_backup.invalid_archive",
        "压缩包中的长篇作品清单（deepwrite.json）格式无效。"
      );
    }
    return {
      kind: "long-book",
      id: parsed.data.id,
      title: parsed.data.title,
      workSubtype: "long"
    };
  }
  if (rawManifest.kind === "deepwrite.mystery-book") {
    const parsed = MysteryBookManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      throw new LocalBackupError(
        "local_backup.invalid_archive",
        "压缩包中的剧本杀作品清单（deepwrite.json）格式无效。"
      );
    }
    return {
      kind: "mystery-book",
      id: parsed.data.id,
      title: parsed.data.title,
      workSubtype: "mystery"
    };
  }
  const parsedBook = BookProjectManifestSchema.safeParse(rawManifest);
  if (parsedBook.success) {
    return {
      kind: "book",
      id: parsedBook.data.id,
      title: parsedBook.data.title,
      workSubtype: parsedBook.data.bookType
    };
  }
  throw new LocalBackupError(
    "local_backup.invalid_archive",
    "无法识别压缩包中的作品类型，请确认这是由 DeepWrite 导出的作品压缩包。"
  );
}

export interface ParsedBookShareArchive {
  packageType: BookSharePackageType;
  primaryBookKey: string;
  sourcePlatform?: LocalBackupPlatform;
  exportedAt?: string;
  appVersion?: string;
  bundle: ValidatedArchiveBundle;
  boundTeamIds: string[];
  teams: AgentTeamProfile[];
  presets: DwPreset[];
}

export async function readAndValidateBookShareArchive(
  archivePath: string
): Promise<ParsedBookShareArchive> {
  const archive = await openVerifiedBackupZipArchive(archivePath);
  try {
    if (archive.has(BACKUP_MANIFEST_FILENAME)) {
      const rawManifest = parseJsonBuffer(
        await archive.readEntry(BACKUP_MANIFEST_FILENAME),
        BACKUP_MANIFEST_FILENAME
      );
      if (isRecord(rawManifest) && rawManifest.format === BOOK_SHARE_FORMAT) {
        if (
          typeof rawManifest.formatVersion === "number" &&
          rawManifest.formatVersion > BOOK_SHARE_FORMAT_VERSION
        ) {
          throw new LocalBackupError(
            "local_backup.unsupported_format_version",
            `此迁移分享包版本（v${rawManifest.formatVersion}）高于当前 DeepWrite 支持的版本，请先升级应用。`
          );
        }
        const parsed = BookShareManifestSchema.safeParse(rawManifest);
        if (!parsed.success) {
          throw new LocalBackupError(
            "local_backup.invalid_archive",
            "迁移分享包的 manifest.json 格式不合法。"
          );
        }
        const manifest = parsed.data;
        const allNonManifest = archive.entryNames.filter(
          (name) => name !== BACKUP_MANIFEST_FILENAME
        );
        const expectedPaths = new Set(Object.keys(manifest.sha256ByPath));
        for (const path of allNonManifest) {
          if (!expectedPaths.has(path)) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包包含未在清单中声明的文件：${path}`
            );
          }
        }
        for (const path of expectedPaths) {
          if (!archive.has(path)) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包缺少清单声明的文件：${path}`
            );
          }
        }

        const verifiedBytes = new Map<string, Buffer>();
        for (const [path, expectedHash] of Object.entries(
          manifest.sha256ByPath
        )) {
          const bytes = await archive.readEntry(path);
          if (sha256Hex(bytes) !== expectedHash) {
            throw new LocalBackupError(
              "local_backup.checksum_mismatch",
              `迁移分享包文件校验失败，压缩包可能已损坏：${path}`
            );
          }
          verifiedBytes.set(path, bytes);
        }

        const items: ValidatedArchiveItem[] = [];
        const byKey = new Map<string, ValidatedArchiveItem>();
        for (const meta of manifest.items) {
          const prefix = backupItemArchivePrefix(meta.kind, meta.id);
          const files = new Map<string, Buffer>();
          for (const [path, bytes] of verifiedBytes.entries()) {
            if (path.startsWith(prefix)) {
              files.set(path.slice(prefix.length), bytes);
            }
          }
          if (files.size === 0) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包中的项目「${meta.title}」缺少文件内容。`
            );
          }
          const computed = computeProjectFilesHash(
            [...files.entries()].map(([relativePath, bytes]) => ({
              relativePath,
              bytes
            }))
          );
          if (computed.hash !== meta.hash) {
            throw new LocalBackupError(
              "local_backup.checksum_mismatch",
              `迁移分享包中的项目「${meta.title}」完整性校验失败。`
            );
          }
          const payload = validateItemPayload(meta, files);
          const key = backupItemKey(meta.kind, meta.id);
          const validatedItem: ValidatedArchiveItem = {
            key,
            meta,
            files,
            payload
          };
          items.push(validatedItem);
          byKey.set(key, validatedItem);
        }

        const book = byKey.get(manifest.primaryBookKey);
        if (!book) {
          throw new LocalBackupError(
            "local_backup.invalid_archive",
            "迁移分享包缺少主作品内容。"
          );
        }

        const teams: AgentTeamProfile[] = [];
        for (const teamMeta of manifest.teams) {
          const bytes = verifiedBytes.get(teamMeta.archivePath);
          if (!bytes) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包缺少团队配置：${teamMeta.name}`
            );
          }
          const parsedTeam = AgentTeamProfileSchema.safeParse(
            parseJsonBuffer(bytes, teamMeta.archivePath)
          );
          if (!parsedTeam.success || parsedTeam.data.id !== teamMeta.id) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包中的团队配置「${teamMeta.name}」格式无效。`
            );
          }
          teams.push(parsedTeam.data);
        }

        const presets: DwPreset[] = [];
        for (const presetMeta of manifest.presets) {
          const bytes = verifiedBytes.get(presetMeta.archivePath);
          if (!bytes) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包缺少 DW 预设：${presetMeta.name}`
            );
          }
          const parsedPreset = DwPresetSchema.safeParse(
            parseJsonBuffer(bytes, presetMeta.archivePath)
          );
          if (!parsedPreset.success || parsedPreset.data.id !== presetMeta.id) {
            throw new LocalBackupError(
              "local_backup.invalid_archive",
              `迁移分享包中的 DW 预设「${presetMeta.name}」格式无效。`
            );
          }
          presets.push(parsedPreset.data);
        }

        const syntheticLocalManifest: LocalBackupManifest = {
          formatVersion: LOCAL_BACKUP_FORMAT_VERSION,
          minAppVersion: manifest.minAppVersion,
          appVersion: manifest.appVersion,
          exportedAt: manifest.exportedAt,
          platform: manifest.platform,
          creativePlotStages: scopeSharedPlotStages(
            book,
            manifest.sha256ByPath
          ),
          ...(manifest.libraryOrganization
            ? { libraryOrganization: manifest.libraryOrganization }
            : {}),
          items: manifest.items,
          sha256ByPath: manifest.sha256ByPath
        };

        return {
          packageType: "book-bundle",
          primaryBookKey: manifest.primaryBookKey,
          sourcePlatform: manifest.platform,
          exportedAt: manifest.exportedAt,
          appVersion: manifest.appVersion,
          bundle: { manifest: syntheticLocalManifest, items, byKey },
          boundTeamIds: manifest.boundTeamIds,
          teams,
          presets
        };
      }
      throw new LocalBackupError(
        "local_backup.invalid_archive",
        "该压缩包不是作品迁移分享包。如果是全量本地备份包，请前往「设置 → 存储与备份 → 本地备份」导入。"
      );
    }

    // Raw book folder ZIP: either deepwrite.json at root or inside a single top-level folder.
    const realEntryNames = archive.entryNames.filter(
      (name) => !isIgnoredRawArchivePath(name)
    );
    if (realEntryNames.length === 0) {
      throw new LocalBackupError(
        "local_backup.invalid_archive",
        "压缩包内容为空，未找到 DeepWrite 作品文件。"
      );
    }
    let stripPrefix = "";
    const hasRootManifest = realEntryNames.includes("deepwrite.json");
    if (!hasRootManifest) {
      const topSegments = new Set(
        realEntryNames.map((name) => name.split("/")[0] ?? "")
      );
      if (topSegments.size === 1) {
        const singleRoot = [...topSegments][0]!;
        if (realEntryNames.includes(`${singleRoot}/deepwrite.json`)) {
          stripPrefix = `${singleRoot}/`;
        }
      }
    }
    const files = new Map<string, Buffer>();
    for (const name of realEntryNames) {
      if (stripPrefix && !name.startsWith(stripPrefix)) continue;
      const rel = stripPrefix ? name.slice(stripPrefix.length) : name;
      if (!rel) continue;
      files.set(rel, await archive.readEntry(name));
    }
    const rawManifestBytes = files.get("deepwrite.json");
    if (!rawManifestBytes) {
      throw new LocalBackupError(
        "local_backup.invalid_archive",
        "压缩包中未找到 deepwrite.json，无法作为 DeepWrite 作品导入。"
      );
    }
    const rawManifest = parseJsonBuffer(rawManifestBytes, "deepwrite.json");
    const bookMeta = detectRawBookMetadata(rawManifest);
    const computed = computeProjectFilesHash(
      [...files.entries()].map(([relativePath, bytes]) => ({
        relativePath,
        bytes
      }))
    );
    const manifestItem: LocalBackupManifestItem = {
      kind: bookMeta.kind,
      id: bookMeta.id,
      title: bookMeta.title,
      workSubtype: bookMeta.workSubtype,
      sizeBytes: computed.sizeBytes,
      hash: computed.hash
    };
    const payload = validateItemPayload(manifestItem, files);
    const key = backupItemKey(bookMeta.kind, bookMeta.id);
    const validatedItem: ValidatedArchiveItem = {
      key,
      meta: manifestItem,
      files,
      payload
    };
    const syntheticLocalManifest: LocalBackupManifest = {
      formatVersion: LOCAL_BACKUP_FORMAT_VERSION,
      minAppVersion: BOOK_SHARE_MIN_APP_VERSION,
      appVersion: "unknown",
      exportedAt: nowIso(),
      platform: "linux",
      creativePlotStages: createDefaultCreativePlotStages(),
      items: [manifestItem],
      sha256ByPath: {}
    };

    return {
      packageType: "book-only",
      primaryBookKey: key,
      bundle: {
        manifest: syntheticLocalManifest,
        items: [validatedItem],
        byKey: new Map([[key, validatedItem]])
      },
      boundTeamIds: [],
      teams: [],
      presets: []
    };
  } finally {
    await archive.close();
  }
}

export async function previewBookShareArchiveCore(options: {
  archivePath: string;
  userDataPath: string;
  workspaceDirectory: string;
  statfsImpl?: StatFsFn;
}): Promise<BookShareCorePreviewResult> {
  const parsed = await readAndValidateBookShareArchive(options.archivePath);
  const corePreview = await previewValidatedBackupBundle(parsed.bundle, {
    archivePath: options.archivePath,
    userDataPath: options.userDataPath,
    workspaceDirectory: options.workspaceDirectory,
    ...(options.statfsImpl ? { statfsImpl: options.statfsImpl } : {})
  });
  const book = corePreview.preview.items.find(
    (item) => item.key === parsed.primaryBookKey
  );
  if (!book) {
    throw new LocalBackupError(
      "local_backup.invalid_archive",
      "迁移分享包预览失败：未找到主作品条目。"
    );
  }
  const materials = corePreview.preview.items.filter(
    (item) => item.kind === "material-library"
  );
  const skills = corePreview.preview.items.filter(
    (item) => item.kind === "skill-library"
  );

  let existingPresets: DwPreset[] = [];
  try {
    const presetStore = new DwPresetStore({
      directory: workspacePresetsDir(options.workspaceDirectory)
    });
    existingPresets = await presetStore.listFull();
  } catch {
    existingPresets = [];
  }

  const presets: BookSharePreviewPresetItem[] = parsed.presets.map((preset) => {
    const classified = classifySharePreset(preset, existingPresets);
    return {
      id: preset.id,
      name: preset.name,
      version: preset.version,
      status: classified.status,
      ...(classified.existingPresetId
        ? { existingPresetId: classified.existingPresetId }
        : {}),
      ...(classified.existingPresetName
        ? { existingPresetName: classified.existingPresetName }
        : {})
    };
  });

  return BookShareCorePreviewResultSchema.parse({
    preview: {
      fileName: basename(options.archivePath),
      packageType: parsed.packageType,
      ...(parsed.sourcePlatform
        ? { sourcePlatform: parsed.sourcePlatform }
        : {}),
      ...(parsed.exportedAt ? { exportedAt: parsed.exportedAt } : {}),
      ...(parsed.appVersion ? { appVersion: parsed.appVersion } : {}),
      totalBytes: corePreview.preview.totalBytes,
      availableDiskBytes: corePreview.preview.availableDiskBytes,
      requiredDiskBytes: corePreview.preview.requiredDiskBytes,
      diskSpaceSufficient: corePreview.preview.diskSpaceSufficient,
      primaryBookKey: parsed.primaryBookKey,
      book,
      materials,
      skills,
      presets
    },
    localHashes: corePreview.localHashes,
    boundTeamIds: parsed.boundTeamIds,
    archiveTeams: parsed.teams
  });
}

export async function applyBookShareImportCore(options: {
  archivePath: string;
  userDataPath: string;
  workspaceDirectory: string;
  selectedMaterialKeys: readonly string[];
  selectedSkillKeys: readonly string[];
  selectedPresetIds: readonly string[];
  conflictPolicy: LocalBackupConflictPolicy;
  expectedLocalHashes: Record<string, string>;
  statfsImpl?: StatFsFn;
  importHooks?: ImportCommitHooks;
}): Promise<BookShareCoreApplyResult> {
  const parsed = await readAndValidateBookShareArchive(options.archivePath);
  const selectedKeys = [
    parsed.primaryBookKey,
    ...options.selectedMaterialKeys,
    ...options.selectedSkillKeys
  ];

  const plan = await stageValidatedBackupImport(parsed.bundle, {
    archivePath: options.archivePath,
    workspaceDirectory: options.workspaceDirectory,
    selectedKeys,
    conflictPolicy: options.conflictPolicy,
    expectedLocalHashes: options.expectedLocalHashes,
    userDataPath: options.userDataPath,
    ...(options.statfsImpl ? { statfsImpl: options.statfsImpl } : {})
  });

  await commitStagedBackupImport({
    userDataPath: options.userDataPath,
    workspaceDirectory: options.workspaceDirectory,
    batchId: plan.batchId,
    stagingRoot: plan.stagingRoot,
    backupPrevRoot: plan.backupPrevRoot,
    operations: plan.operations,
    nextRegistries: plan.nextRegistries,
    expectedRegistryFingerprints: plan.expectedRegistryFingerprints,
    ...(options.importHooks ? { hooks: options.importHooks } : {})
  });

  const bookOutcome = plan.importedItems[parsed.primaryBookKey];
  if (
    !bookOutcome ||
    (bookOutcome.kind !== "book" &&
      bookOutcome.kind !== "long-book" &&
      bookOutcome.kind !== "mystery-book") ||
    !bookOutcome.workSubtype
  ) {
    throw new LocalBackupError(
      "local_backup.operation_failed",
      "作品导入结果异常，请刷新工作区确认导入状态。"
    );
  }

  const materials = emptyCounts();
  const skills = emptyCounts();
  for (const [key, item] of Object.entries(plan.importedItems)) {
    if (key === parsed.primaryBookKey) continue;
    if (item.kind === "material-library") {
      incrementCount(materials, item.outcome);
    } else if (item.kind === "skill-library") {
      incrementCount(skills, item.outcome);
    }
  }

  const presetCounts = emptyCounts();
  const presetIdRemap: Record<string, string> = {};
  const selectedPresetSet = new Set(options.selectedPresetIds);
  if (parsed.presets.length > 0 && selectedPresetSet.size > 0) {
    const presetStore = new DwPresetStore({
      directory: workspacePresetsDir(options.workspaceDirectory)
    });
    for (const preset of parsed.presets) {
      if (!selectedPresetSet.has(preset.id)) continue;
      const imported = await presetStore.importSharePreset(
        preset,
        options.conflictPolicy
      );
      presetIdRemap[preset.id] = imported.preset.id;
      incrementCount(presetCounts, imported.outcome);
    }
  }

  return BookShareCoreApplyResultSchema.parse({
    importedBook: {
      kind: bookOutcome.kind,
      id: bookOutcome.id,
      title: bookOutcome.title,
      workSubtype: bookOutcome.workSubtype,
      outcome: bookOutcome.outcome
    },
    materials,
    skills,
    presets: presetCounts,
    presetIdRemap,
    archiveTeams: parsed.teams,
    boundTeamIds: parsed.boundTeamIds,
    danglingBindingsRemoved: plan.summary.danglingBindingsRemoved,
    warnings: plan.summary.warnings
  });
}

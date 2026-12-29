import {
  DEFAULT_LONG_AGENTS_MD,
  LONG_AGENTS_MD_MAX_CHARACTERS,
  LONG_AGENTS_MD_PATH,
  LONG_WORKSPACE_INDEX_PATH,
  LongFileIdSchema,
  LongProjectManifestSchema,
  LongTimestampSchema,
  LongWorkspaceIndexSnapshotSchema,
  applyLongDocumentWriteToIndex,
  applyLongDocumentWriteToSummary,
  canonicalizeResourceEntryBindings,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  longAgentsMdCharacterCount,
  createShortWorkspaceContentRevision,
  withOptionalResourceEntryBindings,
  type LongBook,
  type LongWriteDocumentIndexPatch
} from "@deepwrite/contracts";
import { sliceAgentsMdContent, tryReadAgentsMdFile } from "./agents-md";
import { documentVersionCurrent } from "../document-versions/version-store";
import { DocumentVersionError } from "../document-versions/version-errors";
import {
  removeDocumentReadCacheEntry,
  sliceIndexedUnicodeCodePointPage
} from "./cache";
import { assertDirectlyMutableDocument } from "./integrity";
import {
  assertSecureExistingFile,
  boundedPositiveInteger,
  commitLongProjectTransaction,
  nonnegativeInteger,
  readSecureTextFile,
  secureDirectory,
  statCommittedSecureTextFile
} from "./io";
import { loadProject } from "./load-project";
import {
  evictProjectReadCache,
  loadProjectForRead,
  putProjectReadCache
} from "./read-project";
import { requireIndexedFileDescriptor } from "./paths";
import { loadPublicPagedIndexedFile } from "./public-file-read";
import { encodeUtf8Strict } from "./utf8";
import type { LongProjectStoreContext } from "./store-context";
import {
  DEFAULT_READ_PAGE_CHARACTERS,
  MANIFEST_PATH,
  MAX_DOCUMENT_BYTES,
  MAX_INDEX_BYTES,
  MAX_LEDGER_RECORD_BYTES,
  MAX_MANIFEST_BYTES,
  MAX_READ_PAGE_CHARACTERS,
  type LoadedLongProject,
  type OpenedLongBook,
  type ReadLongDocumentInput,
  type ReadLongDocumentResult,
  type RenameLongBookInput,
  type UpdateLongBookBindingsInput,
  LongDocumentConflictError,
  type WriteLongDocumentInput,
  type WriteLongDocumentResult
} from "./types";
import { toJsonFileText } from "@deepwrite/shared";
import { sha256Hex } from "@deepwrite/shared/node";

export async function openBook(
  ctx: LongProjectStoreContext,
  projectDirectory: string
): Promise<OpenedLongBook> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    const loaded = await loadProjectForRead(ctx, canonical);
    return structuredClone({ book: loaded.book, summary: loaded.summary });
  });
}

export async function inspectBookManifest(
  ctx: LongProjectStoreContext,
  projectDirectory: string
): Promise<{
  bookId: string;
  updatedAt: string;
}> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    const { manifest } = await loadProjectForRead(ctx, canonical);
    return {
      bookId: manifest.id,
      updatedAt: manifest.updatedAt
    };
  });
}

export async function updateBindings(
  ctx: LongProjectStoreContext,
  projectDirectory: string,
  input: UpdateLongBookBindingsInput
): Promise<OpenedLongBook> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    const loaded = await loadProject(ctx, canonical);
    if (
      input.expectedUpdatedAt !== undefined &&
      loaded.manifest.updatedAt !== input.expectedUpdatedAt
    ) {
      throw new LongDocumentConflictError();
    }
    const timestamp = ctx.timestamp();
    const nextIndex = LongWorkspaceIndexSnapshotSchema.parse({
      ...loaded.index,
      updatedAt: timestamp
    });
    const indexContent = toJsonFileText(nextIndex);
    const {
      linkedMaterialEntries: _oldMatEntries,
      linkedSkillEntries: _oldSkillEntries,
      linkedResourceStageScopes: _oldScopes,
      ...baseManifest
    } = loaded.manifest;
    const nextMaterialEntries = canonicalizeResourceEntryBindings(
      flattenMaterialIdsByKind(input.linkedMaterialIdsByKind),
      input.linkedMaterialEntries === undefined
        ? loaded.manifest.linkedMaterialEntries
        : input.linkedMaterialEntries
    );
    const nextSkillEntries = canonicalizeResourceEntryBindings(
      flattenSkillIdsByKind(input.linkedSkillIdsByKind),
      input.linkedSkillEntries === undefined
        ? loaded.manifest.linkedSkillEntries
        : input.linkedSkillEntries
    );
    const nextManifest = LongProjectManifestSchema.parse({
      ...baseManifest,
      linkedMaterialIdsByKind: input.linkedMaterialIdsByKind,
      linkedSkillIdsByKind: input.linkedSkillIdsByKind,
      ...withOptionalResourceEntryBindings(
        nextMaterialEntries,
        nextSkillEntries
      ),
      ...(input.linkedResourceStageScopes
        ? { linkedResourceStageScopes: input.linkedResourceStageScopes }
        : {}),
      updatedAt: timestamp,
      workspaceIndexFile: {
        ...loaded.manifest.workspaceIndexFile,
        updatedAt: timestamp
      }
    });
    await commitLongProjectTransaction({
      projectRoot: loaded.projectDirectory,
      operations: [
        { path: LONG_WORKSPACE_INDEX_PATH, content: indexContent },
        { path: MANIFEST_PATH, content: toJsonFileText(nextManifest) }
      ],
      maxFileBytes: MAX_LEDGER_RECORD_BYTES
    });
    const next = await loadProject(ctx, loaded.projectDirectory);
    return { book: next.book, summary: next.summary };
  });
}

export async function renameBook(
  ctx: LongProjectStoreContext,
  projectDirectory: string,
  input: RenameLongBookInput
): Promise<OpenedLongBook> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    const loaded = await loadProject(ctx, canonical);
    const timestamp = ctx.timestamp();
    const nextIndex = LongWorkspaceIndexSnapshotSchema.parse({
      ...loaded.index,
      updatedAt: timestamp
    });
    const indexContent = toJsonFileText(nextIndex);
    const nextManifest = LongProjectManifestSchema.parse({
      ...loaded.manifest,
      title: input.title,
      updatedAt: timestamp,
      workspaceIndexFile: {
        ...loaded.manifest.workspaceIndexFile,
        updatedAt: timestamp
      }
    });
    await commitLongProjectTransaction({
      projectRoot: loaded.projectDirectory,
      operations: [
        { path: LONG_WORKSPACE_INDEX_PATH, content: indexContent },
        { path: MANIFEST_PATH, content: toJsonFileText(nextManifest) }
      ],
      maxFileBytes: MAX_LEDGER_RECORD_BYTES
    });
    const next = await loadProject(ctx, loaded.projectDirectory);
    return { book: next.book, summary: next.summary };
  });
}

export async function readDocument(
  ctx: LongProjectStoreContext,
  projectDirectory: string,
  input: ReadLongDocumentInput
): Promise<ReadLongDocumentResult> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    const loaded = await loadProjectForRead(ctx, canonical);
    if (input.bookId !== undefined && input.bookId !== loaded.manifest.id) {
      throw new Error("长篇项目标识与注册信息不一致。");
    }
    const fileId = LongFileIdSchema.parse(input.fileId);
    const file = await loadPublicPagedIndexedFile(ctx, loaded, fileId);
    const offset = nonnegativeInteger(input.offset ?? 0, "分页起点");
    const limit = boundedPositiveInteger(
      input.limit ?? DEFAULT_READ_PAGE_CHARACTERS,
      MAX_READ_PAGE_CHARACTERS,
      "分页长度"
    );
    const page = sliceIndexedUnicodeCodePointPage(file.paging, offset, limit);
    if (offset > page.totalCharacters) {
      throw new Error("长篇文档分页起点超过文件字符总数。");
    }
    return {
      fileId,
      // Keep public metadata tied to the index snapshot, as catalog.open did.
      // Physical mtime is only the internal text-cache invalidation key.
      file: { ...loaded.files.get(fileId)!.reference },
      path: file.reference.path,
      content: page.content,
      offset,
      nextOffset: page.nextOffset,
      totalCharacters: page.totalCharacters
    };
  });
}

export async function readAgentsMd(
  ctx: LongProjectStoreContext,
  projectDirectory: string
): Promise<{ content: string; truncated: boolean }> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    await loadProject(ctx, canonical);
    const existing = await tryReadAgentsMdFile(canonical);
    if (!existing) {
      const content = DEFAULT_LONG_AGENTS_MD;
      await commitLongProjectTransaction({
        projectRoot: canonical,
        operations: [
          {
            path: LONG_AGENTS_MD_PATH,
            content,
            expectedSha256: null
          }
        ],
        maxFileBytes: MAX_LEDGER_RECORD_BYTES
      });
      return { content, truncated: false };
    }
    return sliceAgentsMdContent(existing.content);
  });
}

export async function writeAgentsMd(
  ctx: LongProjectStoreContext,
  projectDirectory: string,
  content: string,
  expectedRevision?: string
): Promise<void> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, async () => {
    await loadProject(ctx, canonical);
    if (longAgentsMdCharacterCount(content) > LONG_AGENTS_MD_MAX_CHARACTERS) {
      throw new Error(
        `长篇上下文超过 ${LONG_AGENTS_MD_MAX_CHARACTERS} 个字符上限。`
      );
    }
    const existing = await tryReadAgentsMdFile(canonical);
    if (expectedRevision !== undefined) {
      const current = sliceAgentsMdContent(
        existing?.content ?? DEFAULT_LONG_AGENTS_MD
      );
      if (
        current.truncated ||
        createShortWorkspaceContentRevision(current.content) !==
          expectedRevision
      ) {
        throw new LongDocumentConflictError();
      }
    }
    await commitLongProjectTransaction({
      projectRoot: canonical,
      operations: [
        {
          path: LONG_AGENTS_MD_PATH,
          content,
          expectedSha256: existing ? existing.sha256 : null
        }
      ],
      maxFileBytes: MAX_LEDGER_RECORD_BYTES
    });
  });
}

export async function writeDocument(
  ctx: LongProjectStoreContext,
  projectDirectory: string,
  input: WriteLongDocumentInput
): Promise<WriteLongDocumentResult> {
  const canonical = await secureDirectory(projectDirectory, "长篇项目目录");
  return await ctx.runExclusive(canonical, () =>
    writeDocumentLocked(ctx, canonical, input)
  );
}

function buildDocumentWriteIndexPatch(
  loaded: LoadedLongProject,
  fileId: string,
  content: string,
  contentBytes: Buffer,
  timestamp: string
): LongWriteDocumentIndexPatch {
  const patch: LongWriteDocumentIndexPatch = { updatedAt: timestamp };
  const chapter = loaded.index.chapters.find(({ body }) => body.id === fileId);
  if (!chapter) return patch;

  const nextBodyStatus = content.trim() ? "written" : "empty";
  if (chapter.bodyStatus !== nextBodyStatus) {
    patch.chapterBodyStatus = {
      chapterCardId: chapter.chapterCardId,
      bodyStatus: nextBodyStatus
    };
  }

  const commit = loaded.index.ledger.commits.find(
    ({ id }) => id === chapter.commitId
  );
  const evidence = commit?.bodyEvidence?.find(
    ({ chapterCardId }) => chapterCardId === chapter.chapterCardId
  );
  if (!commit || !evidence) return patch;

  const previousChanged = commit.changedChapterIds ?? [];
  const nextChanged = new Set(previousChanged);
  if (evidence.sha256 === sha256Hex(contentBytes)) {
    nextChanged.delete(chapter.chapterCardId);
  } else {
    nextChanged.add(chapter.chapterCardId);
  }
  const nextChangedList = [...nextChanged];
  if (
    nextChangedList.length !== previousChanged.length ||
    nextChangedList.some((id, idx) => id !== previousChanged[idx])
  ) {
    patch.ledgerCommitChangedChapters = {
      commitId: commit.id,
      changedChapterIds: nextChangedList
    };
  }
  return patch;
}

/** Internal entry for a version restore already holding the project queue. */
export async function writeDocumentLocked(
  ctx: LongProjectStoreContext,
  canonical: string,
  input: WriteLongDocumentInput,
  versionRestore?: {
    expectedSha256: string;
    afterCommit: (before: string) => Promise<void>;
  }
): Promise<WriteLongDocumentResult> {
  // Reuse the warm read snapshot without mutating it so failed writes cannot
  // poison projectReadCache.
  const loaded = await loadProjectForRead(ctx, canonical);
  if (input.bookId !== undefined && input.bookId !== loaded.manifest.id) {
    throw new Error("长篇项目标识与注册信息不一致。");
  }
  const fileId = LongFileIdSchema.parse(input.fileId);
  assertDirectlyMutableDocument(loaded.index, fileId);
  const descriptor = requireIndexedFileDescriptor(loaded, fileId);
  if (
    input.expectedUpdatedAt !== undefined &&
    input.expectedUpdatedAt !== descriptor.reference.updatedAt
  ) {
    throw new LongDocumentConflictError();
  }
  if (descriptor.kind !== "markdown") {
    throw new Error("第一阶段只允许通过 writeDocument 写入 Markdown 文件。");
  }

  let beforeContent: string | undefined;
  let beforeSha256: string | undefined;
  if (versionRestore) {
    const disk = await readSecureTextFile(
      loaded.projectDirectory,
      descriptor.reference.path,
      MAX_DOCUMENT_BYTES
    );
    if (
      documentVersionCurrent(disk.content).sha256 !==
      versionRestore.expectedSha256
    ) {
      throw new DocumentVersionError("version.conflict", "当前内容已变化。");
    }
    beforeContent = disk.content;
    beforeSha256 = disk.sha256;
  } else {
    await assertSecureExistingFile(
      loaded.projectDirectory,
      descriptor.reference.path,
      MAX_DOCUMENT_BYTES
    );
  }

  const nextBytes = encodeUtf8Strict(input.content);
  if (nextBytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error("长篇 Markdown 文件超过 32 MiB 限制。");
  }
  const timestamp = LongTimestampSchema.parse(ctx.timestamp());
  const nextFileRef = {
    ...descriptor.reference,
    updatedAt: timestamp
  };
  const indexPatch = buildDocumentWriteIndexPatch(
    loaded,
    fileId,
    input.content,
    nextBytes,
    timestamp
  );
  const nextIndex = applyLongDocumentWriteToIndex(
    loaded.index,
    nextFileRef,
    indexPatch
  );
  if (!nextIndex) {
    throw new Error(`长篇项目中不存在文件 ID：${fileId}`);
  }
  const indexContent = toJsonFileText(nextIndex);
  const nextManifest = {
    ...loaded.manifest,
    updatedAt: timestamp,
    workspaceIndexFile: {
      ...loaded.manifest.workspaceIndexFile,
      updatedAt: timestamp
    }
  };
  const manifestContent = toJsonFileText(nextManifest);

  await commitLongProjectTransaction(
    {
      projectRoot: loaded.projectDirectory,
      operations: [
        {
          path: descriptor.reference.path,
          content: input.content,
          ...(versionRestore && beforeSha256 !== undefined
            ? { expectedSha256: beforeSha256 }
            : {})
        },
        { path: LONG_WORKSPACE_INDEX_PATH, content: indexContent },
        { path: MANIFEST_PATH, content: manifestContent }
      ],
      maxFileBytes: MAX_LEDGER_RECORD_BYTES
    },
    versionRestore
      ? () => versionRestore.afterCommit(beforeContent!)
      : undefined,
    Boolean(versionRestore)
  );

  const documentCacheKey = `${loaded.projectDirectory}\u0000${descriptor.reference.path}`;
  const cachedDocument = ctx.documentReadCache.get(documentCacheKey);
  if (cachedDocument) {
    removeDocumentReadCacheEntry(ctx, documentCacheKey, cachedDocument);
  }

  const nextBook: LongBook = {
    ...loaded.book,
    updatedAt: timestamp,
    workspaceIndex: nextIndex
  };
  const nextSummary = applyLongDocumentWriteToSummary(
    loaded.summary,
    indexPatch
  );

  const indexBytes = Buffer.from(indexContent, "utf8");
  const manifestBytes = Buffer.from(manifestContent, "utf8");
  const [nextManifestDisk, nextIndexDisk] = await Promise.all([
    statCommittedSecureTextFile(
      loaded.projectDirectory,
      MANIFEST_PATH,
      MAX_MANIFEST_BYTES,
      manifestContent,
      manifestBytes
    ),
    statCommittedSecureTextFile(
      loaded.projectDirectory,
      LONG_WORKSPACE_INDEX_PATH,
      MAX_INDEX_BYTES,
      indexContent,
      indexBytes
    )
  ]);

  if (nextManifestDisk && nextIndexDisk) {
    const nextFiles = new Map(loaded.files);
    nextFiles.set(fileId, {
      reference: nextFileRef,
      kind: descriptor.kind,
      disk: null
    });
    putProjectReadCache(ctx, canonical, {
      projectDirectory: loaded.projectDirectory,
      manifest: nextManifest,
      manifestDisk: nextManifestDisk,
      index: nextIndex,
      indexDisk: nextIndexDisk,
      files: nextFiles,
      book: nextBook,
      summary: nextSummary
    });
  } else {
    evictProjectReadCache(ctx, canonical);
  }

  return {
    book: nextBook,
    summary: nextSummary,
    fileId,
    file: nextFileRef,
    indexPatch
  };
}

import { createHash } from "node:crypto";
import { dirname } from "node:path";
import {
  createLongBookMetadata,
  canonicalizeResourceEntryBindings,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  listLongWorkspaceFiles,
  rewriteMovedEntryBindings,
  withOptionalResourceEntryBindings,
  LongApplyOperationsInputSchema,
  LongApplyOperationsResultSchema,
  LongRestoreOperationsInputSchema,
  LongRestoreOperationsResultSchema,
  LongApplyLegacySyncAtPathInputSchema,
  LongApplyLegacySyncResultSchema,
  LongCommitChapterInputSchema,
  LongCommitChapterResultSchema,
  LongDeleteLedgerCommitInputSchema,
  LongDeleteLedgerCommitResultSchema,
  LongDuplicateBookInputSchema,
  LongPreviewContinuationImportAtPathResultSchema,
  LongPreviewLegacySyncAtPathResultSchema,
  LongListBooksResultSchema,
  LongOpenBookInputSchema,
  LongOpenBookResultSchema,
  LongPreviewOperationsInputSchema,
  LongPreviewOperationsResultSchema,
  LongReadDocumentInputSchema,
  LongReadDocumentResultSchema,
  LongReadAgentsMdInputSchema,
  LongReadAgentsMdResultSchema,
  LongRenameBookInputSchema,
  LongRemoveBookInputSchema,
  LongRemoveBookResultSchema,
  LongSearchInputSchema,
  LongSearchResultSchema,
  LongUpdateBindingsInputSchema,
  LongWorkspaceIndexResultSchema,
  LongWriteChapterInputSchema,
  LongWriteChapterResultSchema,
  LongWriteDocumentInputSchema,
  LongWriteDocumentResultSchema,
  LongWriteAgentsMdInputSchema,
  LongWriteAgentsMdResultSchema,
  type CreateLongBookInput,
  type LongApplyOperationsInput,
  type LongRestoreOperationsInput,
  type LongRestoreOperationsResult,
  type LongApplyOperationsResult,
  type LongApplyLegacySyncAtPathInput,
  type LongApplyLegacySyncResult,
  type LongBookSummary,
  type LongCommitChapterInput,
  type LongCommitChapterResult,
  type LongDeleteLedgerCommitInput,
  type LongDeleteLedgerCommitResult,
  type LongDuplicateBookInput,
  type LongImportContinuationAtPathInput,
  type LongPreviewContinuationImportAtPathResult,
  type LongPreviewLegacySyncAtPathResult,
  type LongListBooksResult,
  type LongOpenBookInput,
  type LongOpenBookResult,
  type LongPreviewOperationsInput,
  type LongPreviewOperationsResult,
  type LongReadDocumentInput,
  type LongReadDocumentResult,
  type LongReadAgentsMdInput,
  type LongReadAgentsMdResult,
  type LongRenameBookInput,
  type LongRemoveBookInput,
  type LongRemoveBookResult,
  type LongSearchInput,
  type LongSearchResult,
  type LongUpdateBindingsInput,
  type LongWorkspaceIndexResult,
  type LongIndexedFile,
  type LongWriteChapterInput,
  type LongWriteChapterResult,
  type LongWriteDocumentInput,
  type LongWriteDocumentResult,
  type LongWriteAgentsMdInput,
  type LongWriteAgentsMdResult,
  type MovedResourceEntrySpec
} from "@deepwrite/contracts";
import {
  LongProjectCatalog,
  type OpenLongProject
} from "./long-project-catalog";
import {
  LongProjectStore,
  type CreateLongBookInput as StoreCreateLongBookInput,
  type ImportedPortableLongBook,
  type ImportedContinuationLongBook,
  type ImportedWriteClawLongBook,
  type ImportWriteClawLongBookOptions,
  type LongProjectSearchResume
} from "./long-project-store";
import {
  buildWriteClawLongSync,
  previewWriteClawLongSync
} from "./write-claw-long-sync";
import { nextCopyTitle } from "./copy-title";

export interface LongWorkspaceServiceOptions {
  userDataPath: string;
  now?: () => string;
  onDiagnostic?: (diagnostic: LongWorkspaceServiceDiagnostic) => void;
}

export interface LongWorkspaceServiceDiagnostic {
  code: "catalog-summary-cache-update-failed";
  bookId: string;
  operation:
    | "update-bindings"
    | "rename-book"
    | "write-document"
    | "write-chapter"
    | "commit-chapter"
    | "delete-ledger-commit"
    | "apply-operations";
  message: string;
  occurredAt: string;
}

/**
 * Core-facing facade that composes the independent registry and physical
 * store. All public calls are keyed by bookId; raw project paths are confined
 * to create/open registration flows.
 */
export class LongWorkspaceService {
  readonly store: LongProjectStore;
  readonly catalog: LongProjectCatalog;

  private readonly now: () => string;
  private readonly onDiagnostic:
    ((diagnostic: LongWorkspaceServiceDiagnostic) => void) | undefined;
  private readonly diagnostics: LongWorkspaceServiceDiagnostic[] = [];

  constructor(options: LongWorkspaceServiceOptions) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.onDiagnostic = options.onDiagnostic;
    this.store = new LongProjectStore(options.now ? { now: options.now } : {});
    this.catalog = new LongProjectCatalog({
      userDataPath: options.userDataPath,
      ...(options.now ? { now: options.now } : {}),
      projects: {
        createBook: async (parentDirectory, input) => {
          return await this.store.createBook(
            parentDirectory,
            normalizeCreateInput(input)
          );
        },
        openBook: async (projectDirectory) => {
          const opened = await this.store.openBook(projectDirectory);
          return { projectDirectory, ...opened };
        },
        inspectBook: async (projectDirectory) => {
          return await this.store.inspectBookManifest(projectDirectory);
        }
      }
    });
  }

  async create(
    parentDirectory: string,
    input: CreateLongBookInput
  ): Promise<LongOpenBookResult> {
    const opened = await this.catalog.create(parentDirectory, input);
    return parseOpenResult(opened);
  }

  async duplicateBook(
    input: LongDuplicateBookInput
  ): Promise<LongOpenBookResult> {
    const parsed = LongDuplicateBookInputSchema.parse(input);
    const source = await this.catalog.open(parsed.bookId);
    const listed = LongListBooksResultSchema.parse(await this.catalog.list());
    const title = nextCopyTitle(
      source.summary.title,
      listed.books.map((book) => book.title)
    );
    const duplicated = await this.store.duplicateBook(
      dirname(source.projectDirectory),
      source.projectDirectory,
      title
    );
    return parseOpenResult(
      await this.catalog.openAtPath(duplicated.projectDirectory)
    );
  }

  async importWriteClawBook(
    parentDirectory: string,
    sourcePath: string,
    options: ImportWriteClawLongBookOptions = {}
  ): Promise<ImportedWriteClawLongBook> {
    const imported = await this.store.importWriteClawBook(
      parentDirectory,
      sourcePath,
      options
    );
    const registered = await this.catalog.openAtPath(imported.projectDirectory);
    return {
      ...imported,
      projectDirectory: registered.projectDirectory,
      book: registered.book,
      summary: registered.summary
    };
  }

  async previewContinuationImport(
    sourcePath: string
  ): Promise<LongPreviewContinuationImportAtPathResult> {
    return LongPreviewContinuationImportAtPathResultSchema.parse(
      await this.store.previewContinuationImport(sourcePath)
    );
  }

  async previewLegacySync(
    sourcePath: string
  ): Promise<LongPreviewLegacySyncAtPathResult> {
    return LongPreviewLegacySyncAtPathResultSchema.parse(
      await previewWriteClawLongSync(sourcePath)
    );
  }

  async applyLegacySync(
    input: LongApplyLegacySyncAtPathInput
  ): Promise<LongApplyLegacySyncResult> {
    const parsed = LongApplyLegacySyncAtPathInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const bookLineParts: string[] = [];
    let bookLineOffset = 0;
    while (true) {
      const page = await this.store.readDocument(opened.projectDirectory, {
        fileId: opened.book.workspaceIndex.bookLine.id,
        offset: bookLineOffset,
        limit: 262_144
      });
      bookLineParts.push(page.content);
      if (page.nextOffset === null) break;
      bookLineOffset = page.nextOffset;
    }
    const sync = await buildWriteClawLongSync({
      sourcePath: parsed.sourcePath,
      expectedFingerprint: parsed.expectedFingerprint,
      modules: parsed.modules,
      target: opened.book.workspaceIndex,
      targetBookLineContent: bookLineParts.join(""),
      updatedAt: this.now()
    });
    if (!sync.batch) {
      return LongApplyLegacySyncResultSchema.parse({
        bookId: parsed.bookId,
        summary: opened.summary,
        imported: sync.imported,
        skipped: sync.skipped,
        warnings: sync.warnings
      });
    }
    const applied = await this.store.applyWorkspaceOperations(
      opened.projectDirectory,
      {
        batch: sync.batch
      }
    );
    await this.updateCatalogSummaryBestEffort(
      parsed.bookId,
      applied.summary,
      "apply-operations"
    );
    return LongApplyLegacySyncResultSchema.parse({
      bookId: parsed.bookId,
      summary: applied.summary,
      imported: sync.imported,
      skipped: sync.skipped,
      warnings: sync.warnings
    });
  }

  async importContinuationBook(
    input: LongImportContinuationAtPathInput
  ): Promise<ImportedContinuationLongBook> {
    const imported = await this.store.importContinuationBook(
      input.parentDirectory,
      {
        sourcePath: input.sourcePath,
        expectedFingerprint: input.expectedFingerprint,
        title: input.title,
        genre: input.genre
      }
    );
    const registered = await this.catalog.openAtPath(imported.projectDirectory);
    return {
      ...imported,
      projectDirectory: registered.projectDirectory,
      book: registered.book,
      summary: registered.summary
    };
  }

  async importPortableBundle(
    parentDirectory: string,
    sourcePath: string
  ): Promise<ImportedPortableLongBook> {
    const imported = await this.store.importPortableBundle(
      parentDirectory,
      sourcePath
    );
    const registered = await this.catalog.openAtPath(imported.projectDirectory);
    return {
      ...imported,
      projectDirectory: registered.projectDirectory,
      book: registered.book,
      summary: registered.summary
    };
  }

  async list(): Promise<LongListBooksResult> {
    return LongListBooksResultSchema.parse(await this.catalog.list());
  }

  async openAtPath(projectDirectory: string): Promise<LongOpenBookResult> {
    return parseOpenResult(await this.catalog.openAtPath(projectDirectory));
  }

  async open(input: LongOpenBookInput): Promise<LongOpenBookResult> {
    const parsed = LongOpenBookInputSchema.parse(input);
    return parseOpenResult(await this.catalog.open(parsed.bookId));
  }

  async updateBindings(
    input: LongUpdateBindingsInput
  ): Promise<LongOpenBookResult> {
    const parsed = LongUpdateBindingsInputSchema.parse(input);
    const opened = await this.openProject({ bookId: parsed.bookId });
    const updated = await this.store.updateBindings(opened.projectDirectory, {
      linkedMaterialIdsByKind: {
        character: [...(parsed.linkedMaterialIdsByKind.character ?? [])],
        gimmick: [...(parsed.linkedMaterialIdsByKind.gimmick ?? [])],
        plot: [...(parsed.linkedMaterialIdsByKind.plot ?? [])],
        draft: [...(parsed.linkedMaterialIdsByKind.draft ?? [])],
        other: [...(parsed.linkedMaterialIdsByKind.other ?? [])]
      },
      linkedSkillIdsByKind: {
        general: [...(parsed.linkedSkillIdsByKind.general ?? [])],
        plot: [...(parsed.linkedSkillIdsByKind.plot ?? [])],
        style: [...(parsed.linkedSkillIdsByKind.style ?? [])],
        other: [...(parsed.linkedSkillIdsByKind.other ?? [])]
      },
      ...(parsed.linkedMaterialEntries !== undefined
        ? { linkedMaterialEntries: parsed.linkedMaterialEntries }
        : {}),
      ...(parsed.linkedSkillEntries !== undefined
        ? { linkedSkillEntries: parsed.linkedSkillEntries }
        : {}),
      linkedResourceStageScopes: parsed.linkedResourceStageScopes,
      expectedUpdatedAt: parsed.expectedUpdatedAt
    });
    await this.updateCatalogSummaryBestEffort(
      parsed.bookId,
      updated.summary,
      "update-bindings"
    );
    return LongOpenBookResultSchema.parse(updated);
  }

  async migrateMovedEntryBindings(
    domain: "material" | "skill",
    moves: readonly MovedResourceEntrySpec[]
  ): Promise<void> {
    if (moves.length === 0) return;
    const listed = await this.list();
    for (const summary of listed.books) {
      try {
        const opened = await this.openProject({ bookId: summary.id });
        const wholeIds =
          domain === "material"
            ? flattenMaterialIdsByKind(opened.book.linkedMaterialIdsByKind)
            : flattenSkillIdsByKind(opened.book.linkedSkillIdsByKind);
        const rawEntries =
          domain === "material"
            ? opened.book.linkedMaterialEntries
            : opened.book.linkedSkillEntries;
        const rewritten = rewriteMovedEntryBindings(
          wholeIds,
          rawEntries,
          moves
        );
        if (!rewritten.changed) continue;
        const updated = await this.store.updateBindings(
          opened.projectDirectory,
          {
            linkedMaterialIdsByKind: opened.book.linkedMaterialIdsByKind,
            linkedSkillIdsByKind: opened.book.linkedSkillIdsByKind,
            linkedMaterialEntries:
              domain === "material"
                ? (rewritten.entryBindings ?? {})
                : opened.book.linkedMaterialEntries,
            linkedSkillEntries:
              domain === "skill"
                ? (rewritten.entryBindings ?? {})
                : opened.book.linkedSkillEntries,
            linkedResourceStageScopes: opened.book.linkedResourceStageScopes,
            expectedUpdatedAt: opened.book.updatedAt
          }
        );
        await this.updateCatalogSummaryBestEffort(
          summary.id,
          updated.summary,
          "update-bindings"
        );
      } catch {
        // Skip unreadable or concurrently modified long books.
      }
    }
  }

  async renameBook(input: LongRenameBookInput): Promise<LongOpenBookResult> {
    const parsed = LongRenameBookInputSchema.parse(input);
    const opened = await this.openProject({ bookId: parsed.bookId });
    const updated = await this.store.renameBook(opened.projectDirectory, {
      title: parsed.title
    });
    await this.updateCatalogSummaryBestEffort(
      parsed.bookId,
      updated.summary,
      "rename-book"
    );
    return LongOpenBookResultSchema.parse(updated);
  }

  async getWorkspaceIndex(
    input: LongOpenBookInput
  ): Promise<LongWorkspaceIndexResult> {
    const opened = await this.openProject(input);
    return LongWorkspaceIndexResultSchema.parse({
      bookId: opened.book.id,
      workspaceIndex: opened.book.workspaceIndex,
      metadata: createLongBookMetadata(opened.book)
    });
  }

  async readDocument(
    input: LongReadDocumentInput
  ): Promise<LongReadDocumentResult> {
    const parsed = LongReadDocumentInputSchema.parse(input);
    const projectDirectory = await this.catalog.resolveProjectDirectory(
      parsed.bookId
    );
    const read = await this.store.readDocument(projectDirectory, {
      bookId: parsed.bookId,
      fileId: parsed.fileId,
      offset: parsed.offset,
      limit: parsed.maxCharacters
    });
    return LongReadDocumentResultSchema.parse({
      bookId: parsed.bookId,
      file: read.file,
      content: read.content,
      offset: read.offset,
      totalCharacters: read.totalCharacters,
      nextOffset: read.nextOffset
    });
  }

  async readAgentsMd(
    input: LongReadAgentsMdInput
  ): Promise<LongReadAgentsMdResult> {
    const parsed = LongReadAgentsMdInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const read = await this.store.readAgentsMd(opened.projectDirectory);
    return LongReadAgentsMdResultSchema.parse({
      bookId: parsed.bookId,
      content: read.content,
      truncated: read.truncated
    });
  }

  async writeAgentsMd(
    input: LongWriteAgentsMdInput
  ): Promise<LongWriteAgentsMdResult> {
    const parsed = LongWriteAgentsMdInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    await this.store.writeAgentsMd(
      opened.projectDirectory,
      parsed.content,
      parsed.expectedRevision
    );
    return LongWriteAgentsMdResultSchema.parse({
      bookId: parsed.bookId
    });
  }

  async search(input: LongSearchInput): Promise<LongSearchResult> {
    const parsed = LongSearchInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const query = parsed.query.normalize("NFC");
    const candidates = listLongWorkspaceFiles(
      opened.book.workspaceIndex
    ).filter(
      (candidate) => parsed.scope === "all" || candidate.root === parsed.scope
    );
    const cursorContext: SearchCursorContext = {
      bookId: parsed.bookId,
      query,
      scope: parsed.scope
    };
    const resume = parseSearchCursor(parsed.cursor, cursorContext, candidates);
    if (candidates.length === 0) {
      return LongSearchResultSchema.parse({
        bookId: parsed.bookId,
        query,
        scope: parsed.scope,
        hits: [],
        nextCursor: null
      });
    }
    const searched = await this.store.search(opened.projectDirectory, {
      query,
      fileIds: candidates.map(({ file }) => file.id),
      maxResults: parsed.limit,
      contextCharacters: Math.min(
        500,
        Math.ceil(parsed.maxSnippetCharacters / 2)
      ),
      ...(resume ? { resume } : {})
    });
    const descriptorById = new Map(
      candidates.map((candidate) => [candidate.file.id, candidate])
    );
    const nextCursor = searched.nextResume
      ? formatSearchCursor(searched.nextResume, cursorContext)
      : null;
    return LongSearchResultSchema.parse({
      bookId: parsed.bookId,
      query: searched.query,
      scope: parsed.scope,
      hits: searched.matches.map((match) => {
        const descriptor = descriptorById.get(match.fileId);
        if (!descriptor) {
          throw new Error("长篇搜索返回了未授权文件。");
        }
        return {
          fileId: match.fileId,
          path: match.path,
          root: descriptor.root,
          title: descriptor.title,
          start: match.offset,
          end: match.endOffset,
          snippet: match.preview.slice(0, parsed.maxSnippetCharacters)
        };
      }),
      nextCursor
    });
  }

  async writeDocument(
    input: LongWriteDocumentInput
  ): Promise<LongWriteDocumentResult> {
    const parsed = LongWriteDocumentInputSchema.parse(input);
    const projectDirectory = await this.catalog.resolveProjectDirectory(
      parsed.bookId
    );
    const written = await this.store.writeDocument(projectDirectory, {
      bookId: parsed.bookId,
      fileId: parsed.fileId,
      content: parsed.content,
      ...(parsed.expectedUpdatedAt
        ? { expectedUpdatedAt: parsed.expectedUpdatedAt }
        : {})
    });
    // Only rewrite the registry summary when navigation actually changed; pure
    // content edits leave navigation intact and catalog.list() self-heals
    // updatedAt from deepwrite.json via the warm project read cache.
    if (written.indexPatch.chapterBodyStatus !== undefined) {
      await this.updateCatalogSummaryBestEffort(
        parsed.bookId,
        written.summary,
        "write-document"
      );
    }
    return LongWriteDocumentResultSchema.parse({
      bookId: parsed.bookId,
      file: written.file,
      summary: written.summary,
      indexPatch: written.indexPatch
    });
  }

  async writeChapter(
    input: LongWriteChapterInput
  ): Promise<LongWriteChapterResult> {
    const parsed = LongWriteChapterInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const result = LongWriteChapterResultSchema.parse(
      await this.store.writeChapter(opened.projectDirectory, parsed)
    );
    await this.refreshCatalogSummaryBestEffort(
      opened.projectDirectory,
      parsed.bookId,
      "write-chapter"
    );
    return result;
  }

  async commitChapter(
    input: LongCommitChapterInput
  ): Promise<LongCommitChapterResult> {
    const parsed = LongCommitChapterInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const result = LongCommitChapterResultSchema.parse(
      await this.store.commitChapter(opened.projectDirectory, parsed)
    );
    await this.refreshCatalogSummaryBestEffort(
      opened.projectDirectory,
      parsed.bookId,
      "commit-chapter"
    );
    return result;
  }

  async deleteLedgerCommit(
    input: LongDeleteLedgerCommitInput
  ): Promise<LongDeleteLedgerCommitResult> {
    const parsed = LongDeleteLedgerCommitInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const result = LongDeleteLedgerCommitResultSchema.parse(
      await this.store.deleteLedgerCommit(opened.projectDirectory, {
        commitId: parsed.commitId
      })
    );
    await this.refreshCatalogSummaryBestEffort(
      opened.projectDirectory,
      parsed.bookId,
      "delete-ledger-commit"
    );
    return result;
  }

  async previewOperations(
    input: LongPreviewOperationsInput
  ): Promise<LongPreviewOperationsResult> {
    const parsed = LongPreviewOperationsInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    return LongPreviewOperationsResultSchema.parse({
      bookId: parsed.bookId,
      preview: await this.store.previewWorkspaceOperations(
        opened.projectDirectory,
        parsed.batch
      )
    });
  }

  async applyOperations(
    input: LongApplyOperationsInput
  ): Promise<LongApplyOperationsResult> {
    const parsed = LongApplyOperationsInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const applied = await this.store.applyWorkspaceOperations(
      opened.projectDirectory,
      {
        batch: parsed.batch,
        ...(parsed.versionOrigin
          ? { versionOrigin: parsed.versionOrigin }
          : {}),
        ...(parsed.trashRestorePointId
          ? { trashRestorePointId: parsed.trashRestorePointId }
          : {}),
        ...(parsed.captureRestorePoint ? { captureRestorePoint: true } : {})
      }
    );
    await this.updateCatalogSummaryBestEffort(
      parsed.bookId,
      applied.summary,
      "apply-operations"
    );
    return LongApplyOperationsResultSchema.parse({
      bookId: parsed.bookId,
      operationResult: applied.operationResult,
      summary: applied.summary,
      ...(applied.restorePoint ? { restorePoint: applied.restorePoint } : {})
    });
  }

  async restoreOperations(
    input: LongRestoreOperationsInput
  ): Promise<LongRestoreOperationsResult> {
    const parsed = LongRestoreOperationsInputSchema.parse(input);
    const opened = await this.openProject(parsed);
    const restored = await this.store.restoreWorkspaceOperations(
      opened.projectDirectory,
      parsed.restorePointId
    );
    await this.updateCatalogSummaryBestEffort(
      parsed.bookId,
      restored.summary,
      "apply-operations"
    );
    return LongRestoreOperationsResultSchema.parse({
      bookId: parsed.bookId,
      ...restored
    });
  }

  async unregister(input: LongRemoveBookInput): Promise<LongRemoveBookResult> {
    const parsed = LongRemoveBookInputSchema.parse(input);
    return LongRemoveBookResultSchema.parse(
      await this.catalog.unregister(parsed.bookId)
    );
  }

  async delete(input: LongRemoveBookInput): Promise<LongRemoveBookResult> {
    const parsed = LongRemoveBookInputSchema.parse(input);
    return LongRemoveBookResultSchema.parse(
      await this.catalog.delete(parsed.bookId)
    );
  }

  resolveProjectDirectory(bookId: string): Promise<string> {
    return this.catalog.resolveProjectDirectory(bookId);
  }

  getDiagnostics(): readonly LongWorkspaceServiceDiagnostic[] {
    return this.diagnostics.map((diagnostic) => ({ ...diagnostic }));
  }

  private async openProject(input: {
    bookId: string;
  }): Promise<OpenLongProject> {
    return await this.catalog.open(input.bookId);
  }

  private async updateCatalogSummaryBestEffort(
    bookId: string,
    summary: LongBookSummary,
    operation: LongWorkspaceServiceDiagnostic["operation"]
  ): Promise<void> {
    try {
      await this.catalog.updateSummary(bookId, summary);
    } catch (error: unknown) {
      this.recordCatalogDiagnostic(bookId, operation, error);
    }
  }

  private async refreshCatalogSummaryBestEffort(
    projectDirectory: string,
    bookId: string,
    operation: LongWorkspaceServiceDiagnostic["operation"]
  ): Promise<void> {
    try {
      const opened = await this.store.openBook(projectDirectory);
      await this.catalog.updateSummary(opened.book.id, opened.summary);
    } catch (error: unknown) {
      this.recordCatalogDiagnostic(bookId, operation, error);
    }
  }

  private recordCatalogDiagnostic(
    bookId: string,
    operation: LongWorkspaceServiceDiagnostic["operation"],
    error: unknown
  ): void {
    const diagnostic: LongWorkspaceServiceDiagnostic = {
      code: "catalog-summary-cache-update-failed",
      bookId,
      operation,
      message:
        error instanceof Error ? error.message : "长篇项目摘要缓存更新失败。",
      occurredAt: this.now()
    };
    this.diagnostics.push(diagnostic);
    if (this.diagnostics.length > 100) this.diagnostics.shift();
    try {
      this.onDiagnostic?.({ ...diagnostic });
    } catch {
      // Diagnostics must never turn a completed authoritative store mutation
      // into an operation failure.
    }
  }
}

function parseOpenResult(opened: OpenLongProject): LongOpenBookResult {
  return LongOpenBookResultSchema.parse({
    book: opened.book,
    summary: opened.summary
  });
}

function normalizeCreateInput(
  input: CreateLongBookInput
): StoreCreateLongBookInput {
  const linkedMaterialIdsByKind = {
    character: [...(input.linkedMaterialIdsByKind?.character ?? [])],
    gimmick: [...(input.linkedMaterialIdsByKind?.gimmick ?? [])],
    plot: [...(input.linkedMaterialIdsByKind?.plot ?? [])],
    draft: [...(input.linkedMaterialIdsByKind?.draft ?? [])],
    other: [...(input.linkedMaterialIdsByKind?.other ?? [])]
  };
  const linkedSkillIdsByKind = {
    general: [...(input.linkedSkillIdsByKind?.general ?? [])],
    plot: [...(input.linkedSkillIdsByKind?.plot ?? [])],
    style: [...(input.linkedSkillIdsByKind?.style ?? [])],
    other: [...(input.linkedSkillIdsByKind?.other ?? [])]
  };
  const linkedMaterialEntries = canonicalizeResourceEntryBindings(
    flattenMaterialIdsByKind(linkedMaterialIdsByKind),
    input.linkedMaterialEntries
  );
  const linkedSkillEntries = canonicalizeResourceEntryBindings(
    flattenSkillIdsByKind(linkedSkillIdsByKind),
    input.linkedSkillEntries
  );
  return {
    title: input.title,
    genre: input.genre,
    linkedMaterialIdsByKind,
    linkedSkillIdsByKind,
    ...withOptionalResourceEntryBindings(
      linkedMaterialEntries,
      linkedSkillEntries
    )
  };
}

interface SearchCursorContext {
  bookId: string;
  query: string;
  scope: LongSearchInput["scope"];
}

function invalidSearchCursor(): never {
  throw new Error("长篇搜索游标无效或已失效，请重新搜索。");
}

function parseSearchCursor(
  value: string | undefined,
  context: SearchCursorContext,
  candidates: readonly LongIndexedFile[]
): LongProjectSearchResume | undefined {
  if (value === undefined) return undefined;
  const [, fileIndex, characterOffset] = value.split(".").map(Number);
  const fileId = candidates[fileIndex!]?.file.id;
  if (fileId === undefined) invalidSearchCursor();
  const resume = {
    fileIndex: fileIndex!,
    fileId,
    characterOffset: characterOffset!
  };
  if (formatSearchCursor(resume, context) !== value) invalidSearchCursor();
  return resume;
}

/**
 * Models retype this value, so it stays short. The checksum binds it to the
 * search it came from and catches a mistyped character.
 */
function formatSearchCursor(
  { fileIndex, fileId, characterOffset }: LongProjectSearchResume,
  { bookId, query, scope }: SearchCursorContext
): string {
  const checksum = createHash("sha256")
    .update(
      JSON.stringify([
        bookId,
        query,
        scope,
        fileIndex,
        fileId,
        characterOffset
      ]),
      "utf8"
    )
    .digest("hex")
    .slice(0, 8);
  return `v2.${fileIndex}.${characterOffset}.${checksum}`;
}

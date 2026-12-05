import {
  AntigravityMappedWorkInputSchema,
  AntigravityWritebackInputSchema,
  OfficialAgentCoreWritebackResultSchema,
  createShortWorkspaceContentRevision,
  type AntigravityMappingChange,
  type AntigravityWritebackResult,
  type OfficialAgentCoreWritebackResult,
  type OfficialAgentDirtyFile,
  type OfficialAgentMappingSource
} from "@deepwrite/contracts";
import { sha256Hex } from "@deepwrite/shared/node";
import {
  FolderCatalogConflictError,
  type FolderCatalogStore
} from "./folder-catalog-store";
import { mappedLibraryContent } from "./antigravity-mapping";
import {
  bindsLibrary,
  lineCounts,
  readSource,
  skillSourceContent,
  type RelatedBook
} from "./antigravity-writeback";

type CatalogRead = Pick<FolderCatalogStore, "indexSnapshot" | "readDocument">;
type CatalogWrite = Pick<
  FolderCatalogStore,
  "indexSnapshot" | "readDocument" | "saveLibraryEntry"
>;

interface TrackedSource {
  path: string;
  kind: "material" | "skill";
  sha256: string;
  content: string;
  libraryId: string;
  entryId: string;
  libraryTitle?: string;
  title?: string;
  baseRevision: string;
}

interface WorkWritebackState {
  sources: Map<string, TrackedSource>;
  dirtyFiles: Map<string, OfficialAgentDirtyFile>;
}

function hasWritebackBase(
  entry: TrackedSource,
  dirty: OfficialAgentDirtyFile,
  source: Awaited<ReturnType<typeof readSource>>
): source is NonNullable<typeof source> {
  return (
    source !== undefined &&
    dirty.baseSha256 === entry.sha256 &&
    source.document.revision === entry.baseRevision &&
    sha256Hex(
      mappedLibraryContent(
        entry.kind,
        entry.path,
        source.entry.title,
        source.document.content
      )
    ) === entry.sha256
  );
}

function isTrackedSource(
  source: OfficialAgentMappingSource
): source is OfficialAgentMappingSource & {
  kind: "material" | "skill";
  libraryId: string;
  entryId: string;
  baseRevision: string;
} {
  return (
    (source.kind === "material" || source.kind === "skill") &&
    Boolean(source.libraryId) &&
    Boolean(source.entryId) &&
    Boolean(source.baseRevision)
  );
}

export class OfficialAgentWritebackStore {
  private readonly works = new Map<string, WorkWritebackState>();

  private getOrCreateWorkState(workId: string): WorkWritebackState {
    let state = this.works.get(workId);
    if (!state) {
      state = {
        sources: new Map<string, TrackedSource>(),
        dirtyFiles: new Map<string, OfficialAgentDirtyFile>()
      };
      this.works.set(workId, state);
    }
    return state;
  }

  recordSources(workId: string, sources: OfficialAgentMappingSource[]): void {
    const state = this.getOrCreateWorkState(workId);
    const nextSources = new Map<string, TrackedSource>();
    for (const source of sources) {
      if (!isTrackedSource(source)) continue;
      const existing = state.sources.get(source.path);
      const dirty = state.dirtyFiles.get(source.path);
      const keepExisting =
        existing !== undefined &&
        dirty !== undefined &&
        !(
          dirty.baseSha256 === source.sha256 &&
          existing.sha256 !== dirty.baseSha256
        );
      if (keepExisting) {
        nextSources.set(source.path, existing);
      } else {
        nextSources.set(source.path, {
          path: source.path,
          kind: source.kind,
          sha256: source.sha256,
          content: source.content,
          libraryId: source.libraryId,
          entryId: source.entryId,
          ...(source.libraryTitle !== undefined
            ? { libraryTitle: source.libraryTitle }
            : {}),
          ...(source.title !== undefined ? { title: source.title } : {}),
          baseRevision: source.baseRevision
        });
      }
    }
    // Preserve baseline metadata for pending dirty files whose library binding was removed.
    for (const [path, existing] of state.sources) {
      if (!nextSources.has(path) && state.dirtyFiles.has(path)) {
        nextSources.set(path, existing);
      }
    }
    state.sources = nextSources;
  }

  recordDirtyFiles(workId: string, dirtyFiles: OfficialAgentDirtyFile[]): void {
    const state = this.getOrCreateWorkState(workId);
    const nextDirty = new Map<string, OfficialAgentDirtyFile>();
    for (const file of dirtyFiles) {
      nextDirty.set(file.path, file);
    }
    state.dirtyFiles = nextDirty;
  }

  async listChanges(
    workId: string,
    catalog: CatalogRead,
    otherBooks: () => Promise<RelatedBook[]> = () => Promise.resolve([])
  ): Promise<AntigravityMappingChange[]> {
    AntigravityMappedWorkInputSchema.parse({ workId });
    const state = this.works.get(workId);
    if (!state || state.dirtyFiles.size === 0) return [];
    const index = await catalog.indexSnapshot();
    const changes: AntigravityMappingChange[] = [];
    let allBooks: RelatedBook[] | undefined;
    for (const entry of state.sources.values()) {
      const dirty = state.dirtyFiles.get(entry.path);
      if (!dirty || sha256Hex(dirty.content) === entry.sha256) continue;
      const source = await readSource(index, catalog, entry);
      allBooks ??= [...index.books, ...(await otherBooks())];
      changes.push({
        path: entry.path,
        libraryId: entry.libraryId,
        libraryTitle:
          source?.library.title ?? entry.libraryTitle ?? entry.libraryId,
        entryId: entry.entryId,
        title: source?.entry.title ?? entry.title ?? entry.entryId,
        ...lineCounts(entry.content, dirty.content),
        conflict: !hasWritebackBase(entry, dirty, source),
        readOnly: source?.library.isBuiltin === true,
        sharedWorks: allBooks
          .filter(
            (book) =>
              book.id !== workId &&
              bindsLibrary(book, entry.kind, entry.libraryId)
          )
          .map(({ title }) => title)
      });
    }
    return changes;
  }

  async applyWriteback(
    input: unknown,
    catalog: CatalogWrite
  ): Promise<OfficialAgentCoreWritebackResult> {
    const { workId, entries } = AntigravityWritebackInputSchema.parse(input);
    const state = this.works.get(workId);
    const results: AntigravityWritebackResult = [];
    const ackEntries: OfficialAgentCoreWritebackResult["ackEntries"] = [];
    const discardPaths: OfficialAgentCoreWritebackResult["discardPaths"] = [];
    if (!state) {
      return OfficialAgentCoreWritebackResultSchema.parse({
        results: entries.map(({ path }) => ({ path, status: "unchanged" })),
        ackEntries,
        discardPaths
      });
    }
    for (const { path, action } of entries) {
      const entry = state.sources.get(path);
      const dirty = state.dirtyFiles.get(path);
      if (!entry || !dirty || sha256Hex(dirty.content) === entry.sha256) {
        results.push({ path, status: "unchanged" });
        continue;
      }
      const source = await readSource(
        await catalog.indexSnapshot(),
        catalog,
        entry
      );
      if (action === "apply") {
        if (!hasWritebackBase(entry, dirty, source)) {
          results.push({ path, status: "conflict" });
          continue;
        }
        if (source.library.isBuiltin) {
          results.push({ path, status: "read_only" });
          continue;
        }
        const content =
          entry.kind === "skill"
            ? skillSourceContent(
                source.document.content,
                dirty.content,
                entry.content
              )
            : dirty.content;
        try {
          await catalog.saveLibraryEntry({
            domain: entry.kind,
            libraryId: entry.libraryId,
            entryId: entry.entryId,
            baseProjectRevision: source.document.projectRevision,
            baseRevision: entry.baseRevision,
            content
          });
        } catch (error) {
          if (!(error instanceof FolderCatalogConflictError)) throw error;
          results.push({ path, status: "conflict" });
          continue;
        }
        const baseRevision = createShortWorkspaceContentRevision(content);
        const title = source.entry.title ?? entry.title ?? entry.entryId;
        const nextMappedContent = mappedLibraryContent(
          entry.kind,
          path,
          title,
          content
        );
        const sha256 = sha256Hex(nextMappedContent);
        state.sources.set(path, {
          ...entry,
          libraryTitle: source.library.title,
          title,
          baseRevision,
          content: nextMappedContent,
          sha256
        });
        state.dirtyFiles.delete(path);
        ackEntries.push({ path, sha256 });
        results.push({ path, status: "applied", libraryId: entry.libraryId });
        continue;
      }
      if (source) {
        const title = source.entry.title ?? entry.title ?? entry.entryId;
        const nextMappedContent = mappedLibraryContent(
          entry.kind,
          path,
          title,
          source.document.content
        );
        const sha256 = sha256Hex(nextMappedContent);
        state.sources.set(path, {
          ...entry,
          libraryTitle: source.library.title,
          title,
          baseRevision: source.document.revision,
          content: nextMappedContent,
          sha256
        });
      } else {
        state.sources.delete(path);
      }
      state.dirtyFiles.delete(path);
      discardPaths.push(path);
      results.push({ path, status: "discarded" });
    }
    return OfficialAgentCoreWritebackResultSchema.parse({
      results,
      ackEntries,
      discardPaths
    });
  }
}

export function createOfficialAgentWritebackStore(): OfficialAgentWritebackStore {
  return new OfficialAgentWritebackStore();
}

export const officialAgentWritebackStore = createOfficialAgentWritebackStore();

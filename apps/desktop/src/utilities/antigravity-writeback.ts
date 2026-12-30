import { realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  AntigravityMappedWorkInputSchema,
  AntigravityWritebackInputSchema,
  LongBookIdSchema,
  createShortWorkspaceContentRevision,
  readSkillMarkdownMetadata,
  type AntigravityMappingChange,
  type AntigravityWritebackResult,
  type CatalogIndexBook,
  type CatalogIndexSnapshot,
  type LongBookSummary,
  type LocalCopyEdit,
  type MysteryBookSummary
} from "@deepwrite/contracts";
import { buildMyersOperations } from "@deepwrite/shared";
import { sha256Hex, writeFileAtomic } from "@deepwrite/shared/node";
import {
  FolderCatalogConflictError,
  type FolderCatalogStore
} from "./folder-catalog-store";
import {
  SKILL_HEADER,
  inspectMappingPath,
  mappedLibraryContent,
  mappingLocation,
  readMappedFile,
  readMappingBase,
  readMappingFiles,
  resolveAntigravityWorkspaceRoot,
  writeMappingBase,
  writeMappingFiles,
  type ManifestEntry
} from "./antigravity-mapping";
import type { LongWorkspaceService } from "./long-workspace-service";
import type { MysteryWorkspaceService } from "./mystery-store";
import {
  findBookFolder,
  isMappedCopyPath,
  mappedCopySource
} from "./work-mapping-layout";

type Catalog = Pick<
  FolderCatalogStore,
  "indexSnapshot" | "readDocument" | "saveLibraryEntry"
>;
type LongWorks = Pick<LongWorkspaceService, "resolveProjectDirectory">;
type MysteryWorks = Pick<MysteryWorkspaceService, "open">;
export type RelatedBook =
  CatalogIndexBook | LongBookSummary | MysteryBookSummary;
type Copy = ManifestEntry & {
  kind: "material" | "skill";
  baseRevision: string;
  libraryId: string;
  entryId: string;
};

const mappingQueues = new Map<string, Promise<unknown>>();
export function queueAntigravityMapping<T>(
  workId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = mappingQueues.get(workId) ?? Promise.resolve();
  const result = previous.catch(() => undefined).then(operation);
  mappingQueues.set(workId, result);
  return result.finally(() => {
    if (mappingQueues.get(workId) === result) mappingQueues.delete(workId);
  });
}

export function isLibraryCopy(entry: ManifestEntry): entry is Copy {
  if (entry.kind === "fixed") return false;
  if (
    !isMappedCopyPath(entry.kind, entry.path) ||
    !entry.libraryId ||
    !entry.entryId ||
    !entry.baseRevision
  )
    throw new Error("Invalid Antigravity library copy.");
  return true;
}

async function openMapping(
  profile: string,
  workId: string,
  catalog: Catalog,
  long: LongWorks,
  mystery?: MysteryWorks
) {
  AntigravityMappedWorkInputSchema.parse({ workId });
  const index = await catalog.indexSnapshot();
  let mysteryBook:
    Awaited<ReturnType<MysteryWorkspaceService["open"]>>["book"] | undefined;
  let folderTitle: string | undefined;
  if (LongBookIdSchema.safeParse(workId).success) {
    await long.resolveProjectDirectory(workId);
  } else {
    const catalogBook = index.books.find((book) => book.id === workId);
    if (catalogBook) {
      if (
        catalogBook.bookType !== "short" &&
        catalogBook.bookType !== "script" &&
        catalogBook.bookType !== "wemedia" &&
        catalogBook.bookType !== "academic"
      ) {
        throw new Error(
          "Antigravity requires an existing short, script, WeMedia, academic, or mystery work."
        );
      }
      folderTitle = catalogBook.title;
    } else if (mystery) {
      try {
        mysteryBook = (await mystery.open({ bookId: workId })).book;
        folderTitle = mysteryBook.title;
      } catch {
        throw new Error(
          "Antigravity requires an existing short, script, WeMedia, academic, or mystery work."
        );
      }
    } else {
      throw new Error(
        "Antigravity requires an existing short, script, WeMedia, academic, or mystery work."
      );
    }
  }
  const profileRoot = await realpath(profile);
  const workspaceRoot = await resolveAntigravityWorkspaceRoot(profileRoot, {
    create: false
  });
  const works = join(workspaceRoot, "works");
  const folder = (await inspectMappingPath(works))?.isDirectory()
    ? await findBookFolder(works, workId, folderTitle)
    : undefined;
  const cwd = join(works, folder ?? "");
  const manifestPath = folder
    ? await mappingLocation(cwd, ".deepwrite/manifest.json", false)
    : undefined;
  return {
    index,
    mysteryBook,
    cwd,
    manifestPath,
    files: manifestPath ? await readMappingFiles(manifestPath, workId) : []
  };
}

async function readCopy(cwd: string, entry: Copy) {
  const path = await mappingLocation(cwd, entry.path, false);
  const content = path ? await readMappedFile(path) : undefined;
  if (!path || !content || sha256Hex(content) === entry.sha256)
    return undefined;
  return { path, content: content.toString("utf8") };
}

export async function readSource(
  index: CatalogIndexSnapshot,
  catalog: Pick<FolderCatalogStore, "readDocument">,
  copy: Pick<Copy, "kind" | "libraryId" | "entryId">
) {
  const library = (
    copy.kind === "material" ? index.materials : index.skills
  ).find(({ id }) => id === copy.libraryId);
  const entry = library?.entries.find(({ id }) => id === copy.entryId);
  if (!library || !entry) return undefined;
  const document = await catalog.readDocument({
    target: "document",
    projectId: library.id,
    documentId: entry.id
  });
  if (
    document.target !== "document" ||
    document.projectId !== library.id ||
    document.documentId !== entry.id
  )
    return undefined;
  return { library, entry, document };
}

export function bindsLibrary(
  book:
    | RelatedBook
    | Pick<
        Awaited<ReturnType<LongWorkspaceService["open"]>>["book"],
        "linkedMaterialIdsByKind" | "linkedSkillIdsByKind"
      >
    | Pick<
        Awaited<ReturnType<MysteryWorkspaceService["open"]>>["book"],
        "linkedMaterialIds" | "linkedSkillIds"
      >,
  kind: Copy["kind"],
  id: string
) {
  if ("linkedMaterialIds" in book)
    return (
      kind === "material" ? book.linkedMaterialIds : book.linkedSkillIds
    ).includes(id);
  return Object.values(
    kind === "material"
      ? book.linkedMaterialIdsByKind
      : book.linkedSkillIdsByKind
  )
    .flat()
    .includes(id);
}

export function lineCounts(base: string, copy: string) {
  const lines = (text: string) =>
    text.match(/[^\n\r]*(?:\r\n|\r|\n)|[^\n\r]+$/gu) ?? [];
  const before = lines(base);
  const after = lines(copy);
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (
    start < beforeEnd &&
    start < afterEnd &&
    before[beforeEnd - 1] === after[afterEnd - 1]
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  const operations = buildMyersOperations(
    before.slice(start, beforeEnd),
    after.slice(start, afterEnd)
  );
  if (!operations)
    return { additions: afterEnd - start, deletions: beforeEnd - start };
  let additions = 0;
  let deletions = 0;
  for (const { type } of operations) {
    if (type === "addition") additions += 1;
    if (type === "deletion") deletions += 1;
  }
  return { additions, deletions };
}

export async function antigravityMappingChanges(
  profile: string,
  workId: string,
  catalog: Catalog,
  long: LongWorks,
  otherBooks: () => Promise<RelatedBook[]> = () => Promise.resolve([]),
  mystery?: MysteryWorks
): Promise<AntigravityMappingChange[]> {
  const { index, cwd, manifestPath, files } = await openMapping(
    profile,
    workId,
    catalog,
    long,
    mystery
  );
  if (!manifestPath) return [];
  const changes: AntigravityMappingChange[] = [];
  let allBooks: RelatedBook[] | undefined;
  for (const entry of files.filter(isLibraryCopy)) {
    const copy = await readCopy(cwd, entry);
    if (!copy) continue;
    const source = await readSource(index, catalog, entry);
    const baseline =
      (await readMappingBase(manifestPath, entry.sha256)) ??
      (source
        ? mappedLibraryContent(
            entry.kind,
            entry.path,
            source.entry.title,
            source.document.content
          )
        : "");
    allBooks ??= [...index.books, ...(await otherBooks())];
    const origin = mappedCopySource(entry.path);
    changes.push({
      path: entry.path,
      ...(origin ? { source: origin } : {}),
      libraryId: entry.libraryId,
      libraryTitle:
        source?.library.title ?? entry.libraryTitle ?? entry.libraryId,
      entryId: entry.entryId,
      title: source?.entry.title ?? entry.title ?? entry.entryId,
      ...lineCounts(baseline, copy.content),
      conflict: source?.document.revision !== entry.baseRevision,
      ...(source ? {} : { removed: true }),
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

export function skillSourceContent(
  source: string,
  copy: string,
  previousCopy: string
) {
  const header = SKILL_HEADER.exec(source)?.[0] ?? "";
  const description = readSkillMarkdownMetadata(copy).description;
  const previousDescription =
    readSkillMarkdownMetadata(previousCopy).description;
  let nextHeader = header;
  if (description && description !== previousDescription) {
    let value = description;
    try {
      const parsed: unknown = JSON.parse(description);
      if (typeof parsed === "string" && !/[\r\n]/u.test(parsed)) value = parsed;
    } catch {
      // Native frontmatter can use an unquoted description.
    }
    nextHeader = header.replace(
      /^description\s*:[^\r\n]*/mu,
      () => `description: ${value}`
    );
  }
  return `${nextHeader}${copy.replace(SKILL_HEADER, "")}`;
}

/** Only the virtual copy changes. Existing writeback retains the original baseline. */
export async function editBoundLocalCopy(
  profile: string,
  edit: LocalCopyEdit,
  catalog: Catalog,
  long: LongWorks & Pick<LongWorkspaceService, "open">,
  mystery?: MysteryWorks
) {
  const { workId, path, previous, content } = edit;
  const { index, mysteryBook, cwd, files } = await openMapping(
    profile,
    workId,
    catalog,
    long,
    mystery
  );
  const entry = files.find((item) => item.path === path);
  const book = LongBookIdSchema.safeParse(workId).success
    ? (await long.open({ bookId: workId })).book
    : (mysteryBook ?? index.books.find((item) => item.id === workId));
  if (
    !book ||
    !entry ||
    !isLibraryCopy(entry) ||
    !bindsLibrary(book, entry.kind, entry.libraryId)
  )
    throw new Error("Unbound mapped copy.");
  const source = await readSource(index, catalog, entry);
  if (!source || source.library.isBuiltin) throw new Error("Read-only copy.");
  const target = await mappingLocation(cwd, path, false);
  const current = target ? await readMappedFile(target) : undefined;
  if (!target || !current || sha256Hex(current) !== previous || !content.trim())
    throw new Error("Copy changed during this turn.");
  const next =
    entry.kind === "skill"
      ? (SKILL_HEADER.exec(current.toString("utf8"))?.[0] ?? "") +
        content.replace(SKILL_HEADER, "")
      : content;
  await writeFileAtomic(target, next);
  return { updated: true };
}

export async function applyAntigravityMappingWriteback(
  profile: string,
  input: unknown,
  catalog: Catalog,
  long: LongWorks,
  mystery?: MysteryWorks
): Promise<AntigravityWritebackResult> {
  const { workId, entries } = AntigravityWritebackInputSchema.parse(input);
  const {
    cwd,
    manifestPath,
    files: initialFiles
  } = await openMapping(profile, workId, catalog, long, mystery);
  let files = initialFiles;
  const copies = new Map(
    files.filter(isLibraryCopy).map((entry) => [entry.path, entry])
  );
  const results: AntigravityWritebackResult = [];
  if (!manifestPath)
    return entries.map(({ path }) => ({ path, status: "unchanged" }));
  for (const { path, action } of entries) {
    const entry = copies.get(path);
    const copy = entry ? await readCopy(cwd, entry) : undefined;
    if (!copy || !entry) {
      results.push({ path, status: "unchanged" });
      continue;
    }
    const source = await readSource(
      await catalog.indexSnapshot(),
      catalog,
      entry
    );
    let baseRevision = source?.document.revision;
    let content = source?.document.content;
    if (action !== "discard") {
      if (
        !source ||
        (action === "apply" && baseRevision !== entry.baseRevision)
      ) {
        results.push({ path, status: "conflict" });
        continue;
      }
      if (source.library.isBuiltin) {
        results.push({ path, status: "read_only" });
        continue;
      }
      if (entry.kind === "skill") {
        const previous =
          (await readMappingBase(manifestPath, entry.sha256)) ??
          mappedLibraryContent(
            entry.kind,
            path,
            source.entry.title,
            source.document.content
          );
        content = skillSourceContent(
          source.document.content,
          copy.content,
          previous
        );
      } else content = copy.content;
      try {
        await catalog.saveLibraryEntry({
          domain: entry.kind,
          libraryId: entry.libraryId,
          entryId: entry.entryId,
          baseProjectRevision: source.document.projectRevision,
          baseRevision: source.document.revision,
          content
        });
      } catch (error) {
        if (!(error instanceof FolderCatalogConflictError)) throw error;
        results.push({ path, status: "conflict" });
        continue;
      }
      baseRevision = createShortWorkspaceContentRevision(content);
    }
    const previousFiles = files;
    if (content === undefined || baseRevision === undefined) {
      await unlink(copy.path);
      files = previousFiles.filter((file) => file.path !== path);
    } else {
      const title = source?.entry.title ?? entry.title ?? entry.entryId;
      const nextCopy = mappedLibraryContent(entry.kind, path, title, content);
      const sha256 = sha256Hex(nextCopy);
      await writeMappingBase(manifestPath, sha256, nextCopy);
      if (nextCopy !== copy.content) await writeFileAtomic(copy.path, nextCopy);
      files = previousFiles.map((file) =>
        file.path === path ? { ...entry, title, baseRevision, sha256 } : file
      );
    }
    await writeMappingFiles(manifestPath, workId, files, previousFiles);
    results.push(
      action !== "discard"
        ? { path, status: "applied", libraryId: entry.libraryId }
        : { path, status: "discarded" }
    );
  }
  return results;
}

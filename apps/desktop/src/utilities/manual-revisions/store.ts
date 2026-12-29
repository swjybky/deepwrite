import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, utimes } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { z } from "zod";
import {
  ActiveManualRevisionSessionSchema,
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_EXPERIENCE_FILE_NAME,
  MANUAL_REVISION_EXPERIENCE_PATH,
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_SCHEMA_VERSION,
  ManualRevisionInputs,
  ManualRevisionRecordIdSchema,
  ManualRevisionRecordSchema,
  ManualRevisionRecordSummarySchema,
  adoptManualRevisionRecord,
  manualRevisionTargetKey,
  isSupportedManualRevisionTarget,
  type BookImageBookRef,
  type ManualRevisionInput,
  type ManualRevisionResult,
  type ManualRevisionRecord,
  type ManualRevisionExperienceDocument,
  type ManualRevisionsApi,
  type ManualRevisionRecordSummary
} from "@deepwrite/contracts";
import {
  computeManualRevisionStats,
  nowIso,
  parseManualRevisionMarkdown,
  serializeManualRevisionMarkdown
} from "@deepwrite/shared";
import { isNodeError, sha256Hex } from "@deepwrite/shared/node";
import {
  fileInfo,
  projectRoot,
  readOptional,
  recordFile,
  removeFile,
  revisionDirectory,
  writeAtomic
} from "./io";
import { fromPublicRecord, toPublicRecord } from "./public-records";

const compress = promisify(gzip),
  decompress = promisify(gunzip);
const activeSchema = z.record(z.string(), ActiveManualRevisionSessionSchema);
const cacheSchema = z.record(
  z.string(),
  z.strictObject({
    mtimeMs: z.number(),
    size: z.number(),
    summary: ManualRevisionRecordSummarySchema
  })
);
const snapshotSchema = z.strictObject({
  beforeText: z.string(),
  afterText: z.string()
});
/** What a record from another book must have before it can be adopted. */
const foreignRecordSchema = z.looseObject({
  id: ManualRevisionRecordIdSchema,
  targetKey: z.string(),
  documentTitle: z.string()
});
type Book = ManualRevisionInput<"readExperience">;
type Cache = z.infer<typeof cacheSchema>;

export class ManualRevisionError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

function contentVersionOf(record: ManualRevisionRecord): string {
  return sha256Hex(
    JSON.stringify({
      title: record.title,
      overallNote: record.overallNote,
      analysisLinks: record.analysisLinks,
      changes: record.changes
    })
  ).slice(0, 16);
}

function summaryOf(record: ManualRevisionRecord): ManualRevisionRecordSummary {
  const {
    schemaVersion: _,
    beforeSha256: _before,
    afterSha256: _after,
    changes: _changes,
    fullTextAvailable: _available,
    beforeText: _b,
    afterText: _a,
    ...summary
  } = record;
  return { ...summary, contentVersion: contentVersionOf(record) };
}

async function loadActive(root: string) {
  const path = join(await revisionDirectory(root, "local"), "active.json");
  const bytes = await readOptional(path);
  return bytes ? activeSchema.parse(JSON.parse(bytes.toString("utf8"))) : {};
}
async function saveActive(root: string, active: z.infer<typeof activeSchema>) {
  await writeAtomic(
    join(await revisionDirectory(root, "local", true), "active.json"),
    JSON.stringify(active)
  );
}

async function loadRecord(directory: string, book: Book, id: string) {
  const bytes = await readOptional(join(directory, id + ".md"));
  if (!bytes)
    throw new ManualRevisionError(
      "manual_revisions.not_found",
      "找不到这条修改记录。"
    );
  const record = ManualRevisionRecordSchema.parse(
    parseManualRevisionMarkdown(bytes.toString("utf8"))
  );
  if (
    record.id !== id ||
    record.bookId !== book.bookId ||
    record.workspace !== book.workspace ||
    record.beforeText !== undefined ||
    record.afterText !== undefined
  )
    throw new Error("Invalid revision metadata.");
  return record;
}

async function loadCache(root: string): Promise<Cache> {
  const bytes = await readOptional(
    join(await revisionDirectory(root, "local"), "index-cache.json")
  );
  if (!bytes) return {};
  try {
    return cacheSchema.safeParse(JSON.parse(bytes.toString("utf8"))).data ?? {};
  } catch {
    return {};
  }
}

async function recordIds(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error) => {
      if (isNodeError(error, "ENOENT")) return [];
      throw error;
    }
  );
  return entries
    .filter((entry) => entry.isFile() && recordFile.test(entry.name))
    .map((entry) => entry.name.slice(0, -3));
}

async function indexRecords(
  root: string,
  book: Book,
  options?: string | { refreshId?: string; forceRebuild?: boolean }
) {
  const refreshId = typeof options === "string" ? options : options?.refreshId;
  const forceRebuild =
    typeof options === "object" && options?.forceRebuild === true;
  const directory = await revisionDirectory(root, "formal");
  const cache = forceRebuild ? {} : await loadCache(root);
  const next: Cache = {};
  let changed = forceRebuild;
  for (const id of await recordIds(directory)) {
    const info = await fileInfo(join(directory, id + ".md"));
    if (!info) continue;
    const prior = cache[id];
    const { size, mtimeMs } = info;
    if (
      !forceRebuild &&
      id !== refreshId &&
      prior &&
      prior.size === size &&
      prior.mtimeMs === mtimeMs &&
      prior.summary.id === id &&
      prior.summary.bookId === book.bookId &&
      prior.summary.workspace === book.workspace &&
      Boolean(prior.summary.contentVersion)
    ) {
      next[id] = prior;
    } else {
      next[id] = {
        size,
        mtimeMs,
        summary: summaryOf(await loadRecord(directory, book, id))
      };
      changed = true;
    }
  }
  if (changed || Object.keys(cache).length !== Object.keys(next).length) {
    await writeAtomic(
      join(await revisionDirectory(root, "local", true), "index-cache.json"),
      JSON.stringify(next)
    );
  }
  return Object.values(next)
    .map((entry) => entry.summary)
    .sort(
      (a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id)
    );
}

async function experience(
  root: string,
  { workspace, bookId }: Book
): Promise<ManualRevisionExperienceDocument> {
  const path = join(
    await revisionDirectory(root, "formal"),
    MANUAL_REVISION_EXPERIENCE_FILE_NAME
  );
  const bytes = await readOptional(path);
  const updatedAt = (await fileInfo(path))?.mtime.toISOString();
  return {
    workspace,
    bookId,
    fileName: MANUAL_REVISION_EXPERIENCE_PATH,
    exists: !!bytes,
    content: bytes?.toString("utf8") ?? "",
    updatedAt
  };
}

export class ManualRevisionStore implements Omit<
  ManualRevisionsApi,
  "pickShareFiles"
> {
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(
    private readonly resolveProject: (
      book: BookImageBookRef
    ) => Promise<string>,
    private readonly fsOps?: {
      rename?: (from: string, to: string) => Promise<void>;
    }
  ) {}

  private async queued<T>(
    input: Book | ManualRevisionInput<"getActive">,
    task: (root: string, book: Book) => Promise<T>
  ) {
    const { workspace } = input;
    if (
      "target" in input &&
      (!isSupportedManualRevisionTarget(input.target) ||
        !ManualRevisionInputs.getActive.safeParse({
          workspace,
          target: input.target
        }).success)
    )
      throw new ManualRevisionError(
        "MANUAL_REVISION_UNSUPPORTED_TARGET",
        "当前文档不支持手搓修改记录。"
      );
    const bookId = "target" in input ? input.target.bookId : input.bookId;
    const root = await projectRoot(
      await this.resolveProject({ projectType: workspace, projectId: bookId })
    );
    const previous = this.queues.get(root) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => task(root, { workspace, bookId }));
    this.queues.set(root, current);
    try {
      return await current;
    } finally {
      if (this.queues.get(root) === current) this.queues.delete(root);
    }
  }

  getActive(input: ManualRevisionInput<"getActive">) {
    return this.queued(input, async (root) => {
      const active = await loadActive(root);
      const key = manualRevisionTargetKey(input.target);
      return {
        current: active[key] ?? null,
        otherActiveInBook: Object.values(active)
          .filter((s) => s.targetKey !== key)
          .map(({ targetKey, target, documentTitle, startedAt }) => ({
            targetKey,
            target,
            documentTitle,
            startedAt
          }))
      };
    });
  }

  start(input: ManualRevisionInput<"start">) {
    return this.queued(input, async (root) => {
      const { target, documentTitle, baselineText, resetBaseline } =
        ManualRevisionInputs.start.parse(input);
      const targetKey = manualRevisionTargetKey(target);
      const active = await loadActive(root);
      if (active[targetKey] && !resetBaseline) return active[targetKey];
      const now = nowIso();
      const session = {
        target,
        targetKey,
        documentTitle,
        baselineText,
        baselineSha256: sha256Hex(baselineText),
        startedAt: now,
        updatedAt: now
      };
      active[targetKey] = session;
      await saveActive(root, active);
      return session;
    });
  }

  discard(input: ManualRevisionInput<"discard">) {
    return this.queued(input, async (root) => {
      const active = await loadActive(root);
      const key = manualRevisionTargetKey(input.target);
      if (!active[key]) return { discarded: false };
      delete active[key];
      await saveActive(root, active);
      return { discarded: true };
    });
  }

  save(input: ManualRevisionInput<"save">) {
    return this.queued(input, async (root, book) => {
      const { beforeText, afterText, target, changes, ...meta } =
        ManualRevisionInputs.save.parse(input);
      if (
        (await indexRecords(root, book)).length >=
        MANUAL_REVISION_MAX_RECORDS_PER_BOOK
      )
        throw new ManualRevisionError(
          "manual_revisions.limit_reached",
          "本书的手搓修改记录已达上限，请先删除旧记录。"
        );
      const targetKey = manualRevisionTargetKey(target);
      const active = await loadActive(root);
      const savedAt = nowIso();
      const id = `mr_${savedAt.slice(0, 19).replace(/[-:]/gu, "")}_${randomUUID().slice(0, 8)}`;
      const record = ManualRevisionRecordSchema.parse({
        ...meta,
        ...book,
        id,
        target,
        targetKey,
        changes,
        schemaVersion: MANUAL_REVISION_SCHEMA_VERSION,
        fileName: `${MANUAL_REVISION_DIRECTORY_NAME}/${id}.md`,
        startedAt: active[targetKey]?.startedAt ?? savedAt,
        savedAt,
        beforeSha256: sha256Hex(beforeText),
        afterSha256: sha256Hex(afterText),
        stats: computeManualRevisionStats(changes),
        analysisLinks: [],
        fullTextAvailable: false
      });
      const path = join(
        await revisionDirectory(root, "formal", true),
        id + ".md"
      );
      const snapshot = join(
        await revisionDirectory(root, "snapshots", true),
        id + ".json.gz"
      );
      await writeAtomic(
        snapshot,
        await compress(JSON.stringify({ beforeText, afterText }))
      );
      try {
        await writeAtomic(path, serializeManualRevisionMarkdown(record));
      } catch (error) {
        await removeFile(snapshot);
        throw error;
      }
      if (active[targetKey]) {
        delete active[targetKey];
        await saveActive(root, active);
      }
      await indexRecords(root, book, id);
      return summaryOf(record);
    });
  }

  list(input: ManualRevisionInput<"list">) {
    return this.queued(input, async (root, book) => {
      const records = await indexRecords(root, book);
      return input.targetKey
        ? records.filter((record) => record.targetKey === input.targetKey)
        : records;
    });
  }

  read(input: ManualRevisionInput<"read">) {
    return this.queued(input, async (root, book) => {
      const { recordId, includeFullText } =
        ManualRevisionInputs.read.parse(input);
      const record = await loadRecord(
        await revisionDirectory(root, "formal"),
        book,
        recordId
      );
      const path = join(
        await revisionDirectory(root, "snapshots"),
        recordId + ".json.gz"
      );
      if (!(await fileInfo(path))) return record;
      if (!includeFullText) return { ...record, fullTextAvailable: true };
      const bytes = await readOptional(path);
      if (!bytes) return record;
      const snapshot = snapshotSchema.parse(
        JSON.parse((await decompress(bytes)).toString("utf8"))
      );
      if (
        sha256Hex(snapshot.beforeText) !== record.beforeSha256 ||
        sha256Hex(snapshot.afterText) !== record.afterSha256
      )
        return record;
      return { ...record, ...snapshot, fullTextAvailable: true };
    });
  }

  updateMeta(input: ManualRevisionInput<"updateMeta">) {
    return this.queued(input, async (root, book) => {
      const { recordId, title, overallNote, changesPatch, appendAnalysisLink } =
        ManualRevisionInputs.updateMeta.parse(input);
      const directory = await revisionDirectory(root, "formal");
      const record = await loadRecord(directory, book, recordId);
      if (title !== undefined) record.title = title;
      if (overallNote !== undefined) record.overallNote = overallNote;
      const byId = new Map(record.changes.map((change) => [change.id, change]));
      for (const patch of changesPatch ?? []) {
        const change = byId.get(patch.id);
        if (!change)
          throw new ManualRevisionError(
            "manual_revisions.change_not_found",
            "找不到这处改动。"
          );
        change.reason = patch.reason ?? change.reason;
        change.included = patch.included ?? change.included;
      }
      record.stats = computeManualRevisionStats(record.changes);
      if (
        appendAnalysisLink &&
        !record.analysisLinks.some(
          (link) =>
            link.sessionId === appendAnalysisLink.sessionId &&
            link.analyzedAt === appendAnalysisLink.analyzedAt
        )
      )
        record.analysisLinks.push(appendAnalysisLink);
      await writeAtomic(
        join(directory, recordId + ".md"),
        serializeManualRevisionMarkdown(record)
      );
      await indexRecords(root, book, recordId);
      return summaryOf(record);
    });
  }

  delete(input: ManualRevisionInput<"delete">) {
    return this.queued(input, async (root, book) => {
      const { recordId } = ManualRevisionInputs.delete.parse(input);
      const snapshot = join(
        await revisionDirectory(root, "snapshots"),
        recordId + ".json.gz"
      );
      const deleted = await removeFile(
        join(await revisionDirectory(root, "formal"), recordId + ".md")
      );
      await removeFile(snapshot);
      await indexRecords(root, book);
      return { deleted };
    });
  }

  clear(input: ManualRevisionInput<"clear">) {
    return this.queued(input, async (root, book) => {
      const {
        recordIds: selectedIds,
        clearAllRecords,
        clearExperience
      } = ManualRevisionInputs.clear.parse(input);
      const formalDir = await revisionDirectory(root, "formal");
      const snapshotsDir = await revisionDirectory(root, "snapshots");
      const targetIds = clearAllRecords
        ? await recordIds(formalDir)
        : [...new Set(selectedIds ?? [])];
      const deletedRecordIds: string[] = [];
      for (const id of targetIds) {
        const deleted = await removeFile(join(formalDir, id + ".md"));
        await removeFile(join(snapshotsDir, id + ".json.gz"));
        if (deleted) deletedRecordIds.push(id);
      }
      if (clearAllRecords || deletedRecordIds.length > 0) {
        await indexRecords(root, book, { forceRebuild: true });
      }
      const clearedExperience = clearExperience
        ? await removeFile(
            join(formalDir, MANUAL_REVISION_EXPERIENCE_FILE_NAME)
          )
        : false;
      return {
        deletedRecordIds,
        deletedRecords: deletedRecordIds.length,
        clearedExperience
      };
    });
  }

  readExperience(input: ManualRevisionInput<"readExperience">) {
    return this.queued(input, experience);
  }

  writeExperience(input: ManualRevisionInput<"writeExperience">) {
    return this.queued(input, async (root, book) => {
      const path = join(
        await revisionDirectory(root, "formal", true),
        MANUAL_REVISION_EXPERIENCE_FILE_NAME
      );
      const before = (await experience(root, book)).updatedAt;
      if (
        input.expectedUpdatedAt !== undefined &&
        (before ?? null) !== input.expectedUpdatedAt
      )
        throw new ManualRevisionError(
          "manual_revisions.experience_conflict",
          "本书沉淀经验已在提案后被修改，未覆盖新内容。"
        );
      await writeAtomic(path, input.content);
      const written = await experience(root, book);
      // updatedAt is the version token; two writes in one millisecond must
      // still yield different versions.
      if (before && written.updatedAt === before) {
        const bumped = new Date(Date.parse(before) + 1);
        await utimes(path, bumped, bumped);
        return experience(root, book);
      }
      return written;
    });
  }

  async summarizeBooks(input: ManualRevisionInput<"summarizeBooks">) {
    const { books } = ManualRevisionInputs.summarizeBooks.parse(input);
    const summaries = await Promise.all(
      books.map((source) =>
        this.queued(source, async (root, book) => ({
          ...book,
          experienceCharacters: (await experience(root, book)).content.trim()
            .length,
          recordCount: (
            await recordIds(await revisionDirectory(root, "formal"))
          ).length
        })).catch(() => null)
      )
    );
    return summaries.filter((summary) => summary !== null);
  }

  /** Records leave the book already marked with their source title. */
  exportRecords(input: ManualRevisionInput<"exportRecords">) {
    return this.queued(input, async (root, book) => {
      const { recordIds: wanted, sourceTitle } =
        ManualRevisionInputs.exportRecords.parse(input);
      const directory = await revisionDirectory(root, "formal");
      const result: ManualRevisionResult<"exportRecords"> = {
        records: [],
        invalid: 0
      };
      for (const id of wanted ?? (await recordIds(directory)).sort()) {
        try {
          const record = await loadRecord(directory, book, id);
          result.records.push({
            id,
            text: serializeManualRevisionMarkdown(
              adoptManualRevisionRecord(record, book, sourceTitle)
            )
          });
        } catch {
          result.invalid += 1;
        }
      }
      return result;
    });
  }

  publicRecords(input: ManualRevisionInput<"publicRecords">) {
    return this.queued(input, async (root, book) => {
      const directory = await revisionDirectory(root, "formal");
      const records: ManualRevisionResult<"publicRecords">["records"] = [];
      let invalid = 0;
      for (const id of await recordIds(directory)) {
        try {
          const record = toPublicRecord(await loadRecord(directory, book, id));
          if (record) records.push(record);
        } catch {
          invalid += 1;
        }
      }
      records.sort(
        (a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id)
      );
      return { records, invalid };
    });
  }

  async importRecords(input: ManualRevisionInput<"importRecords">) {
    const {
      source,
      sourceTitle: title,
      replace,
      ...targetBook
    } = ManualRevisionInputs.importRecords.parse(input);
    const rawItems =
      source.kind === "batch"
        ? source.sources
        : [{ sourceTitle: title, source }];
    // Read all book sources before queueing on the target: two books sharing
    // with each other at the same time must not wait for one another.
    const prepared = await Promise.all(
      rawItems.map(async (item) => {
        // A published name may quote a book. Nested marks keep it in one piece.
        const itemTitle =
          item.source.kind === "published"
            ? item.sourceTitle.replaceAll("《", "〈").replaceAll("》", "〉")
            : item.sourceTitle;
        if (item.source.kind === "book") {
          const exported = await this.exportRecords({
            workspace: item.source.workspace,
            bookId: item.source.bookId,
            sourceTitle: itemTitle,
            ...(item.source.recordIds
              ? { recordIds: item.source.recordIds }
              : {})
          });
          return {
            kind: "texts" as const,
            sourceTitle: itemTitle,
            invalid: exported.invalid,
            candidates: exported.records.map(
              ({ text }) =>
                () =>
                  parseManualRevisionMarkdown(text)
            )
          };
        }
        if (item.source.kind === "native") {
          return {
            kind: "native" as const,
            sourceTitle: itemTitle,
            invalid: 0,
            candidates: item.source.records.map((record) => () => record)
          };
        }
        if (item.source.kind === "published") {
          return {
            kind: "published" as const,
            sourceTitle: itemTitle,
            invalid: 0,
            candidates: item.source.records.map(
              (record) => () => fromPublicRecord(record)
            )
          };
        }
        return {
          kind: "texts" as const,
          sourceTitle: itemTitle,
          invalid: 0,
          candidates: item.source.texts.map(
            (text) => () => parseManualRevisionMarkdown(text)
          )
        };
      })
    );
    return this.queued(targetBook, async (root, book) => {
      const directory = await revisionDirectory(root, "formal", true);
      const existingIds = await recordIds(directory);
      const known = new Set(replace ? [] : existingIds);
      const existing = replace ? 0 : known.size;
      let invalid = prepared.reduce((sum, item) => sum + item.invalid, 0);
      let skipped = 0;
      const incoming: ManualRevisionRecord[] = [];
      for (const item of prepared) {
        for (const readRecord of item.candidates) {
          try {
            if (item.kind === "native") {
              const validated = ManualRevisionRecordSchema.parse(readRecord());
              if (
                validated.workspace !== book.workspace ||
                validated.bookId !== book.bookId
              )
                throw new Error("Mismatched native revision target.");
              if (known.has(validated.id)) {
                skipped += 1;
                continue;
              }
              known.add(validated.id);
              incoming.push(validated);
            } else {
              const record = foreignRecordSchema.parse(readRecord());
              const adopted = ManualRevisionRecordSchema.parse(
                adoptManualRevisionRecord(record, book, item.sourceTitle)
              );
              if (known.has(adopted.id)) {
                skipped += 1;
                continue;
              }
              known.add(adopted.id);
              incoming.push(adopted);
            }
          } catch {
            invalid += 1;
          }
        }
      }
      if (replace) {
        if (invalid > 0) {
          throw new ManualRevisionError(
            "manual_revisions.replace_invalid",
            "导入来源中存在无法解析的记录，已中止覆盖并保留原有历史记录。"
          );
        }
        if (incoming.length === 0) {
          throw new ManualRevisionError(
            "manual_revisions.replace_empty",
            "没有可导入的有效记录，已中止覆盖并保留原有历史记录。"
          );
        }
      }
      if (
        incoming.length &&
        existing + incoming.length > MANUAL_REVISION_MAX_RECORDS_PER_BOOK
      )
        throw new ManualRevisionError(
          "manual_revisions.limit_reached",
          "本书的手搓修改记录已达上限，请先删除旧记录。"
        );
      if (incoming.length === 0) {
        return { added: 0, skipped, invalid };
      }

      const localDir = await revisionDirectory(root, "local", true);
      const stageRoot = join(localDir, `.replace-${randomUUID()}`);
      const stageIncomingFormal = join(stageRoot, "incoming-formal");
      const stageIncomingSnapshots = join(stageRoot, "incoming-snapshots");
      const stageBackupFormal = join(stageRoot, "backup-formal");
      const stageBackupSnapshots = join(stageRoot, "backup-snapshots");
      const moveFile = this.fsOps?.rename ?? rename;
      const stagedRecords: Array<{
        id: string;
        stagedMd: string;
        stagedSnapshot?: string;
      }> = [];

      await mkdir(stageIncomingFormal, { recursive: true, mode: 0o700 });
      await mkdir(stageIncomingSnapshots, { recursive: true, mode: 0o700 });
      if (replace) {
        await mkdir(stageBackupFormal, { recursive: true, mode: 0o700 });
        await mkdir(stageBackupSnapshots, { recursive: true, mode: 0o700 });
      }

      try {
        for (const record of incoming) {
          const {
            beforeText,
            afterText,
            fullTextAvailable: _f,
            ...diskRecord
          } = record;
          let stagedSnapshot: string | undefined;
          if (beforeText !== undefined && afterText !== undefined) {
            stagedSnapshot = join(
              stageIncomingSnapshots,
              record.id + ".json.gz"
            );
            await writeAtomic(
              stagedSnapshot,
              await compress(JSON.stringify({ beforeText, afterText }))
            );
          }
          const stagedMd = join(stageIncomingFormal, record.id + ".md");
          await writeAtomic(
            stagedMd,
            serializeManualRevisionMarkdown(diskRecord)
          );
          stagedRecords.push({
            id: record.id,
            stagedMd,
            ...(stagedSnapshot ? { stagedSnapshot } : {})
          });
        }

        const hasIncomingSnapshots = stagedRecords.some(
          (item) => item.stagedSnapshot !== undefined
        );
        const snapshotsDir = hasIncomingSnapshots
          ? await revisionDirectory(root, "snapshots", true)
          : await revisionDirectory(root, "snapshots");
        const movedBackups: Array<{ from: string; to: string }> = [];
        const committedTargets: string[] = [];

        try {
          if (replace) {
            for (const id of existingIds) {
              const existingMd = join(directory, id + ".md");
              if (await fileInfo(existingMd)) {
                const backupMd = join(stageBackupFormal, id + ".md");
                await moveFile(existingMd, backupMd);
                movedBackups.push({ from: existingMd, to: backupMd });
              }
              const existingSnapshot = join(snapshotsDir, id + ".json.gz");
              if (await fileInfo(existingSnapshot)) {
                const backupSnapshot = join(
                  stageBackupSnapshots,
                  id + ".json.gz"
                );
                await moveFile(existingSnapshot, backupSnapshot);
                movedBackups.push({
                  from: existingSnapshot,
                  to: backupSnapshot
                });
              }
            }
          }
          for (const item of stagedRecords) {
            if (item.stagedSnapshot) {
              const targetSnapshot = join(snapshotsDir, item.id + ".json.gz");
              await moveFile(item.stagedSnapshot, targetSnapshot);
              committedTargets.push(targetSnapshot);
            }
            const targetMd = join(directory, item.id + ".md");
            await moveFile(item.stagedMd, targetMd);
            committedTargets.push(targetMd);
          }
        } catch (error) {
          for (const targetPath of [...committedTargets].reverse()) {
            await removeFile(targetPath).catch(() => undefined);
          }
          for (const { from, to } of [...movedBackups].reverse()) {
            await rename(to, from);
          }
          await indexRecords(root, book, { forceRebuild: true }).catch(
            () => undefined
          );
          throw error;
        }
      } finally {
        await rm(stageRoot, { recursive: true, force: true }).catch(
          () => undefined
        );
      }

      await indexRecords(root, book, { forceRebuild: Boolean(replace) });
      return { added: incoming.length, skipped, invalid };
    });
  }
}

import { randomUUID } from "node:crypto";
import {
  MANUAL_REVISION_CONTEXT_LIMIT,
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_SCHEMA_VERSION,
  ManualRevisionRecordSchema,
  ManualRevisionResults,
  isSupportedManualRevisionTarget,
  manualRevisionTargetKey,
  mysteryDocumentTargetKey,
  type DocumentVersionTarget,
  type ManualRevisionChange,
  type ManualRevisionRecord,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts";
import {
  ExternalDeleteManualRevisionsResultSchema,
  ExternalGetManualRevisionsResultSchema,
  ExternalImportManualRevisionsResultSchema,
  ExternalWriteManualExperienceResultSchema,
  type ExternalDeleteManualRevisionsInput,
  type ExternalDeleteManualRevisionsResult,
  type ExternalGetManualRevisionsInput,
  type ExternalGetManualRevisionsResult,
  type ExternalImportManualRevisionsInput,
  type ExternalImportManualRevisionsResult,
  type ExternalMutationResult,
  type ExternalRunManualRevisionOptimizeInput,
  type ExternalTrashRecord,
  type ExternalWriteManualExperienceInput,
  type ExternalWriteManualExperienceResult
} from "@deepwrite/contracts/external-control";
import {
  appendManualRevisionExperience,
  computeManualRevisionChanges,
  computeManualRevisionStats,
  nowIso,
  serializeManualRevisionMarkdown,
  splitManualRevisionShareFile
} from "@deepwrite/shared";
import { sha256Hex } from "@deepwrite/shared/node";
import { readCore, type CoreRequest } from "./core-client";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import { runAgent } from "./run-tools";
import { getWork, parseMysteryDocumentTargetKey } from "./work-read-tools";

type WorkDetail = Awaited<ReturnType<typeof getWork>>;
type StructuredRecordInput = NonNullable<
  NonNullable<ExternalImportManualRevisionsInput["payload"]>["records"]
>[number];

function sharedTargetForBook(
  workspace: ManualRevisionWorkspace,
  bookId: string,
  recordId: string
): DocumentVersionTarget {
  const documentId = `shared-${recordId}`;
  if (workspace === "long")
    return { workspace, bookId, fileId: `file_${documentId}` };
  if (workspace === "mystery") {
    const target = { kind: "truth_doc", docId: documentId } as const;
    return {
      workspace,
      bookId,
      target,
      targetKey: mysteryDocumentTargetKey(target)
    };
  }
  return { workspace: "catalog", bookId, documentId };
}

function buildTargetFromDocument(
  workspace: ManualRevisionWorkspace,
  bookId: string,
  documentId: string
): DocumentVersionTarget | null {
  let candidate: DocumentVersionTarget;
  if (workspace === "long") {
    candidate = { workspace: "long", bookId, fileId: documentId };
  } else if (workspace === "mystery") {
    try {
      const target = parseMysteryDocumentTargetKey(documentId);
      candidate = {
        workspace: "mystery",
        bookId,
        target,
        targetKey: mysteryDocumentTargetKey(target)
      };
    } catch {
      return null;
    }
  } else {
    candidate = { workspace: "catalog", bookId, documentId };
  }
  return isSupportedManualRevisionTarget(candidate) ? candidate : null;
}

function resolveSectionTarget(
  work: WorkDetail,
  section: string | undefined,
  recordId: string,
  fallbackTitle: string
): {
  target: DocumentVersionTarget;
  documentTitle: string;
  documentPath: string[];
} {
  const normalized = section?.trim();
  if (normalized) {
    const lower = normalized.toLocaleLowerCase();
    const matched =
      work.documents.find((doc) => doc.id === normalized) ??
      work.documents.find((doc) => doc.title === normalized) ??
      work.documents.find((doc) =>
        doc.title.toLocaleLowerCase().includes(lower)
      );
    if (matched) {
      const target = buildTargetFromDocument(work.type, work.id, matched.id);
      if (target) {
        return {
          target,
          documentTitle: matched.title,
          documentPath: [matched.group, matched.title]
        };
      }
    }
  }
  const target = sharedTargetForBook(work.type, work.id, recordId);
  const documentTitle = normalized || fallbackTitle;
  return {
    target,
    documentTitle,
    documentPath: [documentTitle]
  };
}

function trimContext(text: string, preceding: boolean): string {
  const cleaned = text.trim();
  if (cleaned.length <= MANUAL_REVISION_CONTEXT_LIMIT) return cleaned;
  const limit = MANUAL_REVISION_CONTEXT_LIMIT - 1;
  return preceding
    ? "…" + cleaned.slice(-limit).replace(/^[\uDC00-\uDFFF]/u, "")
    : cleaned.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "") + "…";
}

function lineNumberAt(text: string, needle: string): number {
  if (!needle) return 0;
  const normalized = text.replace(/\r\n?/gu, "\n");
  const idx = normalized.indexOf(needle.replace(/\r\n?/gu, "\n"));
  if (idx < 0) return 0;
  return normalized.slice(0, idx).split("\n").length;
}

function extractContextAround(
  fullText: string | undefined,
  needle: string
): { contextBefore: string; contextAfter: string } {
  if (!fullText || !needle) return { contextBefore: "", contextAfter: "" };
  const normalized = fullText.replace(/\r\n?/gu, "\n");
  const target = needle.replace(/\r\n?/gu, "\n");
  const idx = normalized.indexOf(target);
  if (idx < 0) return { contextBefore: "", contextAfter: "" };
  const beforeSlice = normalized.slice(0, idx);
  const afterSlice = normalized.slice(idx + target.length);
  const beforeParagraph = beforeSlice
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  const afterParagraph = afterSlice
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter(Boolean)[0];
  return {
    contextBefore: trimContext(beforeParagraph ?? "", true),
    contextAfter: trimContext(afterParagraph ?? "", false)
  };
}

function buildChangesFromStructured(item: StructuredRecordInput): {
  changes: ManualRevisionChange[];
  effectiveBeforeText: string;
  effectiveAfterText: string;
  hasFullSnapshot: boolean;
} {
  const hasBothTexts =
    item.beforeText !== undefined && item.afterText !== undefined;
  if (!item.changes || item.changes.length === 0) {
    if (!hasBothTexts) {
      throw new ExternalControlError(
        "external.invalid_input",
        `记录「${item.title}」必须提供 changes，或同时提供 beforeText 与 afterText。`
      );
    }
    const diffed = computeManualRevisionChanges(
      item.beforeText!,
      item.afterText!
    );
    if (diffed.length === 0) {
      throw new ExternalControlError(
        "external.invalid_input",
        `记录「${item.title}」的 beforeText 与 afterText 没有可记录的文本差异。`
      );
    }
    return {
      changes: diffed,
      effectiveBeforeText: item.beforeText!,
      effectiveAfterText: item.afterText!,
      hasFullSnapshot: true
    };
  }

  const effectiveBeforeText =
    item.beforeText ??
    item.changes
      .map((change) => change.before)
      .filter(Boolean)
      .join("\n\n");
  const effectiveAfterText =
    item.afterText ??
    item.changes
      .map((change) => change.after)
      .filter(Boolean)
      .join("\n\n");

  const changes: ManualRevisionChange[] = item.changes.map((change, index) => {
    const before = change.before;
    const after = change.after;
    if (!before && !after) {
      throw new ExternalControlError(
        "external.invalid_input",
        `记录「${item.title}」的第 ${index + 1} 条改动 before 与 after 不能同时为空。`
      );
    }
    const kind: ManualRevisionChange["kind"] = !before
      ? "insert"
      : !after
        ? "delete"
        : "replace";
    const beforeStart =
      kind === "insert"
        ? 0
        : (item.beforeText ? lineNumberAt(item.beforeText, before) : 0) ||
          index + 1;
    const afterStart =
      kind === "delete"
        ? 0
        : (item.afterText ? lineNumberAt(item.afterText, after) : 0) ||
          index + 1;
    const anchorText = kind === "delete" ? item.beforeText : item.afterText;
    const anchorNeedle = kind === "delete" ? before : after;
    const { contextBefore, contextAfter } = extractContextAround(
      anchorText,
      anchorNeedle
    );
    return {
      id: `chg_${String(index + 1).padStart(2, "0")}`,
      kind,
      before,
      after,
      beforeStart,
      afterStart,
      contextBefore,
      contextAfter,
      reason: change.reason ?? "",
      included: true,
      possibleNoise: false,
      coarse: false
    };
  });

  return {
    changes,
    effectiveBeforeText,
    effectiveAfterText,
    hasFullSnapshot: hasBothTexts
  };
}

function buildNativeRecordFromStructured(
  work: WorkDetail,
  item: StructuredRecordInput,
  savedAt: string
): ManualRevisionRecord {
  const id = `mr_${savedAt.slice(0, 19).replace(/[-:]/gu, "")}_${randomUUID().slice(0, 8)}`;
  const { target, documentTitle, documentPath } = resolveSectionTarget(
    work,
    item.section,
    id,
    item.title
  );
  const { changes, effectiveBeforeText, effectiveAfterText, hasFullSnapshot } =
    buildChangesFromStructured(item);
  return ManualRevisionRecordSchema.parse({
    schemaVersion: MANUAL_REVISION_SCHEMA_VERSION,
    workspace: work.type,
    bookId: work.id,
    id,
    fileName: `${MANUAL_REVISION_DIRECTORY_NAME}/${id}.md`,
    targetKey: manualRevisionTargetKey(target),
    target,
    documentTitle,
    documentPath,
    title: item.title.trim(),
    overallNote: item.summary ?? "",
    startedAt: savedAt,
    savedAt,
    beforeSha256: sha256Hex(effectiveBeforeText),
    afterSha256: sha256Hex(effectiveAfterText),
    stats: computeManualRevisionStats(changes),
    analysisLinks: [],
    changes,
    fullTextAvailable: false,
    ...(hasFullSnapshot
      ? { beforeText: effectiveBeforeText, afterText: effectiveAfterText }
      : {})
  });
}

async function readAllRawRecords(
  core: CoreRequest,
  book: { workspace: ManualRevisionWorkspace; bookId: string },
  ids?: readonly string[]
): Promise<string[]> {
  const summaries = await readCore(
    core,
    "manualRevisions.list",
    book,
    ManualRevisionResults.list
  );
  const wanted = ids ? new Set(ids) : null;
  const targets = wanted
    ? summaries.filter((summary) => wanted.has(summary.id))
    : summaries;
  const raw: string[] = [];
  for (const summary of targets) {
    try {
      const record = await readCore(
        core,
        "manualRevisions.read",
        { ...book, recordId: summary.id, includeFullText: false },
        ManualRevisionResults.read
      );
      const {
        beforeText: _b,
        afterText: _a,
        fullTextAvailable: _f,
        ...diskRecord
      } = record;
      raw.push(serializeManualRevisionMarkdown(diskRecord));
    } catch {
      // Ignore unreadable individual records while backing up the rest.
    }
  }
  return raw;
}

async function backupManualRevisionsToTrash(
  context: MutationContext,
  work: WorkDetail,
  options: {
    recordIds?: readonly string[];
    includeAllRecords?: boolean;
    includeExperience?: boolean;
  }
): Promise<string | undefined> {
  const book = { workspace: work.type, bookId: work.id };
  const records = options.includeAllRecords
    ? await readAllRawRecords(context.core, book)
    : options.recordIds?.length
      ? await readAllRawRecords(context.core, book, options.recordIds)
      : [];
  const experienceDoc = options.includeExperience
    ? await readCore(
        context.core,
        "manualRevisions.readExperience",
        book,
        ManualRevisionResults.readExperience
      )
    : null;
  const experience = experienceDoc?.exists ? experienceDoc.content : null;
  if (records.length === 0 && experience === null) return undefined;
  const saved = await context.trash.save({
    kind: "manual_revisions",
    title: `${work.title} · 手搓修改记录与经验`,
    workId: work.id,
    workspace: work.type,
    experience,
    records,
    client: context.client.name
  });
  return saved.id;
}

export async function getManualRevisions(
  core: CoreRequest,
  input: ExternalGetManualRevisionsInput
): Promise<ExternalGetManualRevisionsResult> {
  const work = await getWork(core, { workId: input.workId });
  const book = { workspace: work.type, bookId: work.id };
  const includeExperience = input.includeExperience !== false;
  const includeRecords = input.includeRecords === true;
  const [summaries, experienceDoc] = await Promise.all([
    readCore(core, "manualRevisions.list", book, ManualRevisionResults.list),
    includeExperience
      ? readCore(
          core,
          "manualRevisions.readExperience",
          book,
          ManualRevisionResults.readExperience
        )
      : Promise.resolve(undefined)
  ]);
  const records = includeRecords
    ? await Promise.all(
        summaries.map((summary) =>
          readCore(
            core,
            "manualRevisions.read",
            { ...book, recordId: summary.id, includeFullText: false },
            ManualRevisionResults.read
          )
        )
      )
    : summaries;
  return ExternalGetManualRevisionsResultSchema.parse({
    workId: work.id,
    workspace: work.type,
    ...(experienceDoc
      ? {
          experience: {
            exists: experienceDoc.exists,
            content: experienceDoc.content,
            revision: experienceDoc.updatedAt ?? null,
            updatedAt: experienceDoc.updatedAt ?? null
          }
        }
      : {}),
    recordCount: summaries.length,
    records
  });
}

export async function writeManualExperience(
  context: MutationContext,
  input: ExternalWriteManualExperienceInput
): Promise<ExternalWriteManualExperienceResult> {
  assertNoActiveRun(context, [input.workId]);
  const work = await getWork(context.core, { workId: input.workId });
  const written = await runCommand(
    context,
    "manualRevisions.writeExperience",
    {
      workspace: work.type,
      bookId: work.id,
      content: input.content,
      ...(input.baseRevision !== undefined
        ? { expectedUpdatedAt: input.baseRevision }
        : {})
    },
    ManualRevisionResults.writeExperience
  );
  context.broadcastChange({
    domain: "manual_revisions",
    resourceId: work.id
  });
  return ExternalWriteManualExperienceResultSchema.parse({
    workId: work.id,
    exists: written.exists,
    revision: written.updatedAt ?? null,
    updatedAt: written.updatedAt ?? null,
    characters: written.content.length
  });
}

export async function importManualRevisions(
  context: MutationContext,
  input: ExternalImportManualRevisionsInput
): Promise<ExternalImportManualRevisionsResult> {
  assertNoActiveRun(context, [input.workId]);
  if ((input.bundleMarkdown !== undefined) === (input.payload !== undefined)) {
    throw new ExternalControlError(
      "external.invalid_input",
      "import_manual_revisions 需要且只能提供 bundleMarkdown 或 payload 其中一个。"
    );
  }
  const work = await getWork(context.core, { workId: input.workId });
  const book = { workspace: work.type, bookId: work.id };
  const sourceTitle = input.sourceTitle?.trim() || work.title;

  let experienceInput: string | undefined;
  let recordSource:
    | { kind: "texts"; texts: string[] }
    | { kind: "native"; records: ManualRevisionRecord[] };

  if (input.bundleMarkdown !== undefined) {
    const parsed = splitManualRevisionShareFile(input.bundleMarkdown);
    if (!parsed.experience.trim() && parsed.records.length === 0) {
      throw new ExternalControlError(
        "external.invalid_input",
        "bundleMarkdown 为空，没有可导入的经验或手搓记录。"
      );
    }
    experienceInput = parsed.experience;
    recordSource = { kind: "texts", texts: parsed.records };
  } else {
    const payload = input.payload!;
    const rawRecords = payload.records ?? [];
    if (payload.experience === undefined && rawRecords.length === 0) {
      throw new ExternalControlError(
        "external.invalid_input",
        "payload 中必须至少提供 experience 或一条 records。"
      );
    }
    if (rawRecords.length > MANUAL_REVISION_MAX_RECORDS_PER_BOOK) {
      throw new ExternalControlError(
        "external.invalid_input",
        `单次导入记录数超过上限（${MANUAL_REVISION_MAX_RECORDS_PER_BOOK} 条）。`
      );
    }
    const baseNow = nowIso();
    const nativeRecords = rawRecords.map((item) =>
      buildNativeRecordFromStructured(work, item, baseNow)
    );
    experienceInput = payload.experience;
    recordSource = { kind: "native", records: nativeRecords };
  }

  const isReplace = input.mode === "replace";
  const shouldTouchExperience =
    experienceInput !== undefined &&
    (isReplace || experienceInput.trim().length > 0);
  const trashId = isReplace
    ? await backupManualRevisionsToTrash(context, work, {
        includeAllRecords: true,
        includeExperience: shouldTouchExperience
      })
    : undefined;

  let importResult = { added: 0, skipped: 0, invalid: 0 };
  const incomingCount =
    recordSource.kind === "texts"
      ? recordSource.texts.length
      : recordSource.records.length;

  if (incomingCount > 0 || isReplace) {
    importResult = await runCommand(
      context,
      "manualRevisions.importRecords",
      {
        ...book,
        sourceTitle,
        replace: isReplace,
        source: recordSource
      },
      ManualRevisionResults.importRecords
    );
  }

  let experienceUpdated = false;
  let experienceRevision: string | null = null;
  if (shouldTouchExperience && experienceInput !== undefined) {
    if (isReplace) {
      if (experienceInput.trim()) {
        const written = await runCommand(
          context,
          "manualRevisions.writeExperience",
          { ...book, content: experienceInput },
          ManualRevisionResults.writeExperience
        );
        experienceUpdated = true;
        experienceRevision = written.updatedAt ?? null;
      } else {
        const cleared = await runCommand(
          context,
          "manualRevisions.clear",
          { ...book, clearExperience: true },
          ManualRevisionResults.clear
        );
        experienceUpdated = cleared.clearedExperience;
      }
    } else {
      const current = await readCore(
        context.core,
        "manualRevisions.readExperience",
        book,
        ManualRevisionResults.readExperience
      );
      const next = current.exists
        ? appendManualRevisionExperience(
            current.content,
            experienceInput,
            `来自《${sourceTitle}》`
          )
        : experienceInput;
      if (next !== null) {
        const written = await runCommand(
          context,
          "manualRevisions.writeExperience",
          { ...book, content: next },
          ManualRevisionResults.writeExperience
        );
        experienceUpdated = true;
        experienceRevision = written.updatedAt ?? null;
      } else {
        experienceRevision = current.updatedAt ?? null;
      }
    }
  } else {
    const current = await readCore(
      context.core,
      "manualRevisions.readExperience",
      book,
      ManualRevisionResults.readExperience
    );
    experienceRevision = current.updatedAt ?? null;
  }

  const finalList = await readCore(
    context.core,
    "manualRevisions.list",
    book,
    ManualRevisionResults.list
  );
  context.broadcastChange({
    domain: "manual_revisions",
    resourceId: work.id
  });

  return ExternalImportManualRevisionsResultSchema.parse({
    workId: work.id,
    mode: input.mode,
    added: importResult.added,
    skipped: importResult.skipped,
    invalid: importResult.invalid,
    totalRecords: finalList.length,
    experienceUpdated,
    experienceRevision,
    ...(trashId ? { trashId } : {})
  });
}

export async function deleteManualRevisions(
  context: MutationContext,
  input: ExternalDeleteManualRevisionsInput
): Promise<ExternalDeleteManualRevisionsResult> {
  assertNoActiveRun(context, [input.workId]);
  if (
    !input.recordIds?.length &&
    !input.clearAllRecords &&
    !input.clearExperience
  ) {
    throw new ExternalControlError(
      "external.invalid_input",
      "delete_manual_revisions 需要至少指定 recordIds、clearAllRecords 或 clearExperience 之一。"
    );
  }
  const work = await getWork(context.core, { workId: input.workId });
  const book = { workspace: work.type, bookId: work.id };
  const trashId = await backupManualRevisionsToTrash(context, work, {
    ...(input.recordIds ? { recordIds: input.recordIds } : {}),
    includeAllRecords: input.clearAllRecords === true,
    includeExperience: input.clearExperience === true
  });
  const cleared = await runCommand(
    context,
    "manualRevisions.clear",
    {
      ...book,
      ...(input.recordIds ? { recordIds: input.recordIds } : {}),
      ...(input.clearAllRecords ? { clearAllRecords: true } : {}),
      ...(input.clearExperience ? { clearExperience: true } : {})
    },
    ManualRevisionResults.clear
  );
  context.broadcastChange({
    domain: "manual_revisions",
    resourceId: work.id
  });
  return ExternalDeleteManualRevisionsResultSchema.parse({
    workId: work.id,
    deletedRecordIds: cleared.deletedRecordIds,
    deletedRecords: cleared.deletedRecords,
    clearedExperience: cleared.clearedExperience,
    ...(trashId ? { trashId } : {})
  });
}

export async function restoreManualRevisionsTrash(
  context: MutationContext,
  record: Extract<ExternalTrashRecord, { kind: "manual_revisions" }>
): Promise<ExternalMutationResult> {
  const work = await getWork(context.core, { workId: record.workId });
  const book = { workspace: work.type, bookId: work.id };
  if (record.records.length > 0) {
    await runCommand(
      context,
      "manualRevisions.importRecords",
      {
        ...book,
        sourceTitle: work.title,
        replace: false,
        source: { kind: "texts", texts: record.records }
      },
      ManualRevisionResults.importRecords
    );
  }
  if (record.experience !== null) {
    await runCommand(
      context,
      "manualRevisions.writeExperience",
      { ...book, content: record.experience },
      ManualRevisionResults.writeExperience
    );
  }
  context.broadcastChange({
    domain: "manual_revisions",
    resourceId: work.id
  });
  return { id: work.id, title: record.title };
}

export async function runManualRevisionOptimize(
  context: MutationContext,
  input: ExternalRunManualRevisionOptimizeInput
) {
  const work = await getWork(context.core, { workId: input.workId });
  const docsById = new Map(work.documents.map((doc) => [doc.id, doc] as const));
  const uniqueIds = [...new Set(input.documentIds)];
  const missing = uniqueIds.filter((id) => !docsById.has(id));
  if (missing.length > 0) {
    throw new ExternalControlError(
      "external.not_found",
      `找不到指定的文档 ID：${missing.join("、")}。请先用 get_work 确认 documentId。`
    );
  }
  const book = { workspace: work.type, bookId: work.id };
  const [experienceDoc, summaries] = await Promise.all([
    readCore(
      context.core,
      "manualRevisions.readExperience",
      book,
      ManualRevisionResults.readExperience
    ),
    readCore(
      coreFrom(context),
      "manualRevisions.list",
      book,
      ManualRevisionResults.list
    )
  ]);
  if (!experienceDoc.content.trim() && summaries.length === 0) {
    throw new ExternalControlError(
      "external.invalid_input",
      "本书尚无沉淀经验或手搓修改记录，请先调用 write_manual_experience 或 import_manual_revisions。"
    );
  }
  const targetLines = uniqueIds.map((id, index) => {
    const doc = docsById.get(id)!;
    return `${index + 1}. ${doc.title}（documentId: ${doc.id}）`;
  });
  const message = [
    "/基于修改记录精修正文",
    `请严格基于本书的「本书沉淀经验」与手搓修改记录，按顺序精修以下 ${uniqueIds.length} 个指定章节/小节的正文：`,
    targetLines.join("\n"),
    ...(input.instruction ? [`补充要求：${input.instruction}`] : []),
    "请先读取本书沉淀经验与相关手搓修改记录，再逐一完整读取上述目标正文，提交最小必要的精修修改。不要修改未列出的章节，保持情节事实与人物关系不变。"
  ].join("\n\n");

  return runAgent(context, {
    workId: work.id,
    message,
    ...(input.sessionId
      ? { sessionId: input.sessionId }
      : { newConversation: input.newConversation ?? true }),
    ...(input.mode ? { mode: input.mode } : {})
  });
}

function coreFrom(context: MutationContext): CoreRequest {
  return context.core;
}

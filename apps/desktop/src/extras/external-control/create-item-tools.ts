import {
  CatalogDraftSectionSchema,
  CreativeBookSchema,
  LongApplyOperationsResultSchema,
  LongPreviewOperationsResultSchema,
  LongWorkspaceIndexResultSchema,
  SaveDocumentResultSchema,
  createShortWorkspaceContentRevision,
  type LongWorkspaceOperationBatch
} from "@deepwrite/contracts";
import type {
  ExternalCreateCatalogItemInput,
  ExternalCreateLongItemInput
} from "@deepwrite/contracts/external-control";
import {
  assertLongCreateMeta,
  buildLongCreate,
  normalizeLongCreateMeta,
  type LongCreateResult
} from "@deepwrite/pi-runtime-adapter/main";
import { randomUUID } from "node:crypto";
import { findCreativeBook } from "./catalog-structure-tools";
import { readCore } from "./core-client";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import { readCatalogIndex } from "./work-read-tools";
import { assertLongEditorSaved } from "./work-write-tools";

function invalidInput(error: unknown): ExternalControlError {
  return new ExternalControlError(
    "external.invalid_input",
    error instanceof Error ? error.message : String(error)
  );
}

export async function createLongItem(
  context: MutationContext,
  { workId, kind, meta, content = "" }: ExternalCreateLongItemInput
) {
  assertNoActiveRun(context, [workId]);
  await assertLongEditorSaved(context, workId);
  const { workspaceIndex } = await readCore(
    context.core,
    "long.getWorkspaceIndex",
    { bookId: workId },
    LongWorkspaceIndexResultSchema,
    "找不到这部长篇作品。请用 list_works 重新确认作品 ID。"
  );
  const updatedAt = new Date().toISOString();
  const runId = randomUUID();
  let built: LongCreateResult;
  try {
    const normalized = normalizeLongCreateMeta(kind, meta, content);
    assertLongCreateMeta(kind, normalized);
    built = buildLongCreate({
      kind,
      meta: normalized,
      content,
      index: workspaceIndex,
      timestamp: updatedAt,
      idSeed: `${workId}:external:${runId}`
    });
  } catch (error: unknown) {
    throw invalidInput(error);
  }
  const batch: LongWorkspaceOperationBatch = {
    updatedAt,
    operations: built.operations,
    documentWrites: built.changes
      .filter(({ afterText }) => afterText.length > 0)
      .map((change, index) => ({
        proposalId: `proposal_external-${runId}-${index}`,
        fileId: change.file.id,
        content: change.afterText,
        mode: "create",
        updatedAt,
        reason: `外部智能体新建${built.label}`
      }))
  };
  // The impact of a single create is fixed by the batch itself, so the tool
  // confirms its own preview instead of round-tripping it through the client.
  const { preview } = await runCommand(
    context,
    "long.previewOperations",
    { bookId: workId, batch },
    LongPreviewOperationsResultSchema
  );
  assertNoActiveRun(context, [workId]);
  const { restorePoint } = await runCommand(
    context,
    "long.applyOperations",
    {
      bookId: workId,
      batch: { ...batch, expectedImpact: preview.confirmation },
      captureRestorePoint: true
    },
    LongApplyOperationsResultSchema
  );
  context.broadcastChange({ domain: "work", resourceId: workId });
  return {
    workId,
    kind,
    id: built.createdId,
    label: built.label,
    ...(restorePoint ? { restorePoint } : {})
  };
}

export async function createCatalogItem(
  context: MutationContext,
  input: ExternalCreateCatalogItemInput
) {
  const { workId, kind, title, content = "" } = input;
  assertNoActiveRun(context, [workId]);
  const book = findCreativeBook(
    (await readCatalogIndex(context.core)).books,
    workId
  );
  const baseProjectRevision = book.projectRevision ?? 0;
  const documentId =
    kind === "character"
      ? await createCharacterItem(context, book, title, baseProjectRevision)
      : (
          await runCommand(
            context,
            "catalog.createDraftSection",
            {
              bookId: workId,
              baseProjectRevision,
              title,
              ...(input.afterSectionId
                ? { afterSectionId: input.afterSectionId }
                : {}),
              ...(input.wordCountRequirement !== undefined
                ? { wordCountRequirement: input.wordCountRequirement }
                : {})
            },
            CatalogDraftSectionSchema
          )
        ).body.id;
  if (content) {
    await runCommand(
      context,
      "catalog.saveDocument",
      {
        bookId: workId,
        documentId,
        content,
        baseRevision: createShortWorkspaceContentRevision("")
      },
      SaveDocumentResultSchema
    );
  }
  context.broadcastChange({ domain: "work", resourceId: workId });
  return {
    workId,
    kind,
    title,
    documentId,
    revision: createShortWorkspaceContentRevision(content)
  };
}

async function createCharacterItem(
  context: MutationContext,
  book: ReturnType<typeof findCreativeBook>,
  title: string,
  baseProjectRevision: number
): Promise<string> {
  if (book.characterStructure.format !== "list") {
    throw new ExternalControlError(
      "external.invalid_input",
      "这部作品的人物是文本样式，没有人物条目。请用 write_document 改写人物文档，或请用户切换为条目样式。"
    );
  }
  const updated = await runCommand(
    context,
    "catalog.mutateCharacterStructure",
    {
      bookId: book.id,
      baseProjectRevision,
      mutation: { type: "createItem", title }
    },
    CreativeBookSchema
  );
  const known = new Set(book.characterStructure.items.map(({ id }) => id));
  const item =
    updated.characterStructure.format === "list"
      ? updated.characterStructure.items.find(({ id }) => !known.has(id))
      : undefined;
  if (!item) {
    throw new ExternalControlError(
      "external.not_ready",
      "人物条目已新建，但没有找到它。请用 get_catalog_structure 重新确认。"
    );
  }
  return item.id;
}

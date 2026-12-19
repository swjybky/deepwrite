import {
  CatalogDraftSectionSchema,
  CreativeBookSchema,
  MoveDraftSectionResultSchema,
  SaveDocumentResultSchema,
  type CatalogIndexBook,
  type CreativeBook
} from "@deepwrite/contracts";
import {
  ExternalCatalogStructureResultSchema,
  type ExternalCatalogStructureResult,
  type ExternalGetCatalogStructureInput,
  type ExternalManageCatalogStructureInput
} from "@deepwrite/contracts/external-control";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import { deleteSection } from "./section-write-tools";
import {
  isLongWorkId,
  isMysteryWorkId,
  readCatalogIndex
} from "./work-read-tools";

type CreativeIndexBook = Exclude<
  CatalogIndexBook,
  { bookType: "academic" | "wemedia" }
>;

export function findCreativeBook(
  books: readonly CatalogIndexBook[],
  workId: string
): CreativeIndexBook {
  const book = books.find(({ id }) => id === workId);
  if (
    book?.bookType === "academic" ||
    book?.bookType === "wemedia" ||
    isLongWorkId(workId) ||
    isMysteryWorkId(workId)
  ) {
    throw new ExternalControlError(
      "external.invalid_input",
      "该工具仅支持短篇和剧本作品。"
    );
  }
  if (!book) {
    throw new ExternalControlError(
      "external.not_found",
      "找不到这部作品。请用 list_works 重新确认作品 ID。"
    );
  }
  return book;
}

function structureResult(
  book: CreativeIndexBook | CreativeBook,
  trashId?: string
): ExternalCatalogStructureResult {
  return ExternalCatalogStructureResultSchema.parse({
    workId: book.id,
    bookType: book.bookType,
    projectRevision: book.projectRevision ?? 0,
    plotStages: book.plotStages,
    characterStructure: book.characterStructure,
    draftSections: book.draft.sections.map((section) => ({
      id: section.id,
      title: section.title,
      wordCountRequirement: section.wordCountRequirement,
      bodyDocumentId: section.body.id,
      characterStateDocumentId: section.characterState.id
    })),
    ...(trashId ? { trashId } : {})
  });
}

export async function getCatalogStructure(
  context: Pick<MutationContext, "core">,
  input: ExternalGetCatalogStructureInput
): Promise<ExternalCatalogStructureResult> {
  const index = await readCatalogIndex(context.core);
  return structureResult(findCreativeBook(index.books, input.workId));
}

type DraftMutation = Extract<
  ExternalManageCatalogStructureInput["mutation"],
  {
    type:
      | "renameSection"
      | "setWordCountRequirement"
      | "moveSection"
      | "reorderSection"
      | "deleteSection"
      | "createSection";
  }
>;

async function mutateDraft(
  context: MutationContext,
  book: CreativeIndexBook,
  baseProjectRevision: number,
  mutation: DraftMutation
): Promise<string | undefined> {
  const common = { bookId: book.id, baseProjectRevision };
  if (mutation.type === "createSection") {
    const { type: _type, ...fields } = mutation;
    await runCommand(
      context,
      "catalog.createDraftSection",
      { ...common, ...fields },
      CatalogDraftSectionSchema
    );
    return undefined;
  }
  const section = book.draft.sections.find(
    ({ id }) => id === mutation.sectionId
  );
  if (!section) {
    throw new ExternalControlError(
      "external.not_found",
      "找不到该正文小节。请用 get_catalog_structure 重新确认小节 ID。"
    );
  }
  if (mutation.type === "deleteSection") {
    return (
      await deleteSection(
        context,
        book,
        mutation.sectionId,
        baseProjectRevision
      )
    ).trashId;
  }
  if (mutation.type === "moveSection" || mutation.type === "reorderSection") {
    const { type: _type, ...fields } = mutation;
    await runCommand(
      context,
      "catalog.moveDraftSection",
      { ...common, ...fields },
      MoveDraftSectionResultSchema
    );
    return undefined;
  }
  await runCommand(
    context,
    "catalog.saveDocument",
    {
      ...common,
      documentId: section.body.id,
      content: "",
      preserveCurrentContent: true,
      ...(mutation.type === "renameSection"
        ? { title: mutation.title }
        : {
            draftSectionChange: {
              field: "wordCountRequirement",
              before: section.wordCountRequirement,
              after: mutation.wordCountRequirement
            }
          })
    },
    SaveDocumentResultSchema
  );
  return undefined;
}

export async function manageCatalogStructure(
  context: MutationContext,
  input: ExternalManageCatalogStructureInput
): Promise<ExternalCatalogStructureResult> {
  const { workId, baseProjectRevision, domain, mutation } = input;
  const globalPlotChange = domain === "plot" && mutation.type !== "setEnabled";
  // Only the new stage is enabled in this book. Keep identifiers server-generated
  // so a mapped client cannot choose a reserved or existing document id.
  if (
    globalPlotChange &&
    context.virtualDirectory &&
    (mutation.type !== "create" || mutation.stageId !== undefined)
  )
    throw new ExternalControlError(
      "external.invalid_input",
      "Gemini APP 书籍同步不能修改已有的全局剧情阶段。新建阶段时请由 DeepWrite 分配 ID。"
    );
  assertNoActiveRun(context, globalPlotChange ? undefined : [workId]);

  const index = await readCatalogIndex(context.core);
  const book = findCreativeBook(index.books, workId);
  if ((book.projectRevision ?? 0) !== baseProjectRevision) {
    throw new ExternalControlError(
      "external.stale_revision",
      "作品结构已变化。请重新调用 get_catalog_structure 后再修改。"
    );
  }

  if (globalPlotChange) {
    // The global operation visits projects in order. Refuse known invalid
    // inputs before any project can be changed.
    if (
      index.projectDiagnostics?.some(({ kind }) => kind === "deepwrite.book")
    ) {
      throw new ExternalControlError(
        "external.not_ready",
        "有作品暂不可用，无法安全修改全局剧情结构。请在 DeepWrite 中处理后重试。"
      );
    }
    if (
      mutation.type === "delete" &&
      index.books.some(
        (item) =>
          "plotStages" in item &&
          item.plotStages.some(({ id }) => id === mutation.stageId) &&
          !item.plotStages.some(
            ({ id, enabled }) => enabled && id !== mutation.stageId
          )
      )
    ) {
      throw new ExternalControlError(
        "external.invalid_input",
        "至少有一部作品需要保留这个剧情阶段。请先启用其他阶段再删除。"
      );
    }
  }

  assertNoActiveRun(context, globalPlotChange ? undefined : [workId]);
  const common = { bookId: workId, baseProjectRevision };
  if (domain !== "draft") {
    const updated = await runCommand(
      context,
      domain === "plot"
        ? "catalog.mutatePlotStructure"
        : "catalog.mutateCharacterStructure",
      { ...common, mutation },
      CreativeBookSchema
    );
    // The renderer reloads the workspace catalog in response to this event,
    // including all books affected by a global plot change.
    context.broadcastChange({ domain: "work", resourceId: workId });
    return structureResult(updated);
  }
  const trashId = await mutateDraft(
    context,
    book,
    baseProjectRevision,
    mutation as DraftMutation
  );
  context.broadcastChange({ domain: "work", resourceId: workId });
  const updated = await readCatalogIndex(context.core);
  return structureResult(findCreativeBook(updated.books, workId), trashId);
}

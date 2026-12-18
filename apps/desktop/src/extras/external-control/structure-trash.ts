import { randomUUID } from "node:crypto";
import {
  CreateAcademicReferenceCardResultSchema,
  DeleteAcademicReferenceCardResultSchema,
  MysteryApplyOperationsResultSchema,
  type LongWorkspaceIndexSnapshot,
  type LongWorkspaceOperation
} from "@deepwrite/contracts";
import type { ExternalTrashRecord } from "@deepwrite/contracts/external-control";
import { longStructurePreviewsFor } from "./long-structure-previews";
import {
  getLongStructure,
  previewLongStructure,
  manageLongStructure,
  restoreLongStructure
} from "./long-structure-tools";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import { ExternalControlError } from "./errors";
import {
  getWork,
  readDocument,
  readCatalogIndex,
  isMysteryWorkId,
  isLongWorkId
} from "./work-read-tools";

type Section = Extract<ExternalTrashRecord, { kind: "section" }>;
function longDelete(
  index: LongWorkspaceIndexSnapshot,
  id: string
): LongWorkspaceOperation | undefined {
  const chapter = index.chapters.find((c) =>
    [c.card, c.body, c.handoff, c.characterState].some((f) => f.id === id)
  );
  if (chapter) return { type: "chapter.delete", id: chapter.chapterCardId };
  const character = index.characterFiles.find(
    (c) => c.coreProfile.id === id || c.relationships.id === id
  );
  if (character) return { type: "character.delete", id: character.characterId };
  const plot = index.plot.storyPlots.find((p) => p.file.id === id);
  if (plot) return { type: "storyPlot.delete", id: plot.id };
  for (const category of index.worldbuilding) {
    if (category.format === "text") continue;
    const item = category.items.find((i) => i.file.id === id);
    if (item)
      return {
        type: "worldbuildingItem.delete",
        categoryId: category.id,
        id: item.id
      };
  }
  return undefined;
}
export async function deleteStructure(
  context: MutationContext,
  bookId: string,
  documentId: string
) {
  const workId = bookId;
  const base = {
    bookId,
    kind: "section" as const,
    client: context.client.name,
    characterState: ""
  };
  if (isLongWorkId(bookId)) {
    const { workspaceIndex } = await getLongStructure(context, { workId });
    const op = longDelete(workspaceIndex, documentId);
    if (!op)
      throw new ExternalControlError(
        "external.invalid_input",
        "Protected structure."
      );
    const operations = [op];
    const previewStore = longStructurePreviewsFor({});
    const previews = previewStore.forClient(context.client.name, "");
    try {
      const { previewToken } = await previewLongStructure(
        context,
        { workId, operations },
        previews
      );
      // Both the trash entry and its snapshot must exist before deleting the original.
      const restorePointId = "restore_trash" + randomUUID().replaceAll("-", "");
      const saved = await context.trash.save({
        ...base,
        title: documentId,
        body: "",
        structure: { type: "long", restorePointId }
      });
      try {
        await manageLongStructure(
          context,
          { previewToken },
          previews,
          restorePointId
        );
      } catch (error) {
        if (
          error instanceof ExternalControlError &&
          error.code !== "external.not_ready"
        )
          await context.trash.remove(saved.id);
        throw error;
      }
      return { id: documentId, trashId: saved.id };
    } finally {
      previewStore.clear();
    }
  }
  let structure: NonNullable<Section["structure"]>;
  let title: string;
  let remove: () => Promise<unknown>;
  if (isMysteryWorkId(bookId)) {
    if (!documentId.startsWith("clue_round:")) return;
    const doc = (await getWork(context.core, { workId })).documents.find(
      (d) => d.id === documentId
    );
    if (!doc) return;
    title = doc.title;
    const roundId = documentId.slice("clue_round:".length);
    structure = { type: "mystery", roundId };
    remove = () =>
      runCommand(
        context,
        "mystery.applyOperations",
        {
          bookId,
          batch: {
            operations: [{ type: "clueRound.delete", roundId }],
            documentWrites: []
          }
        },
        MysteryApplyOperationsResultSchema
      );
  } else {
    const book = (await readCatalogIndex(context.core)).books.find(
      (b) => b.id === bookId
    );
    if (book?.bookType !== "academic") return;
    const card = book.foundation.cards.find(
      (c) => c.document.id === documentId
    );
    if (!card) return;
    title = card.title;
    structure = {
      type: "academic-card",
      cardId: card.id,
      citeKey: card.citeKey,
      cardType: card.cardType
    };
    remove = () =>
      runCommand(
        context,
        "catalog.deleteAcademicReferenceCard",
        { bookId, cardId: card.id, baseProjectRevision: book.projectRevision },
        DeleteAcademicReferenceCardResultSchema
      );
  }
  let body = "",
    offset = 0;
  for (;;) {
    const page = await readDocument(context.core, {
      workId,
      documentId,
      offset
    });
    body += page.content;
    if (page.nextOffset === null) break;
    offset = page.nextOffset;
  }
  const record = await context.trash.save({ ...base, title, body, structure });
  try {
    assertNoActiveRun(context, [bookId]);
    await remove();
  } catch (e) {
    await context.trash.remove(record.id);
    throw e;
  }
  context.broadcastChange({ domain: "work", resourceId: bookId });
  return { id: documentId, trashId: record.id };
}
export async function restoreStructure(
  context: MutationContext,
  { bookId, title, body }: Section,
  structure: NonNullable<Section["structure"]>
) {
  if (structure.type === "long")
    await restoreLongStructure(context, {
      workId: bookId,
      restorePointId: structure.restorePointId
    });
  else if (structure.type === "mystery")
    await runCommand(
      context,
      "mystery.applyOperations",
      {
        bookId,
        batch: {
          operations: [
            {
              type: "clueRound.create",
              round: { id: structure.roundId, title, content: body }
            }
          ],
          documentWrites: []
        }
      },
      MysteryApplyOperationsResultSchema
    );
  else
    await runCommand(
      context,
      "catalog.createAcademicReferenceCard",
      {
        bookId,
        title,
        content: body,
        cardId: structure.cardId,
        citeKey: structure.citeKey,
        cardType: structure.cardType
      },
      CreateAcademicReferenceCardResultSchema
    );
  context.broadcastChange({ domain: "work", resourceId: bookId });
  return { id: bookId, title };
}

import {
  CatalogIndexSnapshotSchema,
  CatalogReadDocumentResultSchema,
  CommandEnvelopeSchema,
  createEnvelope,
  LongWorkspaceIndexResultSchema,
  LongReadDocumentResultSchema,
  WorkGraphResultSchemas,
  type CommandEnvelope,
  type CommandResult,
  type WorkGraphBookRef
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import type { GraphSnapshot, GraphSource } from "./auto-update";

export function graphSources(
  core: (command: CommandEnvelope) => Promise<CommandResult>
) {
  async function request(type: CommandEnvelope["type"], input: object) {
    const command = CommandEnvelopeSchema.parse(
      createEnvelope(type, input, { id: createId("graph_cmd") })
    );
    const result = await core(command);
    if (result.status !== "accepted") throw new Error(result.error.message);
    return result.payload;
  }
  async function catalogBook(projectId: string) {
    const index = CatalogIndexSnapshotSchema.parse(
      await request("catalog.index", {})
    );
    const book = index.books.find((b) => b.id === projectId);
    if (book?.bookType === "short" || book?.bookType === "script") return book;
    return undefined;
  }
  async function snapshot({
    projectId,
    projectType
  }: WorkGraphBookRef): Promise<GraphSnapshot> {
    const documents: GraphSource[] = [];
    if (projectType === "long") {
      const bookId = projectId;
      const { workspaceIndex: index } = LongWorkspaceIndexResultSchema.parse(
        await request("long.getWorkspaceIndex", { bookId })
      );
      async function add(
        file: { id: string },
        unitId?: string,
        kind?: GraphSource["kind"]
      ) {
        let offset: number | null = 0;
        let content = "";
        do {
          const page = LongReadDocumentResultSchema.parse(
            await request("long.readDocument", {
              bookId,
              fileId: file.id,
              offset
            })
          );
          content += page.content;
          offset = page.nextOffset;
        } while (offset !== null);
        documents.push({
          id: file.id,
          content,
          ...(unitId && kind ? { unitId, kind } : {})
        });
      }
      for (const c of index.chapters) {
        await add(c.body, c.chapterCardId, "body");
        await add(c.characterState, c.chapterCardId, "state");
      }
      for (const c of index.ledger.commits) await add(c.recordFile);
      documents.push({
        id: "characters",
        content: JSON.stringify(index.characters)
      });
      for (const c of index.characterFiles) {
        await add(c.coreProfile);
        await add(c.relationships);
      }
      for (const category of index.worldbuilding) {
        if (category.contentAuthority === "markdown") await add(category.file);
        else {
          if (category.overview) await add(category.overview);
          for (const item of category.items) await add(item.file);
        }
      }
      return {
        documents,
        committedThroughChapterId: index.ledger.committedThroughChapterId
      };
    }
    const book = await catalogBook(projectId);
    if (!book || book.bookType !== projectType)
      throw new Error("Graph project not found");
    async function add(
      documentId: string,
      unitId?: string,
      kind?: GraphSource["kind"]
    ) {
      const { content } = CatalogReadDocumentResultSchema.parse(
        await request("catalog.readDocument", {
          projectId,
          target: "document",
          documentId
        })
      );
      documents.push({
        id: documentId,
        content,
        ...(unitId && kind ? { unitId, kind } : {})
      });
    }
    for (const section of book.draft.sections) {
      await add(section.body.id, section.id, "body");
      await add(section.characterState.id, section.id, "state");
    }
    for (const doc of book.documents) await add(doc.id);
    return { documents };
  }
  return {
    snapshot,
    catalogBook,
    list: async (book: { book: WorkGraphBookRef }) =>
      WorkGraphResultSchemas["workGraphs.list"].parse(
        await request("workGraphs.list", book)
      ),
    read: async (input: { book: WorkGraphBookRef; graphId: string }) =>
      WorkGraphResultSchemas["workGraphs.read"].parse(
        await request("workGraphs.read", input)
      ),
    applyPatch: async (
      input: import("@deepwrite/contracts").WorkGraphApplyPatchInput
    ) =>
      WorkGraphResultSchemas["workGraphs.applyPatch"].parse(
        await request("workGraphs.applyPatch", input)
      )
  };
}

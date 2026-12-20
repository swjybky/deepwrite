import { createHash } from "node:crypto";
import type {
  PromptLocale,
  WorkGraphBookRef,
  WorkGraphDocument,
  WorkGraphSourceCursor
} from "@deepwrite/contracts";
import {
  formatScriptPreparseSummary,
  parseScriptScenes
} from "@deepwrite/shared";
import type { FolderCatalogStore } from "../folder-catalog-store";
import type { LongWorkspaceService } from "../long-workspace-service";

export interface GraphSource {
  id: string;
  content: string;
  unitId?: string;
  kind?: "body" | "state";
}

export interface GraphSnapshot {
  documents: GraphSource[];
  committedThroughChapterId?: string | null;
}

export function sources(book: WorkGraphBookRef, snapshot: GraphSnapshot) {
  const { documents, committedThroughChapterId } = snapshot;
  const scenes =
    book.projectType === "script"
      ? parseScriptScenes(
          documents.flatMap((d) =>
            d.kind === "body" && d.unitId
              ? [{ episodeId: d.unitId, title: d.unitId, body: d.content }]
              : []
          )
        )
      : undefined;
  const cursor: WorkGraphSourceCursor = {
    lastUpdatedAt: new Date().toISOString(),
    documentHashes: Object.fromEntries(
      documents.map((d) => [
        d.id,
        createHash("sha256").update(d.content).digest("hex")
      ])
    ),
    ...(committedThroughChapterId !== undefined
      ? { committedThroughChapterId }
      : {}),
    ...(scenes ? { episodeSceneCounts: scenes.episodeSceneCounts } : {})
  };
  return { cursor, scenes, documents };
}

// Prioritize the completed unit and distribute the remaining excerpt budget across changed files.
export function graphEvidence(
  changed: GraphSource[],
  unitId: string | undefined,
  sceneSummary: string
): string {
  const excerpts = [sceneSummary.slice(0, 12000)];
  let budget = 90000 - excerpts[0]!.length;
  const ordered = changed
    .filter((d) => d.content.trim())
    .sort((a, b) => Number(b.unitId === unitId) - Number(a.unitId === unitId));
  for (const [index, source] of ordered.entries()) {
    const allowance =
      source.unitId && source.unitId === unitId
        ? Math.min(budget, 24000)
        : Math.floor(budget / (ordered.length - index));
    const text = source.id + "\n" + source.content;
    if (allowance <= source.id.length + 10) continue;
    const excerpt =
      text.length <= allowance
        ? text
        : text.slice(0, Math.floor(allowance / 2) - 3) +
          "\n…\n" +
          text.slice(-Math.floor(allowance / 2));
    budget -= excerpt.length + 1;
    excerpts.push(excerpt);
  }
  return excerpts.join("\n").trim();
}

export async function collectBookSnapshot(
  book: WorkGraphBookRef,
  requireCatalog: () => Promise<FolderCatalogStore>,
  longs: LongWorkspaceService
): Promise<GraphSnapshot> {
  const documents: GraphSource[] = [];
  if (book.projectType === "long") {
    const bookId = book.projectId;
    const { workspaceIndex: index } = await longs.getWorkspaceIndex({ bookId });
    async function add(
      file: { id: string },
      unitId?: string,
      kind?: GraphSource["kind"]
    ) {
      let offset: number | null = 0;
      let content = "";
      do {
        const page = await longs.readDocument({
          bookId,
          fileId: file.id,
          offset,
          maxCharacters: 50_000
        });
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
  if (book.projectType !== "short" && book.projectType !== "script") {
    return { documents };
  }
  const catalog = await requireCatalog();
  const index = await catalog.indexSnapshot();
  const entry = index.books.find((b) => b.id === book.projectId);
  if (!entry || entry.bookType !== book.projectType)
    throw new Error("Graph project not found");
  async function add(
    documentId: string,
    unitId?: string,
    kind?: GraphSource["kind"]
  ) {
    const { content } = await catalog.readDocument({
      projectId: book.projectId,
      target: "document",
      documentId
    });
    documents.push({
      id: documentId,
      content,
      ...(unitId && kind ? { unitId, kind } : {})
    });
  }
  for (const section of entry.draft.sections) {
    await add(section.body.id, section.id, "body");
    await add(section.characterState.id, section.id, "state");
  }
  for (const doc of entry.documents) await add(doc.id);
  return { documents };
}

export function buildChangedSources(
  book: WorkGraphBookRef,
  document: WorkGraphDocument,
  snapshot: GraphSnapshot,
  locale: PromptLocale = "zh-CN"
): { evidence: string; sourceCursor: WorkGraphSourceCursor } {
  const { cursor, scenes, documents } = sources(book, snapshot);
  const previous = document.sourceCursor.documentHashes;
  const changed = documents.filter(
    (d) => previous[d.id] !== cursor.documentHashes[d.id]
  );
  // The snapshot lists every source the book index holds (a failed read
  // throws instead), so a hash without a document means it was deleted.
  const removed = Object.keys(previous).filter(
    (id) => !Object.hasOwn(cursor.documentHashes, id)
  );
  const emptied = changed
    .filter((d) => previous[d.id] !== undefined && !d.content.trim())
    .map((d) => d.id);
  const en = locale === "en-US";
  const evidence = [
    graphEvidence(
      changed,
      undefined,
      scenes ? formatScriptPreparseSummary(scenes, locale) : ""
    ),
    sourceList(
      removed,
      en ? "Deleted source documents:" : "已删除的来源文档："
    ),
    sourceList(
      emptied,
      en ? "Source documents now empty:" : "已清空的来源文档："
    ),
    removed.length || emptied.length
      ? en
        ? "Review graph items that relied on these sources with the author; do not remove characters only because a source is gone."
        : "请结合作者意图复核依赖这些来源的图谱条目，不要仅因来源删除或清空就移除人物。"
      : ""
  ]
    .filter(Boolean)
    .join("\n");
  return { evidence, sourceCursor: cursor };
}

const SOURCE_LIST_LIMIT = 100;
function sourceList(ids: string[], heading: string): string {
  if (!ids.length) return "";
  const shown = ids.slice(0, SOURCE_LIST_LIMIT).join(", ");
  const more = ids.length - SOURCE_LIST_LIMIT;
  return heading + " " + shown + (more > 0 ? ` (+${more})` : "");
}

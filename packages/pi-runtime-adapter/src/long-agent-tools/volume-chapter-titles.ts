import {
  LongWorkspaceOperationSchema,
  type LongMutationReview,
  type LongWorkspaceIndexSnapshot,
  type LongWorkspaceOperation
} from "@deepwrite/contracts";
import { orderedLongChapterCards } from "./chapter-ordering";
import type { LongFieldTarget } from "./target";

const MISSING_ID_SAMPLES = 10;

export interface ChapterTitleChange {
  id: string;
  title: string;
}

/**
 * Translates a volume's `meta.chapter_titles` into one update per renamed
 * card. Core checks titles for duplicates after every step, so a card waits
 * until the title it takes over has been given up (第5章 → 第6章 → 第7章).
 */
export function volumeChapterTitleOperations(
  index: LongWorkspaceIndexSnapshot,
  target: LongFieldTarget,
  changes: readonly ChapterTitleChange[]
): LongWorkspaceOperation[] {
  if (target.kind !== "volume") {
    throw new Error("chapter_titles 只用于分卷，用来批量修改本卷章卡的标题。");
  }
  const titles = new Map(
    index.plot.chapterCards
      .filter(({ volumeId }) => volumeId === target.id)
      .map(({ id, title }) => [id, title])
  );
  const unknown = changes.filter(({ id }) => !titles.has(id));
  if (unknown.length > 0) {
    const shown = unknown.slice(0, MISSING_ID_SAMPLES).map(({ id }) => id);
    throw new Error(
      `chapter_titles 里有 ${unknown.length} 个章卡不在本卷：${shown.join("、")}${unknown.length > shown.length ? "…" : ""}。`
    );
  }
  if (new Set(changes.map(({ id }) => id)).size !== changes.length) {
    throw new Error("chapter_titles 里每个章卡只能出现一次。");
  }

  const held = new Set(titles.values());
  const ordered: ChapterTitleChange[] = [];
  let waiting = changes
    .map(({ id, title }) => ({ id, title: title.trim() }))
    .filter(({ id, title }) => titles.get(id) !== title);
  while (waiting.length > 0) {
    const blocked: ChapterTitleChange[] = [];
    for (const change of waiting) {
      if (held.has(change.title)) {
        blocked.push(change);
        continue;
      }
      held.delete(titles.get(change.id)!);
      held.add(change.title);
      ordered.push(change);
    }
    if (blocked.length === waiting.length) {
      throw new Error(
        `同一卷内章卡标题不能重复，以下标题已被占用：${blocked
          .slice(0, MISSING_ID_SAMPLES)
          .map(({ title }) => title)
          .join("、")}。需要互换标题时，请先改成临时标题。`
      );
    }
    // Shifts run from the free end, so retry the blocked ones back to front.
    waiting = blocked.reverse();
  }
  return ordered.map(({ id, title }) =>
    LongWorkspaceOperationSchema.parse({
      type: "chapter.update",
      id,
      patch: { title }
    })
  );
}

/** Old and new titles line by line in reading order, kept on the review card. */
export function chapterTitleReviewContent(
  index: LongWorkspaceIndexSnapshot,
  operations: readonly LongWorkspaceOperation[]
): NonNullable<LongMutationReview["content"]> {
  const next = new Map(
    operations.flatMap((operation) =>
      operation.type === "chapter.update" && operation.patch.title
        ? [[operation.id, operation.patch.title] as const]
        : []
    )
  );
  const cards = orderedLongChapterCards(index).filter(({ id }) => next.has(id));
  return {
    operation: "edit",
    beforeText: cards.map(({ title }) => title).join("\n"),
    afterText: cards.map(({ id }) => next.get(id)).join("\n")
  };
}

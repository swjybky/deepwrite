import type { LongBookSummary } from "./book";
import type { LongChapterBodyStatus, LongWorkspaceFileReference } from "./ids";
import type { LongWorkspaceIndexSnapshot } from "./index-validation";

export interface LongDocumentWriteIndexPatch {
  updatedAt: string;
  chapterBodyStatus?:
    | {
        chapterCardId: string;
        bodyStatus: LongChapterBodyStatus;
      }
    | undefined;
  ledgerCommitChangedChapters?:
    | {
        commitId: string;
        changedChapterIds: string[];
      }
    | undefined;
}

function replaceFileReferenceInIndex(
  index: LongWorkspaceIndexSnapshot,
  file: LongWorkspaceFileReference
): LongWorkspaceIndexSnapshot | null {
  if (index.bookLine?.id === file.id) {
    return { ...index, bookLine: file };
  }

  if (index.characterOverview?.id === file.id) {
    return { ...index, characterOverview: file };
  }

  if (index.writeReceipts) {
    const receiptIdx = index.writeReceipts.findIndex(
      (entry) => entry.id === file.id
    );
    if (receiptIdx !== -1) {
      const nextReceipts = index.writeReceipts.slice();
      nextReceipts[receiptIdx] = file;
      return { ...index, writeReceipts: nextReceipts };
    }
  }

  for (let i = 0; i < index.chapters.length; i += 1) {
    const chapter = index.chapters[i]!;
    if (chapter.body.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, body: file };
      return { ...index, chapters: nextChapters };
    }
    if (chapter.card.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, card: file };
      return { ...index, chapters: nextChapters };
    }
    if (chapter.characterState.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, characterState: file };
      return { ...index, chapters: nextChapters };
    }
    if (chapter.handoff.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, handoff: file };
      return { ...index, chapters: nextChapters };
    }
    if (chapter.foreshadowingChanges.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, foreshadowingChanges: file };
      return { ...index, chapters: nextChapters };
    }
    if (chapter.worldReveals?.id === file.id) {
      const nextChapters = index.chapters.slice();
      nextChapters[i] = { ...chapter, worldReveals: file };
      return { ...index, chapters: nextChapters };
    }
    for (let j = 0; j < chapter.characterContinuity.length; j += 1) {
      const continuity = chapter.characterContinuity[j]!;
      if (
        continuity.currentState.id === file.id ||
        continuity.history.id === file.id
      ) {
        const nextContinuity = chapter.characterContinuity.slice();
        nextContinuity[j] =
          continuity.currentState.id === file.id
            ? { ...continuity, currentState: file }
            : { ...continuity, history: file };
        const nextChapters = index.chapters.slice();
        nextChapters[i] = { ...chapter, characterContinuity: nextContinuity };
        return { ...index, chapters: nextChapters };
      }
    }
  }

  for (let i = 0; i < index.worldbuilding.length; i += 1) {
    const category = index.worldbuilding[i]!;
    if (category.format === "text") {
      if (category.file.id === file.id) {
        const nextWorldbuilding = index.worldbuilding.slice();
        nextWorldbuilding[i] = { ...category, file };
        return { ...index, worldbuilding: nextWorldbuilding };
      }
      continue;
    }
    if (category.overview?.id === file.id) {
      const nextWorldbuilding = index.worldbuilding.slice();
      nextWorldbuilding[i] = { ...category, overview: file };
      return { ...index, worldbuilding: nextWorldbuilding };
    }
    for (let j = 0; j < category.items.length; j += 1) {
      const item = category.items[j]!;
      if (item.file.id === file.id) {
        const nextItems = category.items.slice();
        nextItems[j] = { ...item, file };
        const nextWorldbuilding = index.worldbuilding.slice();
        nextWorldbuilding[i] = { ...category, items: nextItems };
        return { ...index, worldbuilding: nextWorldbuilding };
      }
    }
  }

  for (let i = 0; i < index.characterFiles.length; i += 1) {
    const entry = index.characterFiles[i]!;
    if (
      entry.coreProfile.id === file.id ||
      entry.relationships.id === file.id
    ) {
      const nextCharacterFiles = index.characterFiles.slice();
      nextCharacterFiles[i] =
        entry.coreProfile.id === file.id
          ? { ...entry, coreProfile: file }
          : { ...entry, relationships: file };
      return { ...index, characterFiles: nextCharacterFiles };
    }
  }

  for (let i = 0; i < index.plot.storyPlots.length; i += 1) {
    const storyPlot = index.plot.storyPlots[i]!;
    if (storyPlot.file.id === file.id) {
      const nextStoryPlots = index.plot.storyPlots.slice();
      nextStoryPlots[i] = { ...storyPlot, file };
      return {
        ...index,
        plot: { ...index.plot, storyPlots: nextStoryPlots }
      };
    }
  }

  for (let i = 0; i < index.ledger.commits.length; i += 1) {
    const commit = index.ledger.commits[i]!;
    if (commit.recordFile.id === file.id) {
      const nextCommits = index.ledger.commits.slice();
      nextCommits[i] = { ...commit, recordFile: file };
      return {
        ...index,
        ledger: { ...index.ledger, commits: nextCommits }
      };
    }
  }

  return null;
}

/**
 * Shallow-clones only the touched branch of a workspace index after a single
 * document write, leaving untouched entries reference-identical. Returns null
 * if the file id is missing from the snapshot.
 */
export function applyLongDocumentWriteToIndex(
  index: LongWorkspaceIndexSnapshot,
  file: LongWorkspaceFileReference,
  patch: LongDocumentWriteIndexPatch
): LongWorkspaceIndexSnapshot | null {
  const withFile = replaceFileReferenceInIndex(index, file);
  if (!withFile) return null;

  let next: LongWorkspaceIndexSnapshot = {
    ...withFile,
    updatedAt: patch.updatedAt
  };

  if (patch.chapterBodyStatus) {
    const { chapterCardId, bodyStatus } = patch.chapterBodyStatus;
    const chapterIdx = next.chapters.findIndex(
      (entry) => entry.chapterCardId === chapterCardId
    );
    if (chapterIdx === -1) return null;
    const existingChapter = next.chapters[chapterIdx]!;
    if (existingChapter.bodyStatus !== bodyStatus) {
      const nextChapters =
        next.chapters === index.chapters
          ? next.chapters.slice()
          : next.chapters;
      nextChapters[chapterIdx] = { ...existingChapter, bodyStatus };
      next = { ...next, chapters: nextChapters };
    }
  }

  if (patch.ledgerCommitChangedChapters) {
    const { commitId, changedChapterIds } = patch.ledgerCommitChangedChapters;
    const commitIdx = next.ledger.commits.findIndex(
      (entry) => entry.id === commitId
    );
    if (commitIdx === -1) return null;
    const nextCommits =
      next.ledger.commits === index.ledger.commits
        ? next.ledger.commits.slice()
        : next.ledger.commits;
    nextCommits[commitIdx] = {
      ...nextCommits[commitIdx]!,
      changedChapterIds: [...changedChapterIds]
    };
    next = {
      ...next,
      ledger: { ...next.ledger, commits: nextCommits }
    };
  }

  return next;
}

/**
 * Shallow-clones only the changed timestamp and optional chapter bodyStatus
 * on an already-validated LongBookSummary.
 */
export function applyLongDocumentWriteToSummary(
  summary: LongBookSummary,
  patch: LongDocumentWriteIndexPatch
): LongBookSummary {
  let chapterCards = summary.navigation.chapterCards;
  if (patch.chapterBodyStatus) {
    const { chapterCardId, bodyStatus } = patch.chapterBodyStatus;
    const cardIdx = chapterCards.findIndex((card) => card.id === chapterCardId);
    if (cardIdx !== -1 && chapterCards[cardIdx]!.bodyStatus !== bodyStatus) {
      chapterCards = chapterCards.slice();
      chapterCards[cardIdx] = { ...chapterCards[cardIdx]!, bodyStatus };
    }
  }
  return {
    ...summary,
    updatedAt: patch.updatedAt,
    navigation: {
      ...summary.navigation,
      updatedAt: patch.updatedAt,
      chapterCards
    }
  };
}

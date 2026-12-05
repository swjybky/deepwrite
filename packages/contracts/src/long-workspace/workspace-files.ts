import type { LongWorkspaceRoot } from "./agents";
import type { LongWorkspaceFileReference } from "./ids";
import type { LongWorkspaceIndexSnapshot } from "./index-validation";
import { isLongStructureEnabled } from "../renderer-primitives";

export { isLongStructureEnabled };

export interface LongIndexedFile {
  file: LongWorkspaceFileReference;
  root: LongWorkspaceRoot;
  title: string;
}

export interface ListLongWorkspaceFilesOptions {
  includeDisabled?: boolean;
}

export function enabledLongWorldbuildingCategories<
  T extends { enabled?: boolean | undefined }
>(categories: readonly T[]): T[] {
  return categories.filter((category) => isLongStructureEnabled(category));
}

export function enabledLongCharacterTypes<
  T extends { enabled?: boolean | undefined }
>(characterTypes: readonly T[]): T[] {
  return characterTypes.filter((type) => isLongStructureEnabled(type));
}

export function isLongWorldbuildingCategoryEnabled(
  workspace: Pick<LongWorkspaceIndexSnapshot, "worldbuilding">,
  categoryId: string
): boolean {
  const category = workspace.worldbuilding.find(({ id }) => id === categoryId);
  return category ? isLongStructureEnabled(category) : false;
}

export function isLongCharacterTypeEnabled(
  workspace: Pick<LongWorkspaceIndexSnapshot, "characterTypes">,
  characterTypeId: string
): boolean {
  const characterType = workspace.characterTypes.find(
    ({ id }) => id === characterTypeId
  );
  return characterType ? isLongStructureEnabled(characterType) : false;
}

export function isLongCharacterEnabled(
  workspace: Pick<LongWorkspaceIndexSnapshot, "characterTypes" | "characters">,
  characterId: string
): boolean {
  const character = workspace.characters.find(({ id }) => id === characterId);
  if (!character) return false;
  return isLongCharacterTypeEnabled(workspace, character.group);
}

/**
 * Checks whether a workspace file belongs to an enabled structure. Files that
 * do not belong to a disabled worldbuilding category or disabled character
 * type remain enabled.
 */
export function isLongFileEnabledInWorkspace(
  index: LongWorkspaceIndexSnapshot,
  fileId: string
): boolean {
  for (const category of index.worldbuilding) {
    const matches =
      category.format === "text"
        ? category.file.id === fileId
        : category.overview?.id === fileId ||
          category.items.some((item) => item.file.id === fileId);
    if (matches) {
      return isLongStructureEnabled(category);
    }
  }
  const enabledTypeIds = new Set(
    enabledLongCharacterTypes(index.characterTypes).map(({ id }) => id)
  );
  const characterGroupById = new Map(
    index.characters.map((character) => [character.id, character.group])
  );
  for (const entry of index.characterFiles) {
    if (entry.coreProfile.id === fileId || entry.relationships.id === fileId) {
      const group = characterGroupById.get(entry.characterId);
      return group === undefined || enabledTypeIds.has(group);
    }
  }
  for (const chapter of index.chapters) {
    for (const continuity of chapter.characterContinuity) {
      if (
        continuity.currentState.id === fileId ||
        continuity.history.id === fileId
      ) {
        const group = characterGroupById.get(continuity.characterId);
        return group === undefined || enabledTypeIds.has(group);
      }
    }
  }
  return true;
}

/**
 * Text files of a long-form work, titled for people and agents. Excludes files
 * belonging to disabled worldbuilding categories or disabled character types
 * unless `includeDisabled` is explicitly set.
 */
export function listLongWorkspaceFiles(
  index: LongWorkspaceIndexSnapshot,
  options?: ListLongWorkspaceFilesOptions
): LongIndexedFile[] {
  const includeDisabled = options?.includeDisabled === true;
  const characterById = new Map(
    index.characters.map((character) => [character.id, character])
  );
  const enabledTypeIds = new Set(
    enabledLongCharacterTypes(index.characterTypes).map(({ id }) => id)
  );
  const isCharacterVisible = (characterId: string): boolean => {
    if (includeDisabled) return true;
    const group = characterById.get(characterId)?.group;
    return group === undefined || enabledTypeIds.has(group);
  };
  const visibleWorldbuilding = includeDisabled
    ? index.worldbuilding
    : enabledLongWorldbuildingCategories(index.worldbuilding);
  const chapterById = new Map(
    index.plot.chapterCards.map((chapter) => [chapter.id, chapter])
  );
  return [
    {
      file: index.bookLine,
      root: "plot_design",
      title: "全书主线"
    },
    ...visibleWorldbuilding.flatMap((category) =>
      category.format === "text"
        ? [
            {
              file: category.file,
              root: "worldbuilding" as const,
              title: category.title
            }
          ]
        : [
            ...(category.overview
              ? [
                  {
                    file: category.overview,
                    root: "worldbuilding" as const,
                    title: `${category.title} / 概览`
                  }
                ]
              : []),
            ...category.items.map((item) => ({
              file: item.file,
              root: "worldbuilding" as const,
              title: `${category.title} / ${item.title}`
            }))
          ]
    ),
    ...(index.characterOverview
      ? [
          {
            file: index.characterOverview,
            root: "character_design" as const,
            title: "人物概览"
          }
        ]
      : []),
    ...index.characterFiles.flatMap((entry) => {
      if (!isCharacterVisible(entry.characterId)) return [];
      const title =
        characterById.get(entry.characterId)?.name ?? entry.characterId;
      return [
        {
          file: entry.coreProfile,
          root: "character_design" as const,
          title: `${title} · 核心档案`
        },
        {
          file: entry.relationships,
          root: "character_design" as const,
          title: `${title} · 人物关系`
        }
      ];
    }),
    ...index.chapters.flatMap((entry) => {
      const title =
        chapterById.get(entry.chapterCardId)?.title ?? entry.chapterCardId;
      return [
        {
          file: entry.body,
          root: "draft" as const,
          title: `${title} · 正文`
        },
        {
          file: entry.card,
          root: "plot_design" as const,
          title: `${title} · 章卡`
        },
        {
          file: entry.characterState,
          root: "draft" as const,
          title: `${title} · 人物状态`
        },
        {
          file: entry.handoff,
          root: "draft" as const,
          title: `${title} · 交接`
        },
        {
          file: entry.foreshadowingChanges,
          root: "continuity_ledger" as const,
          title: `${title} · 伏笔变化`
        },
        ...(entry.worldReveals
          ? [
              {
                file: entry.worldReveals,
                root: "continuity_ledger" as const,
                title: `${title} · 世界观揭露`
              }
            ]
          : []),
        ...entry.characterContinuity.flatMap((continuity) => {
          if (!isCharacterVisible(continuity.characterId)) return [];
          const characterTitle =
            characterById.get(continuity.characterId)?.name ??
            continuity.characterId;
          return [
            {
              file: continuity.currentState,
              root: "continuity_ledger" as const,
              title: `${title} · ${characterTitle} · 当前状态`
            },
            {
              file: continuity.history,
              root: "continuity_ledger" as const,
              title: `${title} · ${characterTitle} · 历史轨迹`
            }
          ];
        })
      ];
    }),
    ...index.plot.storyPlots.map((entry) => ({
      file: entry.file,
      root: "plot_design" as const,
      title: entry.title
    })),
    ...index.ledger.commits.map((commit) => ({
      file: commit.recordFile,
      root: "continuity_ledger" as const,
      title: `提交 ${commit.sequence} · ${commit.chapterCardId}`
    }))
  ];
}

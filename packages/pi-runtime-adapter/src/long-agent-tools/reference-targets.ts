import {
  enabledLongWorldbuildingCategories,
  isLongCharacterEnabled
} from "@deepwrite/contracts";
import type { DwReferenceTarget } from "../subagent-types";
import { createLongToolContext } from "./context";
import type { BuildLongWorkspaceToolsInput } from "./index";

export async function longReferenceTargets(
  input: BuildLongWorkspaceToolsInput,
  signal?: AbortSignal
): Promise<DwReferenceTarget[]> {
  const index = await createLongToolContext(input).loadIndex(signal);
  const chapters = new Set(index.chapters.map((entry) => entry.chapterCardId));
  return [
    { title: "全书故事线", locator: "book_line" },
    { title: "全书主线", locator: "book_line" },
    ...(index.characterOverview
      ? [{ title: "人物概览", locator: "character_overview" }]
      : []),
    ...enabledLongWorldbuildingCategories(index.worldbuilding).flatMap(
      (category) => [
        { title: category.title, locator: category.id },
        ...(category.format === "list"
          ? category.items.map((item) => ({
              title: item.title,
              locator: item.id
            }))
          : [])
      ]
    ),
    ...index.characters
      .filter((character) => isLongCharacterEnabled(index, character.id))
      .map((character) => ({
        title: character.name,
        locator: `${character.id}/core_profile`
      })),
    ...index.plot.volumes.map(({ id, title }) => ({ title, locator: id })),
    ...index.plot.arcs.map(({ id, title }) => ({ title, locator: id })),
    ...index.plot.storyPlots.map(({ id, title }) => ({ title, locator: id })),
    ...index.plot.chapterCards.flatMap(({ id, title }) =>
      chapters.has(id)
        ? [
            { title, locator: `${id}/body` },
            { title: `${title}（章卡）`, locator: `${id}/card` }
          ]
        : []
    )
  ];
}

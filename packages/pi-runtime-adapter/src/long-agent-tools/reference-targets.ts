import {
  enabledLongWorldbuildingCategories,
  isLongCharacterEnabled
} from "@deepwrite/contracts";
import type { DwReferenceTarget } from "../subagent-types";
import { createLongToolContext } from "./context";
import {
  LONG_AGENTS_MD_ID,
  LONG_CHARACTER_DOCUMENTS,
  LONG_DIRECT_CHAPTER_DOCUMENTS,
  LONG_DOCUMENT_LABELS,
  type LongDocumentKey
} from "./entity-registry";
import type { BuildLongWorkspaceToolsInput } from "./index";

const documentTargets = (
  id: string,
  title: string,
  documents: readonly LongDocumentKey[]
): DwReferenceTarget[] =>
  documents.map((document) => ({
    title: `${title} / ${LONG_DOCUMENT_LABELS[document]}`,
    locator: `${id}/${document}`
  }));

export async function longReferenceTargets(
  input: BuildLongWorkspaceToolsInput,
  signal?: AbortSignal
): Promise<DwReferenceTarget[]> {
  const index = await createLongToolContext(input).loadIndex(signal);
  const chapters = new Map(
    index.chapters.map((entry) => [entry.chapterCardId, entry])
  );
  const categories = enabledLongWorldbuildingCategories(index.worldbuilding);
  const characters = index.characters.filter((character) =>
    isLongCharacterEnabled(index, character.id)
  );
  return [
    { title: "全书故事线", locator: "book_line" },
    { title: "全书主线", locator: "book_line" },
    ...(index.characterOverview
      ? [{ title: "人物概览", locator: "character_overview" }]
      : []),
    ...categories.flatMap((category) => [
      { title: category.title, locator: category.id },
      ...(category.format === "list"
        ? category.items.map((item) => ({
            title: item.title,
            locator: item.id
          }))
        : [])
    ]),
    ...characters.map((character) => ({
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
    ),
    // The titles the read tool shows, which agents copy into references.
    { title: "长篇写作上下文（AGENTS.md）", locator: LONG_AGENTS_MD_ID },
    ...categories.flatMap((category) =>
      category.format === "list"
        ? [
            { title: `${category.title} / 概览`, locator: category.id },
            ...category.items.map((item) => ({
              title: `${category.title} / ${item.title}`,
              locator: item.id
            }))
          ]
        : []
    ),
    ...characters.flatMap(({ id, name }) =>
      documentTargets(id, name, LONG_CHARACTER_DOCUMENTS)
    ),
    ...index.plot.chapterCards.flatMap(({ id, title }) => {
      const files = chapters.get(id);
      return files
        ? documentTargets(
            id,
            title,
            LONG_DIRECT_CHAPTER_DOCUMENTS.filter(
              (document) => document !== "world_reveals" || files.worldReveals
            )
          )
        : [];
    })
  ];
}

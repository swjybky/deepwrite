import {
  parseAcademicSectionDocumentId,
  parseCatalogDraftDocumentId,
  type LongWorkspaceIndexSnapshot
} from "@deepwrite/contracts";
import { sanitizeFolderName as clean } from "./path-guard";
import { ordinal, sha, type Book } from "./projection";

export const shortId = (id: string) =>
  id.length > 16 ? sha(id).slice(0, 10) : clean(id);
export type DocumentInfo = { id: string; title: string; group: string };
export function genrePath(
  type: Book["bookType"],
  doc: DocumentInfo,
  i: number,
  index?: LongWorkspaceIndexSnapshot
) {
  const { id, group, title } = doc;
  const base = ordinal(i) + "-" + clean(title, 32) + "__" + shortId(id);
  switch (type) {
    case "short":
    case "script": {
      const draft = parseCatalogDraftDocumentId(id);
      if (!draft) return "stages/" + base + ".md";
      return (
        "draft/" +
        ordinal(Math.floor(i / 2)) +
        "-" +
        clean(title.split(" · ")[0]!, 32) +
        "__" +
        shortId(draft.sectionId) +
        (draft.fileKind === "character-state" ? ".state.md" : ".md")
      );
    }
    case "wemedia":
      return base + ".md";
    case "academic": {
      if (id === "thesis_overview") return "foundation/thesis-overview.md";
      if (id === "terminology") return "foundation/terminology.md";
      const section = parseAcademicSectionDocumentId(id);
      if (section)
        return (
          "manuscript/" +
          ordinal(Math.floor(i / 3)) +
          "-" +
          clean(title.split(" · ")[0]!, 32) +
          "__" +
          shortId(section.sectionId) +
          "." +
          section.fileKind +
          ".md"
        );
      return (
        (group === "reference_card" ? "foundation/cards/" : "framework/") +
        base +
        ".md"
      );
    }
    case "mystery": {
      if (group === "dm") return "dm/manual.md";
      if (group === "scripts") {
        const [, role, act, kind] = id.split(":");
        const [name, chapter] = title.split(" / ");
        return (
          "scripts/" +
          clean(name!, 24) +
          "__" +
          shortId(role!) +
          "/" +
          clean(chapter!.split(" · ")[0]!, 24) +
          "__" +
          shortId(act!) +
          "." +
          kind +
          ".md"
        );
      }
      return group + "/" + base + ".md";
    }
    case "long": {
      if (index?.bookLine.id === id) return "plot/book-line.md";
      if (index?.characterOverview?.id === id) return "characters/overview.md";
      if (group === "worldbuilding")
        return (
          "worldbuilding/" +
          clean(title.split(" / ")[0]!, 24) +
          "/" +
          base +
          ".md"
        );
      if (group === "character_design")
        return (
          "characters/" +
          base +
          (title.endsWith("人物关系") ? ".relationships.md" : ".profile.md")
        );
      if (group === "continuity_ledger") return "ledger/" + base + ".md";
      const chapter = index?.chapters.find((c) =>
        [c.card, c.body, c.characterState, c.handoff].some((f) => f.id === id)
      );
      if (chapter && index) {
        const card = index.plot.chapterCards.find(
          (c) => c.id === chapter.chapterCardId
        )!;
        const volume = index.plot.volumes.find((v) => v.id === card.volumeId)!;
        const suffix =
          chapter.card.id === id
            ? "card"
            : chapter.body.id === id
              ? "body"
              : chapter.characterState.id === id
                ? "state"
                : "handoff";
        return (
          "volumes/" +
          ordinal(volume.order - 1) +
          "-" +
          clean(volume.title, 24) +
          "/" +
          ordinal(card.narrativeOrder - 1) +
          "-" +
          clean(card.title, 30) +
          "__" +
          shortId(card.id) +
          "." +
          suffix +
          ".md"
        );
      }
      return "plot/story-plots/" + base + ".md";
    }
  }
}

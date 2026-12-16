import { describe, it, expect } from "vitest";
import {
  CatalogSnapshotSchema,
  createDefaultCreativePlotStages,
  DEFAULT_WEMEDIA_STAGES,
  type WeMediaStage
} from "@deepwrite/contracts";
import {
  projectCatalogWorkspace,
  resolvePreferredBookResourceId
} from "./catalogWorkspace";
import {
  createShortManuscriptExportInput,
  createShortManuscriptClipboardText
} from "../utils/shortManuscriptExport";

function project(stages: readonly WeMediaStage[] = DEFAULT_WEMEDIA_STAGES) {
  const now = "2026-11-17T10:00:00.000Z";
  const snapshot = CatalogSnapshotSchema.parse({
    schemaVersion: 1,
    revision: 1,
    creativePlotStages: createDefaultCreativePlotStages(),
    materialGroups: [],
    skillGroups: [],
    updatedAt: now,
    materials: [],
    skills: [],
    books: [
      {
        id: "article-1",
        title: "Article",
        bookType: "wemedia",
        genre: "观点评论",
        status: "editing",
        stages,
        linkedMaterialIdsByKind: {
          character: [],
          gimmick: [],
          plot: [],
          draft: [],
          other: []
        },
        linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
        documents: stages
          .map(({ id, title }) => ({
            id,
            title,
            content: id + " text",
            createdAt: now,
            updatedAt: now
          }))
          .reverse(),
        createdAt: now,
        updatedAt: now,
        projectRevision: 4
      }
    ]
  });
  const projection = projectCatalogWorkspace(snapshot);
  return {
    book: snapshot.books[0]!,
    projection,
    children: projection.index.resourceNodeById.get("article-1")!.children!
  };
}
describe("article stage projection", () => {
  it("shows all three protected stages in manifest order without a draft directory", () => {
    const { projection, children } = project();
    expect(DEFAULT_WEMEDIA_STAGES.every((s) => s.enabled && s.builtin)).toBe(
      true
    );
    expect(children.map((c) => c.label)).toEqual(["选题", "提纲", "正文"]);
    expect(children.map((c) => c.id)).toEqual(
      ["topic", "outline", "body"].map(
        (id) => "catalog:book-document:article-1:" + id
      )
    );
    expect(resolvePreferredBookResourceId(projection, "article-1")).toBe(
      children[0]!.id
    );
    expect(projection.draftDirectories).toEqual([]);
  });
  it("hides disabled documents and preserves custom order", () => {
    const { children, projection } = project([
      {
        id: "stage_interview",
        role: "custom",
        builtin: false,
        enabled: true,
        title: "Interview",
        description: "sources"
      },
      DEFAULT_WEMEDIA_STAGES[2],
      { ...DEFAULT_WEMEDIA_STAGES[0], enabled: false },
      DEFAULT_WEMEDIA_STAGES[1]
    ]);
    expect(children.map((c) => c.label)).toEqual(["Interview", "正文", "提纲"]);
    expect(
      projection.workspaceDocuments.map((d) => d.catalogDocumentId)
    ).toEqual(["stage_interview", "body", "outline"]);
  });
  it("publishes only the unsaved body even when renamed and reordered", () => {
    const { book, projection } = project([
      { ...DEFAULT_WEMEDIA_STAGES[2], title: "Final" },
      DEFAULT_WEMEDIA_STAGES[1],
      DEFAULT_WEMEDIA_STAGES[0]
    ]);
    const docs = projection.workspaceDocuments;
    const result = createShortManuscriptExportInput(
      book,
      docs,
      { [docs[0]!.id]: { title: "Final", content: "live", dirty: true } },
      "md"
    );
    expect(result.sections).toEqual([{ title: "Article", content: "live" }]);
    expect(createShortManuscriptClipboardText(result)).toBe("live");
  });
});

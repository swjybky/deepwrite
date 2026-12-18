import { it, expect } from "vitest";
import { projectBook } from "./book-projector";
import { fixture } from "./test-support";
import { ExternalWorkBindingsSchema } from "@deepwrite/contracts/external-control";
import { projectAssets } from "./asset-projector";
import { safeProjection } from "../external-control/virtual-directory-scope";
import { writeBack } from "./shared-asset-hub";
import type { Book } from "./projection";
it("projects actual catalog, long and mystery workspaces for all six types", async () => {
  const f = await fixture();
  try {
    const { store, parent, book } = f;
    await store.createDraftSection({ bookId: book.bookId, title: "Page" });
    const books: [Book["bookType"], string, string][] = [
      ["short", book.bookId, "book/draft/"],
      [
        "script",
        (await store.createScriptBook({ title: "TV", genre: "悬疑" }, parent))
          .resource.id,
        "book/stages/"
      ],
      [
        "long",
        (await f.long.create(parent, { title: "Novel", genre: "悬疑" })).book
          .id,
        "book/plot/book-line.md"
      ],
      [
        "wemedia",
        (
          await store.createWeMediaBook(
            { title: "Post", genre: "行业分析" },
            parent
          )
        ).resource.id,
        "__topic.md"
      ],
      [
        "academic",
        (
          await store.createAcademicBook(
            {
              title: "Study",
              subtype: "empirical_paper",
              citationStyle: "gbt7714"
            },
            parent
          )
        ).resource.id,
        "book/foundation/thesis-overview.md"
      ],
      [
        "mystery",
        (
          await f.mystery.createAtPath(parent, {
            title: "Case",
            genre: "硬核推理"
          })
        ).book.id,
        "book/dm/manual.md"
      ]
    ];
    for (const [bookType, bookId, expected] of books) {
      const files = await projectBook(
        { ...book, bookType, bookId },
        f.call,
        false,
        false,
        f.root
      );
      if (bookType === "short" || bookType === "script") {
        const stages = files.filter((file) =>
          file.path.startsWith("book/stages/")
        );
        expect(
          stages.map(
            (file) => file.target?.kind === "document" && file.target.documentId
          )
        ).toEqual([
          "character_design",
          "plot_design",
          "intro_design",
          "plot_refine"
        ]);
        for (const path of ["book/_meta.json", ".deepwrite/catalog.json"]) {
          const text = files.find((file) => file.path === path)!.text;
          expect(text).not.toMatch(
            /worldbuilding|narrative_perspective|outline/u
          );
          expect(text.match(/"enabled": true/gu)).toHaveLength(4);
        }
      }
      expect(
        files.some((file) => file.path.includes(expected)),
        bookType
      ).toBe(true);
      expect(files.map((file) => file.path)).toEqual(
        expect.arrayContaining([
          "book/CONTEXT.md",
          "tools/dw.py",
          "GEMINI.md",
          "AGENTS.md",
          ".deepwrite/marker.json",
          "active/_bindings.json"
        ])
      );
      expect(
        Buffer.byteLength(files.find((file) => file.path === "GEMINI.md")!.text)
      ).toBeLessThanOrEqual(6144);
      expect(
        files
          .filter((file) => file.path.startsWith("library/"))
          .map((file) => file.path)
      ).toEqual(["library/_catalog.json"]);
    }
  } finally {
    await f.cleanup();
  }
}, 30000);
it("moves a bound skill out of library, keeps both skill views read-only and excludes credentials", async () => {
  const f = await fixture();
  try {
    const libraryId = (
      await f.store.createLibrary({
        domain: "skill",
        name: "Meter",
        skillKind: "general",
        parentDirectory: f.parent
      })
    ).resource.id;
    await f.store.createLibraryEntry({
      domain: "skill",
      libraryId,
      title: "Rhythm",
      content: "---\nname: original\ndescription: Rhythm\n---\nPoem"
    });
    const bindings = ExternalWorkBindingsSchema.parse(
      await f.call("get_work_bindings", { workId: f.book.bookId })
    );
    const unbound = await projectAssets(f.call, bindings, true, false);
    expect(
      unbound.some((file) => file.path.startsWith("library/skills/Meter"))
    ).toBe(true);
    expect(unbound.some((file) => file.path.startsWith(".agents/"))).toBe(
      false
    );
    const bound = await projectAssets(
      f.call,
      { ...bindings, linkedSkillLibraryIds: [libraryId] },
      true,
      false
    );
    expect(
      bound.some((file) => file.path.startsWith("library/skills/Meter"))
    ).toBe(false);
    expect(
      bound.some((file) => file.path.startsWith("active/skills/Meter"))
    ).toBe(true);
    const skill = bound.find(
      (file) => file.path.startsWith(".agents/") && file.text.includes("Poem")
    )!;
    expect(skill.text).toContain("name: rhythm-");
    for (const file of [...unbound, ...bound]) {
      expect(file.target).toBeUndefined();
      expect(file.deletable).toBeFalsy();
      if (file.path.endsWith("/_meta.json"))
        expect(JSON.parse(file.text)).toMatchObject({ readonly: true });
    }
    expect(() => writeBack(f.call, skill, "Verse")).toThrow("Read-only");
    expect(
      safeProjection({
        apiKey: "hidden",
        nested: [{ token: "hidden", credentials: "hidden" }]
      })
    ).not.toContain("hidden");
  } finally {
    await f.cleanup();
  }
}, 30000);

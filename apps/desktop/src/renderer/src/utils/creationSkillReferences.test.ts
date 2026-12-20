import { describe, it, expect, afterEach } from "vitest";
import {
  getBuiltinRefineManuscriptSkillMeta,
  getWorkGraphBuiltinSkillsForWorkspace,
  SKILL_KINDS,
  type Book,
  type LongBookSummary,
  type LongAgentProfile,
  type MysteryBookManifest,
  type CatalogIndexSnapshot
} from "@deepwrite/contracts/renderer";
import { locale } from "../i18n";
import { creationSkillReferences } from "./shortLibraryReferences";
import { longSkillReferences } from "./longLibraryReferences";
import { buildMysteryReferenceOptions } from "../features/mystery/mysteryAttachments";
describe("creation workspace skills", () => {
  const original = locale.value;
  afterEach(() => {
    locale.value = original;
  });
  const empty = {
    skills: [],
    materials: []
  } as unknown as CatalogIndexSnapshot;
  const linkedSkillIdsByKind = Object.fromEntries(
    SKILL_KINDS.map((k) => [k, []])
  );
  it.each(["zh-CN", "en-US"] as const)(
    "pins the built-in skill without linked libraries in %s",
    (language) => {
      locale.value = language;
      const meta = getBuiltinRefineManuscriptSkillMeta(language);
      const refineExpected = expect.objectContaining({
        id: meta.id,
        label: meta.title,
        pinned: true,
        isBuiltin: true,
        searchAliases: expect.arrayContaining([...meta.searchAliases])
      });
      const graphExpected = (workspace: string) =>
        getWorkGraphBuiltinSkillsForWorkspace(workspace).map((skill) =>
          expect.objectContaining({
            id: skill.id,
            builtinSkillId: skill.id,
            label: skill.labels[language],
            pinned: true,
            isBuiltin: true
          })
        );
      for (const snapshot of [null, empty]) {
        for (const bookType of ["short", "script", "academic", "wemedia"]) {
          const expected =
            bookType === "short" || bookType === "script"
              ? [refineExpected, ...graphExpected(bookType)]
              : graphExpected(bookType);
          expect(
            creationSkillReferences(snapshot, {
              id: "book",
              bookType,
              linkedSkillIdsByKind,
              linkedSkillIds: []
            } as unknown as Book)
          ).toEqual(expected);
        }
        expect(
          longSkillReferences(
            snapshot,
            { id: "long", linkedSkillIdsByKind } as unknown as LongBookSummary,
            {} as LongAgentProfile
          )
        ).toEqual([refineExpected, ...graphExpected("long")]);
        expect(
          buildMysteryReferenceOptions(snapshot, {
            linkedSkillIds: [],
            linkedMaterialIds: []
          } as unknown as MysteryBookManifest).availableSkills
        ).toEqual([]);
      }
    }
  );
  it("exposes the built-in across stages for long, short and script books", () => {
    for (const bookType of ["short", "script"] as const) {
      const book = {
        id: "book",
        bookType,
        linkedSkillIdsByKind,
        linkedSkillIds: []
      } as unknown as Book;
      expect(creationSkillReferences(empty, book)[0]).toEqual(
        expect.objectContaining({
          id: getBuiltinRefineManuscriptSkillMeta("zh-CN").id
        })
      );
    }
    expect(
      longSkillReferences(empty, { id: "long" } as LongBookSummary, null)[0]
    ).toEqual(
      expect.objectContaining({
        id: getBuiltinRefineManuscriptSkillMeta("zh-CN").id
      })
    );
  });
  it("does not expose built-ins outside a book", () => {
    expect(creationSkillReferences(empty, undefined)).toEqual([]);
    expect(longSkillReferences(empty, null, null)).toEqual([]);
    expect(buildMysteryReferenceOptions(empty, null).availableSkills).toEqual(
      []
    );
  });
});

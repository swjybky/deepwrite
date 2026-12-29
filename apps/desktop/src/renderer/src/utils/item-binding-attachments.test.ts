import { describe, expect, it } from "vitest";
import type {
  Book,
  CatalogIndexSnapshot,
  CatalogSnapshot,
  LongBookSummary,
  MysteryBookManifest
} from "@deepwrite/contracts";
import { buildLibraryAttachments } from "./libraryAttachments";
import { buildLongLibraryAttachmentsForProfile } from "./longLibraryAttachments";
import {
  creationMaterialReferences,
  creationSkillReferences
} from "./shortLibraryReferences";
import {
  longMaterialReferences,
  longSkillReferences
} from "./longLibraryReferences";
import {
  buildMysteryReferenceOptions,
  resolveMysteryAttachedLibraries
} from "../features/mystery/mysteryAttachments";

const NOW = "2026-12-29T00:00:00.000Z";

function makeSnapshot(): CatalogSnapshot {
  return {
    schemaVersion: 1,
    revision: 1,
    creativePlotStages: [
      { id: "plot_design", title: "剧情设计", description: "剧情" }
    ],
    books: [],
    materials: [
      {
        id: "mat-lib-1",
        title: "人物素材库",
        materialType: "short",
        materialKind: "character",
        parentGenre: "",
        subGenre: "",
        overview: "",
        entries: [
          {
            id: "m-allowed",
            stageId: "character",
            title: "选中人物",
            body: "ALLOWED_CHAR_BODY",
            createdAt: NOW,
            updatedAt: NOW
          },
          {
            id: "m-forbidden",
            stageId: "character",
            title: "未选人物",
            body: "FORBIDDEN_CHAR_BODY",
            createdAt: NOW,
            updatedAt: NOW
          }
        ],
        createdAt: NOW,
        updatedAt: NOW
      }
    ],
    materialGroups: [],
    skills: [
      {
        id: "skill-lib-1",
        title: "叙事技法库",
        skillType: "short",
        skillKind: "general",
        overview: "",
        isBuiltin: false,
        entries: [
          {
            id: "s-allowed",
            stageId: "plot_design",
            title: "选中技法",
            body: "ALLOWED_SKILL_BODY",
            createdAt: NOW,
            updatedAt: NOW
          },
          {
            id: "s-forbidden",
            stageId: "plot_design",
            title: "未选技法",
            body: "FORBIDDEN_SKILL_BODY",
            createdAt: NOW,
            updatedAt: NOW
          }
        ],
        createdAt: NOW,
        updatedAt: NOW
      },
      {
        id: "skill-lib-big",
        title: "大技能库",
        skillType: "short",
        skillKind: "style",
        overview: "",
        isBuiltin: false,
        entries: Array.from({ length: 70 }, (_, i) => ({
          id: `big-${i}`,
          stageId: "plot_design" as const,
          title: `大库技能-${i}`,
          body: `BIG_SKILL_${i}`,
          createdAt: NOW,
          updatedAt: NOW
        })),
        createdAt: NOW,
        updatedAt: NOW
      }
    ],
    skillGroups: [],
    updatedAt: NOW
  };
}

function toIndexSnapshot(snapshot: CatalogSnapshot): CatalogIndexSnapshot {
  return {
    ...snapshot,
    books: [],
    materials: snapshot.materials.map((lib) => ({
      ...lib,
      overview: "",
      overviewContentBytes: 0,
      overviewContentStamp: `manifest-v1:0:${NOW}`,
      entries: lib.entries.map((e) => ({
        ...e,
        body: "",
        contentBytes: e.body.length,
        contentStamp: `manifest-v1:${e.body.length}:${NOW}`
      }))
    })),
    skills: snapshot.skills.map((lib) => ({
      ...lib,
      overview: "",
      overviewContentBytes: 0,
      overviewContentStamp: `manifest-v1:0:${NOW}`,
      entries: lib.entries.map((e) => ({
        ...e,
        body: "",
        contentBytes: e.body.length,
        contentStamp: `manifest-v1:${e.body.length}:${NOW}`
      }))
    }))
  } as unknown as CatalogIndexSnapshot;
}

describe("single-entry attachment & reference precision", () => {
  it("injects only selected entries, blocks sibling skills in load_skill, prioritizes single entries in 64-item budget, and emits entry-not-found diagnostics", () => {
    const snapshot = makeSnapshot();
    const res = buildLibraryAttachments(snapshot, {
      id: "book-1",
      bookType: "short",
      linkedMaterialIdsByKind: {
        character: [],
        gimmick: [],
        plot: [],
        draft: [],
        other: []
      },
      linkedSkillIdsByKind: {
        general: [],
        plot: [],
        style: ["skill-lib-big"],
        other: []
      },
      linkedMaterialEntries: {
        "mat-lib-1": ["m-allowed", "m-missing"]
      },
      linkedSkillEntries: {
        "skill-lib-1": ["s-allowed", "s-missing"]
      }
    });

    // Only selected material is attached; missing entry emits entry-not-found
    expect(res.attachedMaterials.map((m) => m.id)).toEqual([
      "material:mat-lib-1:m-allowed"
    ]);
    expect(
      res.diagnostics.some(
        (d) => d.code === "entry-not-found" && d.entryId === "m-missing"
      )
    ).toBe(true);
    expect(
      res.diagnostics.some(
        (d) => d.code === "entry-not-found" && d.entryId === "s-missing"
      )
    ).toBe(true);

    // Pinned single skill comes first ahead of the 70-entry big library inside 64-item budget
    expect(res.attachedSkills.length).toBe(64);
    expect(res.attachedSkills[0]!.id).toBe("skill:skill-lib-1:s-allowed");
    expect(
      res.attachedSkills.some((s) => s.id === "skill:skill-lib-1:s-forbidden")
    ).toBe(false);
    expect(res.attachedSkills.some((s) => s.title.includes("未选技法"))).toBe(
      false
    );
  });

  it("filters /, @ composer references and long/mystery attachments to selected entries only", async () => {
    const snapshot = makeSnapshot();
    const index = toIndexSnapshot(snapshot);

    const shortBook = {
      id: "book-short",
      title: "短篇",
      bookType: "short",
      genre: "悬疑",
      status: "editing",
      linkedMaterialIdsByKind: {
        character: [],
        gimmick: [],
        plot: [],
        draft: [],
        other: []
      },
      linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
      linkedMaterialEntries: { "mat-lib-1": ["m-allowed"] },
      linkedSkillEntries: { "skill-lib-1": ["s-allowed"] },
      characterStructure: { format: "text", items: [] },
      plotStages: [],
      documents: [],
      draft: {
        id: "draft",
        title: "正文",
        sections: [],
        createdAt: NOW,
        updatedAt: NOW
      },
      createdAt: NOW,
      updatedAt: NOW
    } as unknown as Book;

    const shortSkills = creationSkillReferences(index, shortBook);
    expect(shortSkills.some((o) => o.label.includes("选中技法"))).toBe(true);
    expect(shortSkills.some((o) => o.label.includes("未选技法"))).toBe(false);
    const shortMaterials = creationMaterialReferences(index, shortBook);
    expect(shortMaterials.map((o) => o.label)).toEqual([
      "人物素材库 · 选中人物"
    ]);

    const longSummary = {
      id: "longbook_1",
      title: "长篇",
      bookType: "long",
      genre: "悬疑",
      status: "editing",
      linkedMaterialIdsByKind: {
        character: [],
        gimmick: [],
        plot: [],
        draft: [],
        other: []
      },
      linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
      linkedMaterialEntries: { "mat-lib-1": ["m-allowed"] },
      linkedSkillEntries: { "skill-lib-1": ["s-allowed"] },
      createdAt: NOW,
      updatedAt: NOW
    } as unknown as LongBookSummary;

    const longAtt = buildLongLibraryAttachmentsForProfile(
      longSummary,
      snapshot,
      {} as never
    );
    expect(longAtt.attachedSkills.map((s) => s.id)).toEqual([
      "skill:skill-lib-1:s-allowed"
    ]);
    expect(longAtt.attachedMaterials.map((m) => m.id)).toEqual([
      "material:mat-lib-1:m-allowed"
    ]);

    const longSkillRefs = longSkillReferences(index, longSummary, {} as never);
    expect(longSkillRefs.some((o) => o.label.includes("选中技法"))).toBe(true);
    expect(longSkillRefs.some((o) => o.label.includes("未选技法"))).toBe(false);
    const longMatRefs = longMaterialReferences(index, longSummary, {} as never);
    expect(longMatRefs.map((o) => o.label)).toEqual(["人物素材库 · 选中人物"]);

    const mysteryManifest = {
      kind: "deepwrite.mystery-book",
      schemaVersion: 1,
      id: "mys_1",
      title: "迷雾",
      genre: "硬核推理",
      status: "editing",
      boardSpec: {
        playerCount: 6,
        actCountTarget: 3,
        narrativePerson: "second",
        summary: ""
      },
      linkedMaterialIds: [],
      linkedSkillIds: [],
      linkedMaterialEntries: { "mat-lib-1": ["m-allowed"] },
      linkedSkillEntries: { "skill-lib-1": ["s-allowed"] },
      truthDocuments: [],
      roles: [],
      acts: [],
      clueRounds: [],
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW
    } as unknown as MysteryBookManifest;

    const mysteryRefs = buildMysteryReferenceOptions(index, mysteryManifest);
    expect(mysteryRefs.availableSkills.map((o) => o.id)).toEqual([
      "skill:skill-lib-1:s-allowed"
    ]);
    expect(mysteryRefs.availableMaterials.map((o) => o.id)).toEqual([
      "material:mat-lib-1:m-allowed"
    ]);

    const fakeApi = {
      catalog: {
        index: async () => index,
        readDocument: async (input: {
          projectId: string;
          documentId?: string;
        }) => {
          const lib =
            snapshot.skills.find((l) => l.id === input.projectId) ??
            snapshot.materials.find((l) => l.id === input.projectId);
          const entry = lib?.entries.find((e) => e.id === input.documentId);
          return { content: entry?.body ?? "" };
        }
      }
    };
    const mysteryAtt = await resolveMysteryAttachedLibraries(
      fakeApi as never,
      mysteryManifest
    );
    expect(mysteryAtt.attachedSkills.map((s) => s.id)).toEqual([
      "skill:skill-lib-1:s-allowed"
    ]);
    expect(mysteryAtt.attachedMaterials.map((m) => m.id)).toEqual([
      "material:mat-lib-1:m-allowed"
    ]);
  });
});

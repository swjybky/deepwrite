import { describe, expect, it } from "vitest";
import {
  builtinRefineSkillReferenceOption,
  composerReferenceGroups,
  findComposerReferenceMatch,
  insertComposerReference
} from "./composerReferences";

describe("composer references", () => {
  it("detects skill and material triggers at the caret", () => {
    expect(findComposerReferenceMatch("/剧情", 3)).toEqual({
      trigger: "/",
      start: 0,
      caret: 3,
      query: "剧情"
    });
    expect(findComposerReferenceMatch("参考@人物", 5)).toEqual({
      trigger: "@",
      start: 2,
      caret: 5,
      query: "人物"
    });
  });

  it("does not treat URLs, email addresses, or completed tokens as triggers", () => {
    expect(findComposerReferenceMatch("https://example.com", 19)).toBeNull();
    expect(findComposerReferenceMatch("name@example", 12)).toBeNull();
    expect(findComposerReferenceMatch("/剧情 后续", 6)).toBeNull();
  });

  it("replaces the active query and keeps surrounding text", () => {
    const match = findComposerReferenceMatch("请使用 /剧 完成", 6);
    expect(match).not.toBeNull();
    expect(
      insertComposerReference("请使用 /剧 完成", match!, "剧情库 · 节奏设计")
    ).toEqual({
      value: "请使用 /剧情库 · 节奏设计 完成",
      caret: 15
    });
  });

  it("detects the team member trigger only when it is enabled", () => {
    const triggers = ["/", "@", "#"] as const;
    expect(findComposerReferenceMatch("请 #文风", 5, triggers)).toEqual({
      trigger: "#",
      start: 2,
      caret: 5,
      query: "文风"
    });
    expect(findComposerReferenceMatch("请 #文风", 5)).toBeNull();
    expect(findComposerReferenceMatch("/剧情 #", 4, triggers)).toBeNull();
    expect(findComposerReferenceMatch("/剧情 #", 5, triggers)).toMatchObject({
      trigger: "#",
      query: ""
    });
  });

  it("does not treat C#, fragments or completed team mentions as triggers", () => {
    const triggers = ["/", "@", "#"] as const;
    expect(findComposerReferenceMatch("C#", 2, triggers)).toBeNull();
    expect(findComposerReferenceMatch("page#top", 8, triggers)).toBeNull();
    expect(findComposerReferenceMatch("#文风 润色", 6, triggers)).toBeNull();
  });

  it("inserts a team member reference with the # prefix", () => {
    const value = "请 #文";
    const match = findComposerReferenceMatch(value, 5, ["/", "@", "#"]);
    expect(insertComposerReference(value, match!, "文风润色师")).toEqual({
      value: "请 #文风润色师 ",
      caret: 9
    });
  });
});

import { computed } from "vue";
import { locale } from "../i18n";
import { creationSkillReferences } from "./shortLibraryReferences";
import { longSkillReferences } from "./longLibraryReferences";
import { graphCounts, withWorkGraphSkills } from "./workGraphBuiltinSkills";
import type { Book, LongBookSummary } from "@deepwrite/contracts/renderer";

it("pins search aliases ahead of linked skills and keeps matching slash phrases open", () => {
  const builtin = builtinRefineSkillReferenceOption("zh-CN");
  const options = [{ id: "user", label: "manual", detail: "" }, builtin];
  expect(composerReferenceGroups(options, "MANUAL")[0]?.items).toEqual([
    builtin,
    options[0]
  ]);
  for (const query of ["/Refine ", "/refine Manuscript"])
    expect(
      findComposerReferenceMatch(query, query.length, ["/"], null, options)
        ?.query
    ).toBe(query.slice(1));
  for (const query of ["/ Refine", "/refine unknown"])
    expect(
      findComposerReferenceMatch(query, query.length, ["/"], null, options)
    ).toBeNull();
});

describe("built-in graph commands", () => {
  it("keeps keyboard offsets contiguous and pinned commands first", () => {
    const entries = withWorkGraphSkills("script", "book", [
      { id: "user", label: "Personal", detail: "skill" }
    ]);
    const groups = composerReferenceGroups([...entries].reverse(), "");
    expect(groups.map((g) => g.offset)).toEqual([0, 4]);
    expect(groups[0]!.items.every((s) => s.pinned && s.isBuiltin)).toBe(true);
    expect(groups[1]!.items[0]).toMatchObject({
      groupKey: "bound-skills",
      id: "user"
    });
    expect(composerReferenceGroups(entries, "personal")[0]!.offset).toBe(0);
  });
  it("reacts to language and graph counts even with no libraries", () => {
    const before = locale.value;
    try {
      const options = computed(() =>
        creationSkillReferences(null, {
          id: "book",
          bookType: "script"
        } as Book)
      );
      for (const lang of ["zh-CN", "en-US"] as const) {
        locale.value = lang;
        for (const query of ["map", "地理", "SCENE"]) {
          const matches = composerReferenceGroups(options.value, query);
          expect(matches[0]?.items[0]).toMatchObject({
            label: lang === "zh-CN" ? "生成场景地理图" : "generate-scene-map",
            groupLabel:
              lang === "zh-CN" ? "内置图谱技能" : "Built-in Graph Skills"
          });
        }
      }
      graphCounts.set("book", [
        {
          kind: "world_map",
          id: "graph_map",
          nodeCount: 2,
          edgeCount: 0,
          title: "Map",
          updatedAt: "",
          order: 0
        }
      ]);
      expect(
        options.value.find(
          (item) => item.builtinSkillId === "builtin.work_graph.scene_map"
        )?.detail
      ).toContain("pinned");
      expect(
        longSkillReferences(null, { id: "long" } as LongBookSummary, null, true)
      ).toHaveLength(5);
      expect(
        creationSkillReferences(
          null,
          { id: "book", bookType: "short" } as Book,
          undefined,
          "draft"
        )
      ).toHaveLength(5);
      for (const domain of [
        "academic",
        "wemedia",
        "library",
        "subagentAuthoring"
      ])
        expect(withWorkGraphSkills(domain, "book", [])).toEqual([]);
    } finally {
      graphCounts.delete("book");
      locale.value = before;
    }
  });
  it("retains a multiword skill query only while matching", () => {
    const skills = [{ id: "s", label: "Library · Plot", detail: "" }];
    expect(
      findComposerReferenceMatch("/Library ·", 10, ["/"], null, skills)?.query
    ).toBe("Library ·");
    expect(
      findComposerReferenceMatch("/Library other", 14, ["/"], null, skills)
    ).toBeNull();
  });
});

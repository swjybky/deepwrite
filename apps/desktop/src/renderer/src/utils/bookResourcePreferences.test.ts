import { describe, expect, it } from "vitest";
import type { ResourceTreeSection } from "../types/workspace";
import {
  applyBookResourcePreferences,
  parseBookResourcePreferences
} from "./bookResourcePreferences";

const resourceSections: ResourceTreeSection[] = [
  {
    id: "creation",
    label: "创作空间",
    icon: "book",
    nodes: [
      { id: "short-mist", label: "雾港回声 · 短篇", icon: "book" },
      { id: "book-mist-harbor", label: "雾港来信", icon: "book" }
    ]
  },
  {
    id: "skill",
    label: "技能库",
    icon: "library",
    nodes: [
      { id: "official-skills", label: "官方通用技能库", icon: "library" },
      { id: "my-skills", label: "我的技能库", icon: "folder" }
    ]
  },
  {
    id: "material",
    label: "素材库",
    icon: "archive",
    nodes: [
      { id: "mist-materials", label: "雾港素材库", icon: "archive" },
      { id: "writing-clips", label: "写作摘录", icon: "folder" }
    ]
  }
];

describe("book resource preferences", () => {
  it("keeps valid names and library bindings", () => {
    const preferences = parseBookResourcePreferences(
      JSON.stringify({
        "book-mist-harbor": {
          label: "  新书名  ",
          skillLibraryIds: ["my-skills", "missing", "my-skills"],
          materialLibraryIds: ["mist-materials"]
        },
        missing: { removed: true }
      }),
      resourceSections
    );

    expect(preferences).toEqual({
      "book-mist-harbor": {
        label: "新书名",
        skillLibraryIds: ["my-skills"],
        materialLibraryIds: ["mist-materials"]
      }
    });
  });

  it("renames, binds and removes books without changing library sections", () => {
    const sections = applyBookResourcePreferences(resourceSections, {
      "short-mist": { removed: true },
      "book-mist-harbor": {
        label: "潮声来信",
        skillLibraryIds: ["official-skills"],
        materialLibraryIds: ["writing-clips"]
      }
    });

    expect(sections[0]?.nodes.map((node) => node.label)).toEqual(["潮声来信"]);
    expect(sections[0]?.nodes[0]?.boundSkillLibraryIds).toEqual([
      "official-skills"
    ]);
    expect(sections[0]?.nodes[0]?.boundMaterialLibraryIds).toEqual([
      "writing-clips"
    ]);
    expect(sections[1]).toBe(resourceSections[1]);
    expect(sections[2]).toBe(resourceSections[2]);
  });
});

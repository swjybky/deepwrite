import { describe, expect, it } from "vitest";
import type { LongWorkspaceRuntimeContext } from "@deepwrite/contracts";
import {
  buildLongFixedContextLines,
  buildLongFollowUpContextLines,
  renderExternalLongWorkspaceContext
} from "./prompts-long";
import { buildLongWorkspaceRules } from "./prompts-long-rules";
import { renderLongCurrentPosition } from "./prompts-long-position";
import { renderLongWorldbuildingDirectory } from "./prompts-long-directory";
import { workspace } from "./long-agent-tools.test-support";

function context(
  activeRoot: LongWorkspaceRuntimeContext["activeRoot"]
): LongWorkspaceRuntimeContext {
  const current = workspace("long", activeRoot, "chapter_one");
  if (activeRoot === "worldbuilding")
    current.worldbuildingFocus = {
      categoryId: "world_rules",
      categoryTitle: "世界规则",
      format: "text",
      currentStage: { kind: "text", title: "世界规则" }
    };
  if (activeRoot === "character_design")
    current.characterFocus = {
      characterId: "character_alice",
      characterName: "林岚",
      group: "protagonist",
      currentDocument: { kind: "relationships", title: "人物关系" }
    };
  if (activeRoot === "plot_design")
    current.plotFocus = {
      section: "plot_point",
      volumeId: "volume_one",
      volumeTitle: "第一卷",
      arcId: "arc_one",
      arcTitle: "主线"
    };
  return current;
}

describe("long workspace context on every turn", () => {
  it.each([
    "worldbuilding",
    "character_design",
    "plot_design",
    "draft",
    "continuity_ledger"
  ] as const)(
    "renders the same current position on first and later %s turns",
    (root) => {
      const current = context(root);
      const position = renderLongCurrentPosition(current);
      expect(buildLongFixedContextLines(current)).toContain(position);
      expect(buildLongFollowUpContextLines(current)).toContain(position);
      expect(position).toContain("read");
      expect(position).not.toContain("file_");
      expect(position).toMatchSnapshot();
      expect(buildLongFollowUpContextLines(current).join("\n")).not.toContain(
        "【list 范围规则】"
      );
    }
  );

  it("uses the selected plot chapter for external agents and falls back to volumes when none is selected", () => {
    const current = workspace("long", "plot_design");
    current.plotFocus = {
      section: "chapter_card",
      volumeId: "volume_one",
      volumeTitle: "第一卷",
      chapterCardId: "chapter_one",
      chapterCardTitle: "第一章"
    };
    const externalPlot = renderExternalLongWorkspaceContext(current, false);
    expect(externalPlot).toContain("当前阶段：剧情");
    expect(externalPlot).toContain('read(id="chapter_one", document="card")');
    expect(
      renderExternalLongWorkspaceContext(context("draft"), true)
    ).toContain("Current stage: manuscript");
    delete current.plotFocus;
    const directory = renderExternalLongWorkspaceContext(current, false);
    expect(directory).toContain("scope_id=volume_one");
    expect(directory).not.toContain("chapter_one");
  });

  it("updates a follow-up after switching to a same-named character", () => {
    const current = context("character_design");
    current.navigation.characters.push({
      id: "character_other",
      name: "林岚",
      group: "protagonist",
      order: 2
    });
    const before = buildLongFollowUpContextLines(current).at(-1);
    current.characterFocus = {
      ...current.characterFocus!,
      characterId: "character_other",
      currentDocument: { kind: "current_state", title: "当前状态" }
    };
    const after = buildLongFollowUpContextLines(current).at(-1);
    expect(before).toContain("id=character_alice, document=relationships");
    expect(after).toContain("id=character_other, document=current_state");
    expect(after).not.toContain("id=character_alice");
  });

  it("locates an omitted worldbuilding item through its explicit id", () => {
    const current = context("worldbuilding");
    current.worldbuildingFocus = {
      categoryId: "world_factions",
      categoryTitle: "势力",
      format: "list",
      currentStage: {
        kind: "item",
        title: "守夜人",
        itemId: "worlditem_omitted"
      }
    };
    expect(renderLongCurrentPosition(current)).toContain(
      "read（id=worlditem_omitted）"
    );
  });

  it("documents LIFO ledger deletion with mandatory manual confirmation and review_commit_id in both locales", () => {
    const zh = buildLongWorkspaceRules("zh-CN");
    expect(zh).toContain("delete(id=<最新 commit_id>)");
    expect(zh).toContain("review_commit_id");
    expect(zh).toContain("强制人工确认");
    expect(zh).toContain("LIFO");

    const en = buildLongWorkspaceRules("en-US");
    expect(en).toContain("delete(id=<latest commit_id>)");
    expect(en).toContain("review_commit_id");
    expect(en).toContain("mandatory manual confirmation");
    expect(en).toContain("LIFO");
  });

  it("keeps legacy title-only focus locations usable", () => {
    const current = context("worldbuilding");
    delete current.worldbuildingFocus!.categoryId;
    expect(renderLongCurrentPosition(current)).toContain("id=world_rules");
    const person = context("character_design");
    delete person.characterFocus!.characterId;
    expect(renderLongCurrentPosition(person)).toContain("id=character_alice");
  });

  it("bounds legacy oversized categories at rendering and reports the omitted entries", () => {
    const current = context("worldbuilding");
    const rendered = renderLongWorldbuildingDirectory(
      {
        categories: [
          {
            categoryId: "world_rules",
            title: "规则",
            order: 1,
            format: "list",
            itemCount: 201,
            omittedItemCount: 0,
            items: Array.from({ length: 201 }, (_, index) => ({
              itemId: `worlditem_${index + 1}`,
              title: `条目${index + 1}`,
              order: index + 1
            }))
          }
        ],
        omittedCategoryCount: 0
      },
      current.navigation
    );
    expect(rendered).toContain("item_id=worlditem_200；");
    expect(rendered).not.toContain("item_id=worlditem_201；");
    expect(rendered).toContain("另有 1 项未进入固定上下文");
    expect(rendered).toContain("scope_id=world_rules");
  });

  it("omits disabled worldbuilding categories, character types, characters, and focuses from prompt context", () => {
    const current = context("worldbuilding");
    current.navigation.worldbuilding = [
      {
        id: "world_rules",
        title: "世界规则",
        order: 1,
        format: "text",
        enabled: false
      },
      {
        id: "world_magic",
        title: "魔法体系",
        order: 2,
        format: "list",
        enabled: false
      },
      {
        id: "world_history",
        title: "编年史",
        order: 3,
        format: "text",
        enabled: true
      }
    ];
    current.worldbuildingDirectory = {
      categories: [
        {
          categoryId: "world_rules",
          title: "世界规则",
          order: 1,
          format: "text"
        },
        {
          categoryId: "world_magic",
          title: "魔法体系",
          order: 2,
          format: "list",
          itemCount: 1,
          omittedItemCount: 0,
          items: [
            {
              itemId: "worlditem_secret",
              title: "禁术",
              order: 1
            }
          ]
        },
        {
          categoryId: "world_history",
          title: "编年史",
          order: 3,
          format: "text"
        }
      ],
      omittedCategoryCount: 0
    };
    current.navigation.characterTypes = [
      { id: "protagonist", title: "主角", order: 1, enabled: false },
      { id: "major_supporting", title: "重要配角", order: 2, enabled: true }
    ];
    current.navigation.characters = [
      { id: "character_alice", name: "林岚", group: "protagonist", order: 1 },
      {
        id: "character_bob",
        name: "周沉",
        group: "major_supporting",
        order: 1
      }
    ];

    const fixed = buildLongFixedContextLines(current).join("\n");
    const followUp = buildLongFollowUpContextLines(current).join("\n");
    const external = renderExternalLongWorkspaceContext(current, false);

    for (const rendered of [fixed, followUp, external]) {
      expect(rendered).toContain("world_history");
      expect(rendered).toContain("编年史");
      expect(rendered).not.toContain("world_rules");
      expect(rendered).not.toContain("世界规则");
      expect(rendered).not.toContain("world_magic");
      expect(rendered).not.toContain("worlditem_secret");
      expect(rendered).not.toContain("禁术");
      expect(rendered).toContain("type_id=major_supporting");
      expect(rendered).not.toContain("type_id=protagonist");
      expect(rendered).not.toContain("character_alice");
      expect(rendered).not.toContain("林岚");
    }
    expect(fixed).toContain("character_bob");
    expect(fixed).toContain("周沉");

    const charContext = context("character_design");
    charContext.navigation.characterTypes = current.navigation.characterTypes;
    charContext.navigation.characters = current.navigation.characters;
    const charPosition = renderLongCurrentPosition(charContext);
    expect(charPosition).toContain("未选中人物文档");
    expect(charPosition).not.toContain("character_alice");
    expect(charPosition).not.toContain("林岚");
  });
});

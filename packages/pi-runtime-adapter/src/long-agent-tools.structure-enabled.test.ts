import {
  LongWorkspaceIndexSnapshotSchema,
  describe,
  documentExecutor,
  expect,
  file,
  fixtureWorldbuildingIndex,
  indexResult,
  it,
  longChapterCharacterContinuityFilePath,
  longChapterCharacterCurrentStateFileId,
  longChapterCharacterHistoryFileId,
  longCharacterCoreProfileFileId,
  longCharacterRelationshipsFileId,
  longTools,
  longWorldbuildingFileId,
  longWorldbuildingItemFileId,
  longWorldbuildingOverviewFileId,
  profile,
  resultText,
  toolByName,
  vi,
  workspace,
  type LongCommandExecutor,
  type LongWorkspaceIndexSnapshot
} from "./long-agent-tools.test-support";
import { longReferenceTargets } from "./long-agent-tools/reference-targets";

function buildStructureIndex(options: {
  worldDisabled: boolean;
  characterTypeDisabled: boolean;
}): LongWorkspaceIndexSnapshot {
  const base = structuredClone(fixtureWorldbuildingIndex());
  base.worldbuilding = base.worldbuilding.map((category) =>
    category.id === "world_magic"
      ? { ...category, enabled: !options.worldDisabled }
      : category
  );
  base.characterTypes = [
    { id: "protagonist", title: "主角", order: 1, enabled: true },
    {
      id: "major_supporting",
      title: "重要配角",
      order: 2,
      enabled: !options.characterTypeDisabled
    }
  ];
  base.characters.push({
    id: "character_bob",
    name: "周沉",
    group: "major_supporting",
    order: 1,
    aliases: ["阿沉"]
  });
  base.characterFiles.push({
    characterId: "character_bob",
    coreProfile: file(
      longCharacterCoreProfileFileId("character_bob"),
      "long/characters/bob/core-profile.md"
    ),
    relationships: file(
      longCharacterRelationshipsFileId("character_bob"),
      "long/characters/bob/relationships.md"
    )
  });
  base.chapters[0]!.characterContinuity = [
    {
      characterId: "character_alice",
      currentState: file(
        longChapterCharacterCurrentStateFileId(
          "chapter_one",
          "character_alice"
        ),
        longChapterCharacterContinuityFilePath(
          "chapter_one",
          "character_alice",
          "current-state.md"
        )
      ),
      history: file(
        longChapterCharacterHistoryFileId("chapter_one", "character_alice"),
        longChapterCharacterContinuityFilePath(
          "chapter_one",
          "character_alice",
          "history.md"
        )
      )
    },
    {
      characterId: "character_bob",
      currentState: file(
        longChapterCharacterCurrentStateFileId("chapter_one", "character_bob"),
        longChapterCharacterContinuityFilePath(
          "chapter_one",
          "character_bob",
          "current-state.md"
        )
      ),
      history: file(
        longChapterCharacterHistoryFileId("chapter_one", "character_bob"),
        longChapterCharacterContinuityFilePath(
          "chapter_one",
          "character_bob",
          "history.md"
        )
      )
    }
  ];
  return LongWorkspaceIndexSnapshotSchema.parse(base);
}

describe("long agent tools respect worldbuilding and characterType enabled flags", () => {
  it("blocks list, read, search, create, edit, and delete on disabled structures and restores access when re-enabled", async () => {
    let currentIndex = buildStructureIndex({
      worldDisabled: true,
      characterTypeDisabled: true
    });
    const contents: Record<string, string> = {
      [longWorldbuildingFileId("world_rules")]: "共同规则关键词。",
      [longWorldbuildingOverviewFileId("world_magic")]: "魔法概览关键词。",
      [longWorldbuildingItemFileId("worlditem_memory")]: "记忆代价关键词。",
      [longCharacterCoreProfileFileId("character_alice")]: "林岚档案关键词。",
      [longCharacterCoreProfileFileId("character_bob")]: "周沉档案关键词。",
      [longCharacterRelationshipsFileId("character_bob")]: "周沉关系关键词。",
      [longChapterCharacterCurrentStateFileId(
        "chapter_one",
        "character_alice"
      )]: "林岚当前状态关键词。",
      [longChapterCharacterCurrentStateFileId("chapter_one", "character_bob")]:
        "周沉当前状态关键词。",
      [longChapterCharacterHistoryFileId("chapter_one", "character_bob")]:
        "周沉历史关键词。"
    };
    const baseExecutor = vi.fn<LongCommandExecutor>(async (command) => {
      if (command.type === "long.search") {
        return {
          status: "accepted" as const,
          requestId: command.id,
          payload: {
            bookId: currentIndex.bookId,
            query: command.payload.query,
            scope: command.payload.scope,
            hits: [
              {
                fileId: longWorldbuildingFileId("world_rules"),
                path: "long/worldbuilding/rules.md",
                root: "worldbuilding" as const,
                title: "世界规则",
                start: 0,
                end: 3,
                snippet: "共同规则关键词。"
              },
              {
                fileId: longWorldbuildingItemFileId("worlditem_memory"),
                path: "long/worldbuilding/world_magic/items/worlditem_memory.md",
                root: "worldbuilding" as const,
                title: "魔法体系 / 记忆代价",
                start: 0,
                end: 3,
                snippet: "记忆代价关键词。"
              },
              {
                fileId: longCharacterCoreProfileFileId("character_alice"),
                path: "long/characters/alice/core-profile.md",
                root: "character_design" as const,
                title: "林岚 · 核心档案",
                start: 0,
                end: 3,
                snippet: "林岚档案关键词。"
              },
              {
                fileId: longCharacterCoreProfileFileId("character_bob"),
                path: "long/characters/bob/core-profile.md",
                root: "character_design" as const,
                title: "周沉 · 核心档案",
                start: 0,
                end: 3,
                snippet: "周沉档案关键词。"
              },
              {
                fileId: longChapterCharacterCurrentStateFileId(
                  "chapter_one",
                  "character_bob"
                ),
                path: longChapterCharacterContinuityFilePath(
                  "chapter_one",
                  "character_bob",
                  "current-state.md"
                ),
                root: "continuity_ledger" as const,
                title: "第一章 · 周沉 · 当前状态",
                start: 0,
                end: 3,
                snippet: "周沉当前状态关键词。"
              }
            ],
            nextCursor: null
          }
        };
      }
      if (command.type === "long.getWorkspaceIndex") {
        return indexResult(currentIndex);
      }
      return documentExecutor(currentIndex, contents)(command);
    });

    const tools = longTools({
      executor: baseExecutor,
      activeRoot: "worldbuilding",
      activeChapterCardId: "chapter_one",
      index: currentIndex
    });
    const list = toolByName(tools, "list");
    const read = toolByName(tools, "read");
    const search = toolByName(tools, "search");
    const create = toolByName(tools, "create");
    const edit = toolByName(tools, "edit");
    const del = toolByName(tools, "delete");

    // 1. list
    await expect(
      list.execute("list-world", {
        stage: "worldbuilding",
        scope_id: "world_magic"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      list.execute("list-world-item", {
        stage: "worldbuilding",
        scope_id: "worlditem_memory"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      list.execute("list-char-type", {
        stage: "character",
        scope_id: "major_supporting"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      list.execute("list-char", {
        stage: "character",
        scope_id: "character_bob"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      list.execute("list-char-continuity", {
        view: "continuity",
        scope_id: "character_bob"
      })
    ).rejects.toThrow("已关闭");
    const chapterContinuityList = resultText(
      await list.execute("list-chapter-continuity", {
        view: "continuity",
        scope_id: "chapter_one"
      })
    );
    expect(chapterContinuityList).toContain("character_alice");
    expect(chapterContinuityList).not.toContain("character_bob");

    // 2. read
    await expect(
      read.execute("read-world-cat", { id: "world_magic" })
    ).rejects.toThrow("已关闭");
    await expect(
      read.execute("read-world-item", { id: "worlditem_memory" })
    ).rejects.toThrow("已关闭");
    await expect(
      read.execute("read-char-profile", {
        id: "character_bob",
        document: "core_profile"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      read.execute("read-char-state", {
        id: "character_bob",
        document: "current_state",
        chapter_id: "chapter_one"
      })
    ).rejects.toThrow("已关闭");

    // 3. search filters out hits in disabled structures
    const searchText = resultText(
      await search.execute("search-disabled", { query: "关键词" })
    );
    expect(searchText).toContain("world_rules");
    expect(searchText).toContain("character_alice");
    expect(searchText).not.toContain("worlditem_memory");
    expect(searchText).not.toContain("character_bob");

    // 4. create
    await expect(
      create.execute("create-world-item", {
        kind: "worldbuilding_item",
        meta: { category_id: "world_magic", title: "新条" },
        content: "内容"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      create.execute("create-char", {
        kind: "character",
        meta: { name: "新配角", type_id: "major_supporting" },
        content: "档案"
      })
    ).rejects.toThrow("已关闭");
    await expect(
      create.execute("create-char-continuity", {
        kind: "continuity_character",
        meta: {
          chapter_card_id: "chapter_one",
          character_id: "character_bob",
          document: "current_state"
        },
        content: "新状态"
      })
    ).rejects.toThrow("已关闭");

    // 5. edit (including moving an enabled character into a disabled type)
    await expect(
      edit.execute("edit-world-item", {
        id: "worlditem_memory",
        meta: { title: "新名" }
      })
    ).rejects.toThrow("已关闭");
    await expect(
      edit.execute("edit-char-disabled", {
        id: "character_bob",
        meta: { name: "周沉改" }
      })
    ).rejects.toThrow("已关闭");
    await expect(
      edit.execute("edit-char-move-disabled", {
        id: "character_alice",
        meta: { type_id: "major_supporting" }
      })
    ).rejects.toThrow("已关闭");

    // 6. delete
    await expect(
      del.execute("delete-world-item", { id: "worlditem_memory" })
    ).rejects.toThrow("已关闭");
    await expect(
      del.execute("delete-char", { id: "character_bob" })
    ).rejects.toThrow("已关闭");
    await expect(
      del.execute("delete-char-continuity", {
        id: "character_bob",
        document: "current_state",
        chapter_id: "chapter_one"
      })
    ).rejects.toThrow("已关闭");

    // 7. reference targets exclude disabled structures
    const refs = await longReferenceTargets({
      workspace: workspace("long", "worldbuilding", "chapter_one"),
      profile: profile("long"),
      sessionId: "session_tools",
      runId: "run_tools",
      executor: baseExecutor
    });
    expect(refs.some((ref) => ref.locator === "world_rules")).toBe(true);
    expect(refs.some((ref) => ref.locator === "world_magic")).toBe(false);
    expect(refs.some((ref) => ref.locator === "worlditem_memory")).toBe(false);
    expect(
      refs.some((ref) => ref.locator === "character_bob/core_profile")
    ).toBe(false);

    // 8. Re-enabling both structures restores full access
    currentIndex = buildStructureIndex({
      worldDisabled: false,
      characterTypeDisabled: false
    });
    const reenabledTools = longTools({
      executor: baseExecutor,
      activeRoot: "worldbuilding",
      activeChapterCardId: "chapter_one",
      index: currentIndex
    });
    const rList = toolByName(reenabledTools, "list");
    const rRead = toolByName(reenabledTools, "read");
    const rSearch = toolByName(reenabledTools, "search");
    const rCreate = toolByName(reenabledTools, "create");
    const rEdit = toolByName(reenabledTools, "edit");
    const rDel = toolByName(reenabledTools, "delete");

    expect(
      resultText(
        await rList.execute("r-list-world", {
          stage: "worldbuilding",
          scope_id: "world_magic"
        })
      )
    ).toContain("worlditem_memory");
    expect(
      resultText(
        await rList.execute("r-list-char-type", {
          stage: "character",
          scope_id: "major_supporting"
        })
      )
    ).toContain("character_bob");
    expect(
      resultText(
        await rRead.execute("r-read-world", { id: "worlditem_memory" })
      )
    ).toContain("记忆代价关键词");
    expect(
      resultText(
        await rRead.execute("r-read-char", {
          id: "character_bob",
          document: "core_profile"
        })
      )
    ).toContain("周沉档案关键词");
    const reenabledSearch = resultText(
      await rSearch.execute("r-search", { query: "关键词" })
    );
    expect(reenabledSearch).toContain("worlditem_memory");
    expect(reenabledSearch).toContain("character_bob");
    expect(
      resultText(
        await rCreate.execute("r-create-char", {
          kind: "character",
          meta: { name: "新配角", type_id: "major_supporting" },
          content: "档案"
        })
      )
    ).toContain("提案");
    expect(
      resultText(
        await rEdit.execute("r-edit-move", {
          id: "character_alice",
          meta: { type_id: "major_supporting" }
        })
      )
    ).toContain("提案");
    expect(
      resultText(await rDel.execute("r-delete-char", { id: "character_bob" }))
    ).toContain("提案");
  });
});

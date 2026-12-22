import type {
  AgentRuntimeRef,
  RankBookRow,
  RankRadarReader
} from "@deepwrite/contracts";
import { describe, expect, it, vi } from "vitest";
import { chatNormalTask } from "./extras/agents/chat.test-support";
import { buildConversationRun, toolText } from "./extras/extras.test-support";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { buildQueryBookRanksTool } from "./rank-radar-tool";
import type { AgentRunInput } from "./runtime-types";
import { shortProfile, shortWorkspace } from "./short-agent-tools.test-support";

const NAME = "query_book_ranks";

function row(position: number): RankBookRow {
  return {
    bookId: `b${position}`,
    title: `书${position}`,
    author: "作者",
    intro: "简介",
    reads: 1000 - position,
    words: 10,
    finished: false,
    position,
    positionDelta: 0,
    updatedAt: 0,
    url: "",
    coverUrl: "",
    readsChange: 5,
    isNew: false
  };
}

function reader(
  updatedAt: number | null = new Date(2026, 11, 22, 0, 30).getTime()
): RankRadarReader {
  const summary = { bookCount: 40, heatChange: 0.1234, entryReads: 10 };
  return {
    board: vi.fn(async (target) => ({
      ...target,
      updatedAt,
      baselineDays: 7,
      hasUnreadableTitles: false,
      categories: [
        { categoryId: "1", categoryName: "甲", heat: 1, ...summary },
        { categoryId: "2", categoryName: "乙", heat: 9, ...summary }
      ]
    })),
    books: vi.fn(async () =>
      Array.from({ length: 40 }, (_, index) => row(index + 1))
    )
  };
}

async function query(params: object, source = reader()) {
  const result = await buildQueryBookRanksTool(source).execute(
    "call",
    params as never
  );
  return JSON.parse(toolText(result)) as Record<string, unknown>;
}

describe("query_book_ranks", () => {
  it("lists categories by heat, then the books of one category", async () => {
    expect(await query({ board: "female_new" })).toMatchObject({
      board: "女频新书榜",
      updated_at: "2026-12-22 00:30",
      change_days: 7,
      categories: [
        { category: "乙", top30_reads: 9, change_percent: 12.3 },
        { category: "甲", top30_reads: 1 }
      ]
    });
    const source = reader();
    const result = await query(
      { board: "male_read", category: " 甲 " },
      source
    );
    expect(result.books).toHaveLength(10);
    expect(source.books).toHaveBeenCalledWith({
      platform: "fanqie",
      board: "male_read",
      categoryId: "1"
    });
  });

  it("explains an unknown category and missing boards", async () => {
    await expect(
      query({ board: "female_new", category: "丙" })
    ).rejects.toThrow("可选：乙、甲");
    await expect(query({ board: "female_new" }, reader(null))).rejects.toThrow(
      "风向标"
    );
  });

  it("reaches chats and local agents only when boards were saved", () => {
    const names = (rankRadar?: RankRadarReader) =>
      buildConversationRun(
        chatNormalTask(),
        rankRadar ? { rankRadar } : {}
      ).tools.map(({ name }) => name);
    expect(names()).not.toContain(NAME);
    expect(names(reader())).toContain(NAME);

    const input = {
      runId: "run",
      sessionId: "session",
      prompt: "",
      agentProfile: shortProfile(),
      writingCommandExecutor: vi.fn(),
      workspaceContext: { shortWorkspace: shortWorkspace() }
    } as unknown as AgentRunInput;
    const external = (rankRadar?: RankRadarReader) =>
      createExternalAgentWritingTools(
        rankRadar ? { ...input, rankRadar } : input,
        {} as AgentRuntimeRef,
        vi.fn(),
        vi.fn()
      ).tools.map(({ name }) => name);
    expect(external()).not.toContain(NAME);
    expect(external(reader())).toContain(NAME);
  });
});

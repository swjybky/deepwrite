import { describe, expect, it, vi } from "vitest";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type Api,
  type JsonObject,
  type Model
} from "@earendil-works/pi-ai";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  DEFAULT_DECOMPOSITION_PROFILE,
  DecompositionResolvedInputSchema,
  type DecompositionSubmitInput,
  type ExtrasAgentResolvedTaskOf
} from "@deepwrite/contracts";
import { buildSpawnSubagentTool } from "../../../subagent-runtime";
import type { ExtrasAgentRunServices } from "../../definition";
import { longBookDecompositionAgent } from "./definition";

const TOOL = "submit_chapter_reading";
/** Ends a loop the child itself does not end, so a regression fails fast. */
const HARNESS_LIMIT = 300;

function readingTask(chapters: number) {
  const unit = (dependencies: string[] = []) => ({
    phase: "read",
    status: "running",
    attempts: 0,
    inputRevision: "revision_1",
    dependencies,
    updatedAt: "2026-12-23T00:00:00.000Z"
  });
  const ids = Array.from(
    { length: chapters },
    (_, index) => `reading:chapter_${index + 1}`
  );
  const task: ExtrasAgentResolvedTaskOf<"long-book-decomposition"> = {
    agentId: "long-book-decomposition",
    profile: DEFAULT_DECOMPOSITION_PROFILE,
    input: DecompositionResolvedInputSchema.parse({
      jobId: "job_test",
      phase: "read",
      unitIds: ["chunk:1"],
      outputVersion: 1,
      attemptId: "attempt_test",
      mode: "continuation",
      modelId: "model_test",
      thinkingLevel: "off",
      inputBudget: 60_000,
      contextWindow: 1_000_000,
      maxTokens: 384_000,
      units: {
        "chunk:1": unit(ids),
        ...Object.fromEntries(ids.map((id) => [id, unit()]))
      }
    })
  };
  return { task, ids };
}

const chapterItem = (order: number): JsonObject => ({
  unitId: `reading:chapter_${order}`,
  data: {
    card: {
      chunkId: "chunk:1",
      chapters: [
        {
          chapterId: `chapter_${order}`,
          order,
          title: `第${order}章`,
          summary: "雨夜发现铜铃。",
          events: [],
          characters: []
        }
      ]
    }
  }
});

/** One reader child through the real spawn tool, driven by scripted calls. */
async function runReader(
  chapters: number,
  /** Arguments of the nth submission, or undefined to end with a handoff. */
  script: (turn: number) => JsonObject | undefined
) {
  const { task, ids } = readingTask(chapters);
  const submit = vi.fn(async (input: DecompositionSubmitInput) => ({
    id: `receipt_${input.unitId.replaceAll(":", "_")}`,
    jobId: input.jobId,
    outputVersion: input.outputVersion,
    unitId: input.unitId,
    inputRevision: input.inputRevision,
    refs: [],
    savedAt: "2026-12-23T00:00:00.000Z"
  }));
  const services: ExtrasAgentRunServices = {
    runId: "run_test",
    sessionId: "session_test",
    localFaux: false,
    decompositionSubmit: submit,
    decompositionQuery: async () => ({
      content: "【阅读块 chunk:1】雨夜原文",
      nextCursor: null,
      totalCharacters: 12
    })
  };
  const orchestration = longBookDecompositionAgent.orchestration!(
    task,
    services
  );
  const faux = fauxProvider({
    api: `runaway-${Math.random()}`,
    provider: `runaway-${Math.random()}`,
    tokensPerSecond: 0,
    models: [{ id: "child-model", name: "Child" }]
  });
  faux.setResponses(
    Array.from({ length: HARNESS_LIMIT }, (_, turn) => {
      const args = script(turn);
      return args && turn < HARNESS_LIMIT - 1
        ? fauxAssistantMessage(fauxToolCall(TOOL, args), {
            stopReason: "toolUse"
          })
        : fauxAssistantMessage(fauxText("交接完成。"));
    })
  );
  const models = createModels();
  models.setProvider(faux.provider);
  const results: string[] = [];
  const spawn = buildSpawnSubagentTool({
    parentSessionId: "parent-session",
    model: faux.getModel("child-model") as Model<Api>,
    thinkingLevel: "off",
    streamFn: models.streamSimple.bind(models) as StreamFn,
    definitions: orchestration.definitions,
    buildChildTools: () => [],
    prepareChild: orchestration.prepareChild,
    workspaceAccess: "none"
  });
  const result = await spawn!.execute(
    "parent-call",
    { subagent_id: "reader", task: "通读 chunk:1" } as never,
    undefined,
    (update) => {
      const details = update.details as {
        progress?: { type: string; activity?: Record<string, unknown> };
      };
      const activity = details.progress?.activity;
      if (activity?.type === "tool_completed")
        results.push(String(activity.resultSummary));
    }
  );
  const text = result.content.find((item) => item.type === "text");
  return {
    summary: text?.type === "text" ? text.text : "",
    results,
    requests: () => faux.state.callCount,
    submitted: () =>
      submit.mock.calls.filter(([{ unitId }]) => unitId.startsWith("reading:"))
        .length,
    saved: ids.filter((id) => task.input.units[id]!.status === "done")
  };
}

describe("decomposition reader runaway", () => {
  it("stops a child that keeps calling the submission tool without arguments", async () => {
    const child = await runReader(15, (turn) =>
      turn < 3 ? { items: [chapterItem(turn + 1)] } : {}
    );
    expect(child.requests()).toBe(3 + 12);
    // Chapters saved before the loop stay saved for the next package.
    expect(child.saved).toHaveLength(3);
    expect(child.summary).toContain("连续 12 轮工具调用全部失败");
    expect(child.results[3]).toContain("必须传 items 数组");
    expect(child.results[3]).toContain("仍未保存：reading:chapter_4");
    expect(child.results[7]).toContain("停止提交，在最终回复中列出未保存单元");
  });

  it.each([
    ["an empty list", () => ({ items: [] })],
    ["the same saved chapter", () => ({ items: [chapterItem(1)] })],
    ["items without data", () => ({ items: [{ unitId: "reading:chapter_1" }] })]
  ])("stops a child that keeps sending %s", async (_name, args) => {
    const child = await runReader(15, args);
    expect(child.requests()).toBeLessThanOrEqual(13);
    expect(child.submitted()).toBeLessThanOrEqual(1);
    expect(child.summary).toContain("已提前停止");
    // The advice written for the model stays out of what the user reads.
    expect(child.summary).not.toContain("已连续");
  });

  it("tells a child whose chapters are all saved to stop calling the tool", async () => {
    const child = await runReader(2, (turn) =>
      turn < 2
        ? { items: [chapterItem(turn + 1)] }
        : turn === 2
          ? {}
          : undefined
    );
    expect(child.saved).toHaveLength(2);
    expect(child.results[1]).toContain("不要再调用本工具");
    expect(child.results[2]).toContain("不要再调用本工具");
    expect(child.summary).toBe("交接完成。");
  });

  it("lets a slow child with recoverable mistakes finish the largest block", async () => {
    // Four rejected calls before every chapter: 100 turns, far past the 68 of
    // the slowest healthy reader in field logs.
    const child = await runReader(20, (turn) => {
      const chapter = Math.floor(turn / 5) + 1;
      if (chapter > 20) return undefined;
      return turn % 5 < 4 ? {} : { items: [chapterItem(chapter)] };
    });
    expect(child.saved).toHaveLength(20);
    expect(child.summary).toBe("交接完成。");
  });

  it("caps a child that alternates between mistakes and progress", async () => {
    const child = await runReader(20, (turn) =>
      turn % 10 < 9 ? {} : { items: [chapterItem((turn + 1) / 10)] }
    );
    expect(child.requests()).toBe(120);
    expect(child.saved).toHaveLength(12);
    expect(child.summary).toContain("已调用工具 120 轮仍未结束");
  });
});

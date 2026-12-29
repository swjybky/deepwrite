import { describe, expect, it } from "vitest";
import type { AgentUsage, ModelConfig } from "@deepwrite/contracts";
import type { ChatMessage } from "../types/conversation";
import { parseStoredMessage } from "../composables/agent-conversation/parse-message";
import {
  contextTokensFromUsage,
  createContextWindowMeasurement,
  formatContextPercentage,
  formatCompactContextTokens,
  formatContextTokens,
  latestExternalAgentContext,
  latestModelContextTokens
} from "./contextWindowUsage";

const model: ModelConfig = {
  id: "model-config-1",
  label: "Example Writer",
  provider: "example",
  modelId: "writer-1",
  api: "openai-responses",
  baseUrl: "https://api.example.test/v1",
  reasoning: true,
  defaultThinkingLevel: "medium",
  thinkingLevelOptions: ["low", "medium", "high"],
  temperatureOptions: [0.1, 0.7, 1],
  hasApiKey: true
};

const runtime = {
  provider: model.provider,
  model: model.modelId,
  mode: "provider" as const,
  configId: model.id
};

function usage(totalTokens: number, inputTokens = totalTokens): AgentUsage {
  return {
    inputTokens,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens
  };
}

function assistantMessage(
  id: string,
  totalTokens: number,
  overrides: Partial<ChatMessage> = {}
): ChatMessage {
  return {
    id,
    role: "assistant",
    content: "完成",
    createdAt: "2026-08-28T08:00:00.000Z",
    status: "completed",
    runtime,
    usage: usage(totalTokens),
    ...overrides
  };
}

describe("context window usage", () => {
  it("uses totalTokens and falls back to provider token components", () => {
    expect(contextTokensFromUsage(usage(345))).toBe(345);
    expect(
      contextTokensFromUsage({
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 4,
        totalTokens: 0
      })
    ).toBe(154);
    expect(contextTokensFromUsage(usage(0))).toBeUndefined();
  });

  it("reads only the latest matching main-model call without accumulating", () => {
    const messages: ChatMessage[] = [
      assistantMessage("first", 120),
      assistantMessage("second", 260, {
        subagentRuns: [
          {
            parentToolCallId: "tool-1",
            subagentRunId: "subagent-run-1",
            subagentId: "researcher",
            name: "Researcher",
            task: "查资料",
            status: "completed",
            runtime,
            toolCalls: [],
            processingSteps: [],
            startedAt: "2026-08-28T08:00:00.000Z",
            completedAt: "2026-08-28T08:01:00.000Z",
            usage: usage(9_999)
          }
        ]
      })
    ];

    expect(latestModelContextTokens(messages, model)).toBe(260);
  });

  it("ignores calls from a different config, provider, or model", () => {
    const messages = [
      assistantMessage("matching", 240),
      assistantMessage("other-config", 600, {
        runtime: { ...runtime, configId: "model-config-2" }
      }),
      assistantMessage("other-provider", 700, {
        runtime: { ...runtime, provider: "another" }
      }),
      assistantMessage("other-model", 800, {
        runtime: { ...runtime, model: "writer-2" }
      })
    ];

    expect(latestModelContextTokens(messages, model)).toBe(240);
  });

  it("retains the prior real value while streaming, then clears on zero terminal usage", () => {
    const previous = assistantMessage("previous", 240);
    const streaming = assistantMessage("streaming", 0, {
      status: "streaming"
    });
    delete streaming.usage;
    expect(latestModelContextTokens([previous, streaming], model)).toBe(240);

    const completed = { ...streaming, status: "completed" as const };
    expect(
      latestModelContextTokens([previous, completed], model)
    ).toBeUndefined();
  });

  it("uses the latest live observation across tool turns and compaction", () => {
    const message = assistantMessage("running", 100, {
      status: "streaming",
      contextCompactions: [
        {
          id: "compaction",
          status: "completed",
          reason: "threshold",
          createdAt: "2026-08-28T08:00:00.000Z",
          tokensAfter: 80
        }
      ]
    });
    message.contextTokens = 80;
    expect(latestModelContextTokens([message], model)).toBe(80);

    message.contextTokens = 120;
    expect(latestModelContextTokens([message], model)).toBe(120);

    message.contextTokens = 0;
    expect(latestModelContextTokens([message], model)).toBeUndefined();
  });

  it.each(["prune", "summary"] as const)(
    "restores the post-run %s measurement even when saved terminal usage is stale",
    (level) => {
      const saved = assistantMessage("compacted", 100_000, {
        contextTokens: 100_000,
        contextCompactions: [
          {
            id: "post-run-compaction",
            status: "completed",
            reason: "idle",
            level,
            createdAt: "2026-08-28T08:00:00.000Z",
            tokensBefore: 100_000,
            tokensAfter: 30_000
          }
        ]
      });
      const restored = parseStoredMessage(JSON.parse(JSON.stringify(saved)));
      if (!restored) throw new Error("Stored message did not parse");

      expect(latestModelContextTokens([restored], model)).toBe(30_000);
      expect(restored.usage?.totalTokens).toBe(100_000);
    }
  );

  it.each(["running", "failed"] as const)(
    "keeps the measured value when a post-run compaction is %s",
    (status) => {
      const message = assistantMessage("uncompacted", 100_000, {
        contextTokens: 100_000,
        contextCompactions: [
          {
            id: "unfinished-compaction",
            status,
            reason: "idle",
            createdAt: "2026-08-28T08:00:00.000Z",
            tokensAfter: 30_000
          }
        ]
      });

      expect(latestModelContextTokens([message], model)).toBe(100_000);
    }
  );

  it.each([
    [0, 1000, "0%"],
    [1, 128000, "<0.1%"],
    [1, 3, "33.3%"],
    [1000, 1000, "100%"],
    [1250, 1000, "125%"]
  ] as const)("labels %i of %i tokens as %s", (used, limit, label) => {
    const measurement = createContextWindowMeasurement(used, limit)!;
    expect(formatContextPercentage(measurement.usedPercentage)).toBe(label);
  });

  it.each([
    [undefined, 1000],
    [1, undefined],
    [1, 0],
    [1, -100],
    [-1, 1000],
    [Number.NaN, 1000],
    [1, Infinity]
  ])("hides an unknown or invalid measurement (%s / %s)", (used, limit) => {
    expect(createContextWindowMeasurement(used, limit)).toBeUndefined();
  });

  it("clamps only the ring drawing when usage exceeds the context window", () => {
    expect(createContextWindowMeasurement(300_000, 272_000)).toEqual({
      usedTokens: 300_000,
      contextWindow: 272_000,
      usedPercentage: (300_000 / 272_000) * 100,
      remainingPercentage: 0,
      drawRatio: 1
    });
  });

  it("formats tooltip percentages and exact token counts", () => {
    expect(formatContextPercentage(5)).toBe("5%");
    expect(formatContextPercentage(5.25)).toBe("5.3%");
    expect(formatContextPercentage(0.02)).toBe("<0.1%");
    expect(formatContextTokens(272_000)).toBe("272,000");
  });

  it("formats compact token counts for the usage panel", () => {
    expect(formatCompactContextTokens(950)).toBe("950");
    expect(formatCompactContextTokens(1_500)).toBe("1.5K");
    expect(formatCompactContextTokens(502_000)).toBe("502K");
    expect(formatCompactContextTokens(1_048_576)).toBe("1M");
    expect(formatCompactContextTokens(2_560_000)).toBe("2.6M");
  });

  it("reads the latest external agent context, preferring its own window", () => {
    const antigravity = {
      provider: "antigravity",
      model: "gemini-3-pro",
      mode: "provider" as const
    };
    const messages: ChatMessage[] = [
      {
        id: "a1",
        role: "assistant",
        content: "",
        createdAt: "2026-12-13T00:00:00.000Z",
        runtime: antigravity,
        contextTokens: 502_000,
        contextWindow: 512_000
      },
      {
        id: "u1",
        role: "user",
        content: "",
        createdAt: "2026-12-13T00:01:00.000Z"
      },
      {
        id: "a2",
        role: "assistant",
        content: "",
        createdAt: "2026-12-13T00:02:00.000Z",
        status: "streaming",
        runtime: antigravity
      }
    ];
    expect(latestExternalAgentContext(messages, "antigravity")).toEqual({
      usedTokens: 502_000,
      contextWindow: 512_000
    });
    expect(latestExternalAgentContext(messages, "official-agent")).toBe(
      undefined
    );
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { createEnvelope } from "@deepwrite/contracts";
import { useAgentConversation } from "./useAgentConversation";

function createTestConversation(idleTimeoutMs = 1_000) {
  const abort = vi.fn(async (ids: { sessionId: string; runId: string }) => ({
    ...ids,
    pendingRemoteConfirmation: true
  }));
  const prompt = vi.fn(async (payload: { sessionId: string }) => ({
    sessionId: payload.sessionId,
    runId: "run-1",
    runtime: {
      provider: "official-agent",
      model: "claude-sonnet-4-5",
      mode: "official-agent"
    }
  }));
  const api = {
    session: {
      prompt,
      abort,
      submitUserInput: vi.fn(),
      steer: vi.fn()
    }
  };
  const controller = useAgentConversation({
    api: () => api as never,
    idleTimeoutMs
  });
  return { controller, api, abort, prompt };
}

describe("useAgentConversation official agent queue state machine", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tracks queued/updated/dequeued status and prevents client idle timeout during queue wait", async () => {
    vi.useFakeTimers();
    const { controller, abort } = createTestConversation(1_000);
    controller.draft.value = "写一章";
    await controller.sendMessage({
      id: "doc-1",
      title: "正文",
      path: [],
      domain: "creation",
      workspaceType: "short",
      workspaceId: "work-1",
      content: ""
    } as never);

    const sessionId = controller.sessionId.value;
    const runId = controller.activeRunId.value!;
    const assistant = () =>
      controller.messages.value.find(
        (m) => m.role === "assistant" && m.runId === runId
      );
    expect(assistant()?.connecting).toBe(true);

    // 1. Receive queued status with queueTimeoutSeconds = 300 -> extends idle backstop to 360s
    controller.handleEvent(
      createEnvelope(
        "agent.queue_status",
        {
          sessionId,
          runId,
          status: "queued" as const,
          hostId: "ah_hk01",
          hostName: "香港节点 01",
          position: 2,
          queueLength: 4,
          maxConcurrentRuns: 10,
          activeRuns: 10,
          estimatedWaitSeconds: 45,
          queueTimeoutSeconds: 300,
          queuedAt: "2026-12-03T12:00:01Z"
        },
        { id: "evt-q1" }
      )
    );

    expect(controller.officialAgentQueueStatus.value).toMatchObject({
      runId,
      hostName: "香港节点 01",
      position: 2,
      queueLength: 4,
      estimatedWaitSeconds: 45
    });

    // Advance 200 seconds (far past default 1s idleTimeoutMs and > 3 min) -> must NOT expire!
    await vi.advanceTimersByTimeAsync(200_000);
    expect(controller.activeRunId.value).toBe(runId);
    expect(controller.conversationError.value).toBeNull();
    expect(abort).not.toHaveBeenCalled();

    // 2. Receive queue_updated -> advances to position 1
    controller.handleEvent(
      createEnvelope(
        "agent.queue_status",
        {
          sessionId,
          runId,
          status: "queued" as const,
          hostId: "ah_hk01",
          hostName: "香港节点 01",
          position: 1,
          queueLength: 3,
          activeRuns: 10,
          estimatedWaitSeconds: 15
        },
        { id: "evt-q2" }
      )
    );
    expect(controller.officialAgentQueueStatus.value?.position).toBe(1);
    expect(controller.officialAgentQueueStatus.value?.queueLength).toBe(3);

    // 3. Receive dequeued -> banner clears cleanly
    controller.handleEvent(
      createEnvelope(
        "agent.queue_status",
        {
          sessionId,
          runId,
          status: "dequeued" as const,
          hostId: "ah_hk01",
          hostName: "香港节点 01"
        },
        { id: "evt-q3" }
      )
    );
    expect(controller.officialAgentQueueStatus.value).toBeNull();
    expect(assistant()?.connecting).toBe(true);

    // 4. Receive agent.turn_started once remote session is ready -> clears connecting
    controller.handleEvent(
      createEnvelope(
        "agent.turn_started",
        {
          sessionId,
          runId,
          messageId: `${runId}_assistant`,
          turnId: `${runId}:antigravity`,
          attempt: 1,
          maxAttempts: 1,
          runtime: {
            provider: "official-agent",
            model: "claude-sonnet-4-5",
            mode: "provider" as const
          }
        },
        { id: "evt-turn-1" }
      )
    );
    expect(assistant()?.connecting).toBeUndefined();
    expect(assistant()?.modelTurnStartedAt).toBeTruthy();
  });

  it("keeps an acknowledged stop pending past the idle deadline until the gateway cancels", async () => {
    vi.useFakeTimers();
    const { controller, abort } = createTestConversation();
    controller.draft.value = "继续";
    await controller.sendMessage({
      id: "doc-1",
      title: "正文",
      path: [],
      domain: "creation",
      workspaceType: "short",
      workspaceId: "work-1",
      content: ""
    } as never);
    const sessionId = controller.sessionId.value;
    const runId = controller.activeRunId.value!;
    const stopping = controller.stopGeneration();
    expect(controller.pendingRemoteStopRunId.value).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(controller.activeRunId.value).toBe(runId);
    expect(controller.stopping.value).toBe(true);
    expect(controller.pendingRemoteStopRunId.value).toBe(runId);
    expect(controller.isBusy.value).toBe(true);
    controller.handleEvent(
      createEnvelope(
        "agent.error",
        {
          sessionId,
          runId,
          code: "pi_agent.aborted",
          message: "cancelled"
        },
        { id: "evt-confirmed" }
      )
    );
    await expect(stopping).resolves.toBe(true);
    expect(controller.activeRunId.value).toBeNull();
    expect(controller.stopping.value).toBe(false);
    expect(controller.pendingRemoteStopRunId.value).toBeNull();
  });

  it.each([
    ["insufficient_balance", "transfer"],
    ["site_insufficient_balance", null],
    ["all_projects_busy", null],
    ["project_limit_exceeded", null]
  ] as const)(
    "clears the queue and offers USD transfer only for wallet errors (%s)",
    async (code, action) => {
      const { controller } = createTestConversation(60_000);
      controller.draft.value = "继续";
      await controller.sendMessage({
        id: "doc-1",
        title: "正文",
        path: [],
        domain: "creation",
        workspaceType: "short",
        workspaceId: "work-1",
        content: ""
      } as never);

      const sessionId = controller.sessionId.value;
      const runId = controller.activeRunId.value!;

      controller.handleEvent(
        createEnvelope(
          "agent.queue_status",
          {
            sessionId,
            runId,
            status: "queued" as const,
            hostId: "ah_hk01",
            hostName: "香港节点 01",
            position: 1,
            queueLength: 1,
            queueTimeoutSeconds: 300,
            queuedAt: "2026-12-03T12:00:01Z"
          },
          { id: "evt-q4" }
        )
      );
      expect(controller.officialAgentQueueStatus.value?.position).toBe(1);

      controller.handleEvent(
        createEnvelope(
          "agent.error",
          {
            sessionId,
            runId,
            code: `official_agent.${code}`,
            message: "余额不足"
          },
          { id: "evt-e1" }
        )
      );
      expect(controller.officialAgentQueueStatus.value).toBeNull();
      expect(controller.officialAgentErrorAction.value).toBe(action);
    }
  );

  it("replays remote subagent tool calls, thinking, output, and completion into subagentRuns", async () => {
    const { controller } = createTestConversation(60_000);
    controller.draft.value = "请故事设计大师开启融梗";
    await controller.sendMessage({
      id: "doc-1",
      title: "正文",
      path: [],
      domain: "creation",
      workspaceType: "short",
      workspaceId: "work-1",
      content: ""
    } as never);

    const sessionId = controller.sessionId.value;
    const runId = controller.activeRunId.value!;
    const runtime = {
      provider: "official-agent" as const,
      model: "claude-sonnet-4-5",
      mode: "provider" as const
    };
    const assistant = () =>
      controller.messages.value.find(
        (m) => m.role === "assistant" && m.runId === runId
      );

    // Initially connecting before agent.turn_started
    expect(assistant()?.connecting).toBe(true);

    controller.handleEvent(
      createEnvelope(
        "agent.turn_started",
        {
          sessionId,
          runId,
          messageId: `${runId}_assistant`,
          turnId: `${runId}:antigravity`,
          attempt: 1,
          maxAttempts: 1,
          runtime
        },
        { id: "evt-sub-turn" }
      )
    );
    expect(assistant()?.connecting).toBeUndefined();

    // Parent dispatches subagent
    controller.handleEvent(
      createEnvelope(
        "tool.call_requested",
        {
          sessionId,
          runId,
          toolCallId: "invoke_story_1",
          toolName: "invoke_subagent",
          args: {
            TypeName: "story-designer-1a2b",
            Prompt: "开启融梗并参考素材"
          },
          runtime
        },
        { id: "evt-sub-req" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "subagent.started",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          task: "开启融梗并参考素材",
          runtime
        },
        { id: "evt-sub-start" }
      )
    );

    // Subagent streams thinking + material read tool + output
    controller.handleEvent(
      createEnvelope(
        "subagent.activity",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          runtime,
          activity: {
            type: "thinking_delta" as const,
            delta: "先读取素材索引文件确认可用素材。"
          }
        },
        { id: "evt-sub-think" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "subagent.activity",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          runtime,
          activity: {
            type: "tool_requested" as const,
            toolCallId: "child_tc_1",
            toolName: "read_file",
            args: { Path: "materials/INDEX.md" }
          }
        },
        { id: "evt-sub-t1-req" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "subagent.activity",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          runtime,
          activity: {
            type: "tool_completed" as const,
            toolCallId: "child_tc_1",
            toolName: "read_file",
            resultSummary: "已读取 materials/INDEX.md",
            isError: false
          }
        },
        { id: "evt-sub-t1-done" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "subagent.activity",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          runtime,
          activity: {
            type: "message_delta" as const,
            delta: "融梗方案已整理完毕。"
          }
        },
        { id: "evt-sub-msg" }
      )
    );

    const runningSubagent = assistant()?.subagentRuns?.find(
      (item) => item.parentToolCallId === "invoke_story_1"
    );
    expect(runningSubagent).toMatchObject({
      name: "故事设计大师",
      status: "running",
      thinking: "先读取素材索引文件确认可用素材。",
      output: "融梗方案已整理完毕。"
    });
    expect(runningSubagent?.toolCalls).toHaveLength(1);
    expect(runningSubagent?.toolCalls[0]).toMatchObject({
      name: "read_file",
      status: "completed"
    });

    // Subagent completes before parent completes
    controller.handleEvent(
      createEnvelope(
        "subagent.completed",
        {
          sessionId,
          runId,
          parentToolCallId: "invoke_story_1",
          subagentRunId: "ag_sub:invoke_story_1",
          subagentId: "member_story",
          name: "故事设计大师",
          status: "completed" as const,
          summary: "融梗方案已整理完毕。",
          runtime
        },
        { id: "evt-sub-done" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "tool.execution_completed",
        {
          sessionId,
          runId,
          toolCallId: "invoke_story_1",
          toolName: "invoke_subagent",
          resultSummary: "ok",
          isError: false,
          runtime
        },
        { id: "evt-parent-tool-done" }
      )
    );
    controller.handleEvent(
      createEnvelope(
        "agent.message_completed",
        {
          sessionId,
          runId,
          messageId: `${runId}_assistant`,
          role: "assistant" as const,
          content: "已汇总故事设计大师的融梗方案。",
          stopReason: "end_turn",
          runtime
        },
        { id: "evt-parent-done" }
      )
    );

    const finalSubagent = assistant()?.subagentRuns?.find(
      (item) => item.parentToolCallId === "invoke_story_1"
    );
    expect(finalSubagent?.status).toBe("completed");
    expect(finalSubagent?.summary).toBe("融梗方案已整理完毕。");
    expect(finalSubagent?.toolCalls).toHaveLength(1);
    expect(assistant()?.status).toBe("completed");
  });
});

import {
  createDeferredApi,
  createEnvelope,
  describe,
  document,
  eventOptions,
  expect,
  it,
  runtime,
  useAgentConversation
} from "./useAgentConversation.test-support";
import { cloneMessageForPersistence } from "./agent-conversation/clone";
import { parseStoredSubagentRun } from "./agent-conversation/parse-subagent";
import {
  subagentDwPresetOutput,
  subagentDwPresetSelection
} from "../components/subagentRunPresentation";

const identity = {
  presetName: "冷面掌世者",
  personaName: "掌世者甲",
  modeName: "写正文",
  variants: [
    { group: "文笔", variant: "冷白描" },
    { group: "基调", variant: null }
  ]
};

describe("agent conversation controller: DW preset runs", () => {
  it("keeps the world pack from the start and the two segments from the end", async () => {
    const runId = "run_dw_preset";
    const deferred = createDeferredApi();
    const controller = useAgentConversation({
      api: () => deferred.api,
      idleTimeoutMs: 10_000
    });
    controller.draft.value = "写第十二章";
    const sessionId = controller.sessionId.value;
    const sending = controller.sendMessage(document);
    deferred.resolveAccepted(0, {
      sessionId,
      runId,
      acceptedAt: new Date().toISOString(),
      runtime
    });
    await sending;
    let sequence = 0;
    const send = (type: string, payload: Record<string, unknown>) =>
      controller.handleEvent(
        createEnvelope(
          type as never,
          {
            sessionId,
            runId,
            parentToolCallId: "spawn_keeper",
            subagentRunId: "subrun_keeper",
            subagentId: "keeper",
            name: "掌世者·落笔",
            runtime,
            ...payload
          } as never,
          eventOptions(sessionId, runId, `evt_dw_${++sequence}`)
        )
      );

    send("subagent.started", {
      task: "写第十二章",
      dwPreset: { ...identity, world: "### 人物\n沈既白", warnings: ["提示"] }
    });
    const message = () => controller.messages.value.at(-1)!;
    expect(message().subagentRuns?.[0]?.dwPreset?.world).toBe(
      "### 人物\n沈既白"
    );
    expect(subagentDwPresetOutput(message().subagentRuns![0]!)).toBeUndefined();

    send("subagent.completed", {
      status: "completed",
      summary: "【推演】\n往压抑走\n\n【交付】\n夜里",
      dwPreset: {
        ...identity,
        deduction: "往压抑走",
        delivery: "夜里",
        warnings: ["提示"]
      }
    });
    const run = message().subagentRuns![0]!;
    expect(run.dwPreset).toMatchObject({
      world: "### 人物\n沈既白",
      deduction: "往压抑走",
      delivery: "夜里"
    });
    expect(subagentDwPresetSelection(run)).toBe(
      "写正文 · 文笔：冷白描 · 基调：不用"
    );
    expect(subagentDwPresetOutput(run)).toEqual({
      deduction: "往压抑走",
      delivery: "夜里"
    });

    const stored = JSON.parse(
      JSON.stringify(cloneMessageForPersistence(message()))
    ) as { subagentRuns: unknown[] };
    expect(parseStoredSubagentRun(stored.subagentRuns[0])?.dwPreset).toEqual(
      run.dwPreset
    );
    const damaged = { ...(stored.subagentRuns[0] as object), dwPreset: 3 };
    expect(parseStoredSubagentRun(damaged)?.dwPreset).toBeUndefined();
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  createEnvelope,
  ManualRevisionExperienceProposalEventEnvelopeSchema
} from "@deepwrite/contracts";
import { buildManualRevisionExperienceTool } from "./manual-revision-experience-tool";
import { experience, experienceExecutor } from "./manual-revision.test-support";
import { toRuntimeEvents } from "./event-mapping";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { DEEPWRITE_FAUX_RUNTIME } from "./faux-local";
import {
  createWriteApprovalGate,
  isWriteProposalEvent
} from "./kernel/write-approval-gate";
import { resultText, toolByName } from "./short-agent-tools.test-support";
import {
  handoffRuntime,
  writingInput,
  lastToolText
} from "./subagent-workspace-handoff.test-support";
import { articleRun } from "./wemedia.test-support";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
  documentExecutor,
  fixtureIndex,
  profile,
  workspace
} from "./long-agent-tools.test-support";
import { type AgentRunInput } from "./runtime-types";
import { Check } from "typebox/value";

describe("book-only experience proposals", () => {
  it.each(["zh-CN", "en-US"] as const)(
    "maps a %s review card and pauses for its tool call",
    async (promptLocale) => {
      const readExperience = vi.fn(async () => experience);
      const tool = buildManualRevisionExperienceTool(
        { list: vi.fn(), read: vi.fn(), readExperience },
        { promptLocale }
      );
      const signal = new AbortController().signal;
      const result = await tool.execute(
        "call",
        {
          content: "# 合并结果",
          summary: "合并对话经验",
          source_record_ids: ["mr_0001", "mr_0001", "mr_0002"]
        },
        signal
      );
      expect(readExperience).toHaveBeenCalledWith(signal);
      expect(resultText(result)).toContain(
        promptLocale === "en-US" ? "review" : "审阅"
      );
      const event = {
        type: "tool_execution_end" as const,
        toolCallId: "call",
        toolName: tool.name,
        result,
        isError: false
      };
      const input = { runId: "run", sessionId: "session" };
      const map = (isError: boolean) =>
        toRuntimeEvents(
          { ...event, isError },
          input,
          DEEPWRITE_FAUX_RUNTIME,
          "message"
        );
      expect(map(true).some(isWriteProposalEvent)).toBe(false);
      const proposal = map(false).find(isWriteProposalEvent)!;
      expect(proposal.type).toBe("manual_revisions.experience_proposal");
      const envelope =
        ManualRevisionExperienceProposalEventEnvelopeSchema.parse(
          createEnvelope(
            proposal.type,
            { ...input, ...proposal.payload },
            { id: "evt" }
          )
        );
      expect(envelope.payload).toEqual({
        ...input,
        workspace: "short",
        bookId: "book",
        toolCallId: "call",
        title:
          promptLocale === "en-US" ? "Distilled Experience" : "本书沉淀经验",
        summary: "合并对话经验",
        baseContent: experience.content,
        baseUpdatedAt: experience.updatedAt,
        proposedContent: "# 合并结果",
        sourceRecordIds: ["mr_0001", "mr_0002"],
        autoApprove: false
      });
      const requestUserInput = vi.fn(async () => ({
        ...input,
        requestId: "req",
        answers: [],
        skipped: true
      }));
      const gate = createWriteApprovalGate({
        requestUserInput,
        runtime: DEEPWRITE_FAUX_RUNTIME
      });
      gate.observe(proposal);
      await gate.wait();
      expect(requestUserInput).toHaveBeenCalledWith(
        expect.objectContaining({
          source: "write_approval",
          writeApproval: { toolCallIds: ["call"] }
        }),
        undefined
      );
    }
  );

  it("keeps storage paths off auto-save cards and validates source ids", async () => {
    const tool = buildManualRevisionExperienceTool(
      {
        list: vi.fn(),
        read: vi.fn(),
        readExperience: async () => ({
          ...experience,
          exists: false,
          content: "",
          updatedAt: undefined
        })
      },
      { writeApprovalMode: "auto-approve" }
    );
    const params = {
      content: "规则",
      summary: "更新 manual-revisions/distilled-experience.md"
    };
    const result = await tool.execute("auto", params);
    expect(resultText(result)).toContain("自动保存");
    expect(JSON.stringify(result)).not.toContain(".md");
    expect(result.details.proposal).toMatchObject({
      autoApprove: true,
      sourceRecordIds: [],
      baseContent: ""
    });
    await expect(
      tool.execute("bad", { ...params, source_record_ids: ["invalid"] })
    ).rejects.toThrow();
  });
});

function toolsFor(input: AgentRunInput) {
  return handoffRuntime(
    { ...input, manualRevisionCommandExecutor: experienceExecutor },
    () => fauxAssistantMessage("ok")
  ).tools;
}

describe("creation workspace integration", () => {
  it.each(["short", "script", "wemedia"] as const)(
    "loads the builtin, reads %s experience without allowing a manuscript overwrite",
    async (kind) => {
      const input = kind === "wemedia" ? articleRun() : writingInput(kind);
      const tools = toolsFor(input);
      expect(toolByName(tools, "propose_distilled_experience")).toBeDefined();
      expect(
        resultText(
          await toolByName(tools, "load_skill").execute("skill", {
            name: "Refine Manuscript from Revision Records"
          })
        )
      ).toContain("手搓修改记录");
      const read = toolByName(tools, "read");
      const args = { kind: "manual_revision", id: "experience" };
      expect(Check(read.parameters, args)).toBe(true);
      expect(resultText(await read.execute("read", args))).toBe(
        experience.content
      );
      const target =
        kind === "wemedia"
          ? { kind: "stage", id: "body" }
          : { kind: "draft_section", id: "section-1", document: "body" };
      const edit = toolByName(tools, "edit").execute("edit", {
        ...target,
        content: "修改",
        summary: "修改",
        overwrite_mode: "replace_all"
      });
      if (kind === "wemedia") await expect(edit).rejects.toThrow("完整 read");
      else expect(resultText(await edit)).toContain("完整读取");
    }
  );
  it("routes long references before resolving manuscript targets and deduplicates only equal slices", async () => {
    const index = fixtureIndex();
    const executor = documentExecutor(index, {
      [index.chapters[0]!.body.id]: "原文"
    });
    const tools = toolsFor({
      runId: "run",
      sessionId: "session",
      prompt: "",
      longAgentProfile: profile("long"),
      workspaceContext: { longWorkspace: workspace("long", "draft") },
      longCommandExecutor: executor
    });
    expect(toolByName(tools, "propose_distilled_experience")).toBeDefined();
    const read = toolByName(tools, "read");
    const args = { id: "manual_revision_experience" };
    expect(Check(read.parameters, args)).toBe(true);
    expect(resultText(await read.execute("a", args))).toBe(experience.content);
    expect(resultText(await read.execute("b", args))).toContain("未变化");
    expect(
      resultText(
        await read.execute("c", { ...args, range: "tail", max_chars: 2 })
      )
    ).toBe("顿。");
    expect(executor).not.toHaveBeenCalled();
    const edit = await toolByName(tools, "edit").execute("edit", {
      id: "chapter_one",
      document: "body",
      content: "修改",
      summary: "修改",
      overwrite_mode: "replace_all"
    });
    expect(resultText(edit)).toContain("完整读取");
  });
  it.each(["standard", "pure-read"] as const)(
    "gives a %s child the builtin and book bridge, without library skills or proposal access",
    async (mode) => {
      const input = writingInput("short");
      input.subagentDefinitions![1]!.agentMode = mode;
      input.workspaceContext!.attachedSkills = [
        {
          source: "attached-skill",
          id: "library",
          title: "Private",
          content: "Private instructions"
        }
      ];
      const execute = vi.fn(experienceExecutor);
      const runtime = handoffRuntime(
        { ...input, manualRevisionCommandExecutor: execute },
        (_ctx, index) =>
          index === 0
            ? fauxAssistantMessage(
                fauxToolCall("read", {
                  kind: "manual_revision",
                  id: "experience"
                })
              )
            : index === 1
              ? fauxAssistantMessage(
                  fauxToolCall("load_skill", {
                    name: "Refine Manuscript from Revision Records"
                  })
                )
              : index === 2
                ? fauxAssistantMessage(
                    fauxToolCall("load_skill", { name: "Private" })
                  )
                : fauxAssistantMessage("ok")
      );
      await toolByName(runtime.tools, "spawn_subagent").execute("delegate", {
        tasks: [{ subagent_id: "reader", task: "读取本书沉淀经验" }]
      });
      const names = runtime.contexts[0]!.tools!.map((tool) => tool.name);
      expect(names).toContain("load_skill");
      expect(names).not.toContain("propose_distilled_experience");
      expect(lastToolText(runtime.contexts[1]!)).toBe(experience.content);
      expect(lastToolText(runtime.contexts[2]!)).toContain("手搓修改记录");
      expect(lastToolText(runtime.contexts[3]!)).not.toContain(
        "Private instructions"
      );
      expect(execute.mock.calls[0]![0].context).toMatchObject({
        sessionId: input.sessionId,
        runId: input.runId,
        resourceId: input.workspaceContext!.shortWorkspace!.id
      });
    }
  );
});

it("edits a long book's experience by id and waits for review", async () => {
  const ids = { sessionId: "session_long", runId: "run_long" };
  const review = vi.fn(async () => ({
    ...ids,
    requestId: "review",
    answers: []
  }));
  const emit = vi.fn();
  const tools = createExternalAgentWritingTools(
    {
      ...ids,
      prompt: "补充经验",
      longAgentProfile: profile("long"),
      longCommandExecutor: documentExecutor(fixtureIndex(), {}),
      manualRevisionCommandExecutor: experienceExecutor,
      workspaceContext: { longWorkspace: workspace("long", "draft") },
      writeApprovalMode: "request-approval"
    },
    DEEPWRITE_FAUX_RUNTIME,
    review,
    emit
  );
  const edit = (id: string) =>
    tools.execute(
      "edit",
      "call",
      { id, append: "对白更短。" },
      new AbortController().signal
    );
  await edit("manual_revision_experience");
  expect(review).toHaveBeenCalledOnce();
  expect(emit).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "manual_revisions.experience_proposal",
      payload: expect.objectContaining({
        proposedContent: experience.content + "对白更短。"
      })
    })
  );
  for (const id of ["manual_revision_latest", "mr_0001"])
    await expect(edit(id)).rejects.toThrow("只读");
});

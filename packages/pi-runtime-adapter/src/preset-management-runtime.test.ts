import { describe, expect, it, vi } from "vitest";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  validateToolArguments,
  type Api,
  type Model
} from "@earendil-works/pi-ai";
import { Agent, type StreamFn } from "@earendil-works/pi-agent-core";
import {
  applyDwPresetPatchOperations,
  buildEmptyMysteryWorkspaceIndex,
  createBlankDwPreset,
  createDefaultMysteryTruthDocuments,
  getDefaultAcademicAgentProfile,
  getDefaultMysteryAgentProfile,
  getDefaultWeMediaAgentProfile,
  type CommandResult,
  type DwPreset,
  type DwPresetChangeReview,
  type WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import {
  createPresetManagementRuntime,
  presetManagementParentPrompt
} from "./preset-management-runtime";
import { buildRunTools } from "./run-tools";
import { scriptAgentProfile, screenplayWorkspace } from "./index.test-support";
import {
  profile as longProfile,
  workspace as longWorkspace
} from "./long-agent-tools.test-support";
import { shortProfile, shortWorkspace } from "./short-agent-tools.test-support";
import type { AgentRunInput, AgentUserInputRequester } from "./runtime-types";

const scope = { bookType: "short" as const, bookId: "book_1" };

function samplePreset(): DwPreset {
  const base = createBlankDwPreset({
    id: "preset_world",
    name: "测试预设",
    description: "原有说明",
    personaName: "顾掌世"
  });
  base.persona.prompt = "规则一。\n规则二。";
  base.groups[0]!.variants.push({
    id: "v-1",
    name: "冷峻",
    content: "不讲情面。"
  });
  return base;
}

function fixture(
  answer: {
    selectedOptionIds?: string[];
    text?: string;
    id?: string;
  } = { selectedOptionIds: ["accept"] }
) {
  const current = samplePreset();
  const operations = [
    {
      action: "update-persona" as const,
      promptReplacements: [
        { originalText: "规则二。", newText: "规则二：因果必报。" }
      ]
    }
  ];
  const after = applyDwPresetPatchOperations(current, operations);
  const review: DwPresetChangeReview = {
    scope,
    presetId: current.id,
    baseVersion: current.version,
    summary: "细化掌世者规则",
    before: current,
    after
  };

  const executor = vi.fn(async (command): Promise<CommandResult> => ({
    status: "accepted",
    requestId: command.id,
    payload:
      command.type === "dwPreset.agentList"
        ? {
            presets: [
              {
                id: current.id,
                name: current.name,
                description: current.description,
                version: current.version,
                personaName: current.persona.name,
                groupCount: current.groups.length,
                variantCount: 1,
                modeCount: current.modes.length,
                updatedAt: "2026-12-18T00:00:00.000Z"
              }
            ],
            invalid: []
          }
        : command.type === "dwPreset.agentRead"
          ? current
          : command.type === "dwPreset.agentPreviewChange"
            ? review
            : {
                presetId: current.id,
                name: after.name,
                version: current.version + 1
              }
  }));

  const request = vi.fn<AgentUserInputRequester>(async () => ({
    sessionId: "session",
    runId: "run",
    requestId: "review_req_1",
    answers: [
      {
        id: answer.id ?? "preset-change",
        ...(answer.selectedOptionIds
          ? { selectedOptionIds: answer.selectedOptionIds }
          : {}),
        ...(answer.text !== undefined ? { text: answer.text } : {})
      }
    ]
  }));

  const input: AgentRunInput = {
    sessionId: "session",
    runId: "run",
    prompt: "调整预设规则",
    writeApprovalMode: "auto-approve",
    presetManagement: {
      scope,
      description: "查看或局部修改 DW 预设"
    },
    presetManagementCommandExecutor: executor
  };

  return {
    current,
    after,
    review,
    operations,
    executor,
    request,
    input,
    runtime: createPresetManagementRuntime(input, request)
  };
}

function provider() {
  const faux = fauxProvider({
    api: "preset-management-test",
    provider: "preset-management-test",
    tokensPerSecond: 0,
    models: [{ id: "test", name: "Test", reasoning: true }]
  });
  const models = createModels();
  models.setProvider(faux.provider);
  return {
    faux,
    model: faux.getModel("test") as Model<Api>,
    streamFn: models.streamSimple.bind(models) as StreamFn
  };
}

describe("preset management runtime tools", () => {
  it("validates tool arguments and requires reading before proposing", async () => {
    const f = fixture();
    const [list, read, propose] = f.runtime.tools;
    expect([list?.name, read?.name, propose?.name]).toEqual([
      "list_dw_presets",
      "read_dw_preset",
      "propose_dw_preset_change"
    ]);

    const rawArgs = {
      preset_id: f.current.id,
      summary: "细化掌世者规则",
      operations: f.operations
    };
    const validatedArgs = validateToolArguments(propose!, {
      type: "toolCall",
      id: "call_1",
      name: propose!.name,
      arguments: rawArgs
    });

    await expect(propose!.execute("call_1", validatedArgs)).rejects.toThrow(
      "read_dw_preset"
    );
    expect(f.executor).not.toHaveBeenCalled();

    const listed = await list!.execute("call_0", {});
    expect(JSON.stringify(listed.content)).toContain("测试预设");

    const readResult = await read!.execute("call_read", {
      preset_id: f.current.id
    });
    expect(JSON.stringify(readResult.content)).toContain("规则二。");

    const proposed = await propose!.execute("call_1", validatedArgs);
    expect(JSON.stringify(proposed.content)).toContain("v2");
    expect(f.request).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "dw_preset_change",
        presetReview: f.review
      }),
      undefined
    );
    expect(f.executor.mock.calls.map(([cmd]) => cmd.type)).toEqual([
      "dwPreset.agentList",
      "dwPreset.agentRead",
      "dwPreset.agentPreviewChange",
      "dwPreset.agentApplyChange"
    ]);
    expect(f.executor.mock.calls[3]![0].payload).toMatchObject({
      presetId: f.current.id,
      baseVersion: 1,
      reviewRequestId: "review_req_1"
    });

    // Baseline is one-use; second propose without fresh read fails.
    await expect(propose!.execute("call_2", validatedArgs)).rejects.toThrow(
      "read_dw_preset"
    );
  });

  it.each([
    {
      name: "rejected",
      answer: { selectedOptionIds: ["reject"] },
      expectText: "未保存"
    },
    {
      name: "accepted with custom text",
      answer: { selectedOptionIds: ["accept"], text: "请再温和一点" },
      expectText: "用户补充：请再温和一点"
    },
    {
      name: "skipped via free text",
      answer: { text: "跳过" },
      expectText: "未保存"
    }
  ])(
    "does not save when review is $name, even under auto-approve",
    async ({ answer, expectText }) => {
      const f = fixture(answer);
      const [, read, propose] = f.runtime.tools;
      await read!.execute("call_read", { preset_id: f.current.id });
      const result = await propose!.execute("call_1", {
        preset_id: f.current.id,
        summary: "细化掌世者规则",
        operations: f.operations
      });
      expect(JSON.stringify(result.content)).toContain(expectText);
      expect(
        f.executor.mock.calls.filter(
          ([cmd]) => cmd.type === "dwPreset.agentApplyChange"
        )
      ).toHaveLength(0);
    }
  );

  it("consumes the read baseline on failure and respects abort signal", async () => {
    const f = fixture();
    const [, read, propose] = f.runtime.tools;
    await read!.execute("call_read", { preset_id: f.current.id });
    f.executor.mockResolvedValueOnce({
      status: "rejected",
      requestId: "preview",
      error: { code: "dw_preset.version_conflict", message: "版本冲突" }
    });

    await expect(
      propose!.execute("call_1", {
        preset_id: f.current.id,
        summary: "修改",
        operations: f.operations
      })
    ).rejects.toThrow("版本冲突");

    await expect(
      propose!.execute("call_2", {
        preset_id: f.current.id,
        summary: "修改",
        operations: f.operations
      })
    ).rejects.toThrow("read_dw_preset");

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      read!.execute("call_abort", { preset_id: f.current.id }, aborted.signal)
    ).rejects.toThrow();
  });

  it("mounts in all 6 creative workspaces, excludes subagentAuthoring, and runs end-to-end", async () => {
    const p = provider();
    const f = fixture();
    const workspaces: Array<{
      workspaceContext: WorkspaceRuntimeContext;
      extra: Partial<AgentRunInput>;
    }> = [
      {
        workspaceContext: { shortWorkspace: shortWorkspace() },
        extra: { agentProfile: shortProfile() }
      },
      {
        workspaceContext: {
          scriptWorkspace: screenplayWorkspace()
        },
        extra: {
          scriptAgentProfile: scriptAgentProfile()
        }
      },
      {
        workspaceContext: {
          longWorkspace: longWorkspace("long", "worldbuilding")
        },
        extra: {
          longAgentProfile: longProfile("long")
        }
      },
      {
        workspaceContext: {
          wemediaWorkspace: {
            id: "wm_1",
            title: "专栏",
            genre: "行业分析",
            agentsMd: "",
            existingImagePaths: [],
            activeStageId: "body",
            stages: []
          }
        },
        extra: { wemediaAgentProfile: getDefaultWeMediaAgentProfile() }
      },
      {
        workspaceContext: {
          academicWorkspace: {
            id: "ac_1",
            title: "论文",
            subtype: "empirical_paper",
            citationStyle: "apa",
            foundation: {
              thesisOverview: {
                id: "ov",
                title: "ov",
                revision: "r",
                characters: 0
              },
              terminology: {
                id: "tm",
                title: "tm",
                revision: "r",
                characters: 0
              },
              cards: []
            },
            frameworkStages: [],
            manuscript: { chapters: [], sections: [] }
          }
        },
        extra: {
          academicAgentProfile: getDefaultAcademicAgentProfile("academic")
        }
      },
      {
        workspaceContext: {
          mysteryWorkspace: {
            bookId: "mys_1",
            title: "剧本杀",
            genre: "硬核推理",
            activeAgentId: "mystery",
            focus: { stage: "scripts" },
            workspaceIndex: buildEmptyMysteryWorkspaceIndex({
              kind: "deepwrite.mystery-book",
              schemaVersion: 1,
              id: "mys_1",
              title: "剧本杀",
              genre: "硬核推理",
              status: "editing",
              boardSpec: {
                playerCount: 2,
                actCountTarget: 2,
                narrativePerson: "second",
                summary: "测"
              },
              linkedMaterialIds: [],
              linkedSkillIds: [],
              truthDocuments: createDefaultMysteryTruthDocuments(),
              roles: [],
              acts: [],
              clueRounds: [],
              revision: 0,
              createdAt: "2026-12-18T00:00:00.000Z",
              updatedAt: "2026-12-18T00:00:00.000Z"
            })
          }
        },
        extra: {
          mysteryAgentProfile: getDefaultMysteryAgentProfile("mystery")
        }
      }
    ];

    for (const item of workspaces) {
      const tools = buildRunTools(
        {
          ...f.input,
          ...item.extra,
          workspaceContext: item.workspaceContext
        },
        {
          ...p,
          thinkingLevel: "off",
          parentRuntime: { provider: "test", model: "test", mode: "provider" },
          toolExecutionHooks: {},
          requestUserInput: f.request,
          getParentMessages: () => [],
          portableToolSchemaProfile: "writing-workspace"
        }
      );
      expect(tools.some((t) => t.name === "propose_dw_preset_change")).toBe(
        true
      );
    }

    const authoringTools = buildRunTools(
      {
        ...f.input,
        agentProfile: shortProfile(),
        workspaceContext: {
          shortWorkspace: shortWorkspace(),
          subagentAuthoring: {
            parentAgentId: "short",
            parentAgentLabel: "短篇助手",
            outputMode: "write",
            skills: [],
            existingSubagentNames: []
          }
        }
      },
      {
        ...p,
        thinkingLevel: "off",
        parentRuntime: { provider: "test", model: "test", mode: "provider" },
        toolExecutionHooks: {},
        requestUserInput: f.request,
        getParentMessages: () => [],
        portableToolSchemaProfile: "writing-workspace"
      }
    );
    expect(
      authoringTools.some((t) => t.name === "propose_dw_preset_change")
    ).toBe(false);

    const shortTools = buildRunTools(
      {
        ...f.input,
        agentProfile: shortProfile(),
        workspaceContext: { shortWorkspace: shortWorkspace() }
      },
      {
        ...p,
        thinkingLevel: "off",
        parentRuntime: { provider: "test", model: "test", mode: "provider" },
        toolExecutionHooks: {},
        requestUserInput: f.request,
        getParentMessages: () => [],
        portableToolSchemaProfile: "writing-workspace"
      }
    );

    p.faux.setResponses([
      fauxAssistantMessage(fauxToolCall("list_dw_presets", {}), {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage(
        fauxToolCall("read_dw_preset", { preset_id: f.current.id }),
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        fauxToolCall("propose_dw_preset_change", {
          preset_id: f.current.id,
          summary: "细化掌世者规则",
          operations: f.operations
        }),
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("已保存预设修改。")
    ]);
    const agent = new Agent({
      initialState: {
        model: p.model,
        tools: shortTools,
        thinkingLevel: "off",
        systemPrompt: presetManagementParentPrompt(f.input)
      },
      streamFn: p.streamFn
    });
    await agent.prompt("帮我改一下测试预设");
    expect(f.request).toHaveBeenCalledOnce();
    expect(f.executor.mock.calls.map(([cmd]) => cmd.type)).toEqual([
      "dwPreset.agentList",
      "dwPreset.agentRead",
      "dwPreset.agentPreviewChange",
      "dwPreset.agentApplyChange"
    ]);
    expect(presetManagementParentPrompt(f.input)).toContain("审阅卡");
    const disabled = { ...f.input };
    delete disabled.presetManagement;
    expect(presetManagementParentPrompt(disabled)).toBe("");
    expect(createPresetManagementRuntime(disabled, f.request).tools).toEqual(
      []
    );
  });

  it("normalizes JSON-stringified operations and snake_case aliases and preserves baseline on local validation errors", async () => {
    const f = fixture();
    const [, read, propose] = f.runtime.tools;
    const readArgs = read!.prepareArguments
      ? read!.prepareArguments({ presetId: f.current.id })
      : { presetId: f.current.id };
    await read!.execute("call_read", readArgs);

    // Local validation failure formats a readable error without consuming the read baseline.
    const badArgs = propose!.prepareArguments
      ? propose!.prepareArguments({
          preset_id: f.current.id,
          summary: "空更新",
          operations: JSON.stringify([{ action: "update-info" }])
        })
      : {
          preset_id: f.current.id,
          summary: "空更新",
          operations: [{ action: "update-info" }]
        };
    await expect(propose!.execute("call_bad", badArgs)).rejects.toThrow(
      /update-info/u
    );

    // Retry succeeds immediately without re-reading, using snake_case aliases and stringified operations.
    const aliasArgs = propose!.prepareArguments
      ? propose!.prepareArguments({
          presetId: f.current.id,
          summary: "细化掌世者规则",
          operations: JSON.stringify([
            {
              action: "update-persona",
              prompt_replacements: [
                { original_text: "规则二。", new_text: "规则二：因果必报。" }
              ]
            }
          ])
        })
      : {
          presetId: f.current.id,
          summary: "细化掌世者规则",
          operations: [
            {
              action: "update-persona",
              prompt_replacements: [
                { original_text: "规则二。", new_text: "规则二：因果必报。" }
              ]
            }
          ]
        };
    const applied = await propose!.execute("call_ok", aliasArgs);
    expect(JSON.stringify(applied.content)).toContain("v2");
  });
});

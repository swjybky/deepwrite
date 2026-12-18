import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentUserInputRequestedPayloadSchema,
  CommandEnvelopeSchema,
  DwPresetChangeSchema,
  createBlankDwPreset,
  createDefaultCreativePlotStages,
  createEnvelope,
  createShortWorkspaceContentRevision,
  defaultBuiltinSubagentSettings,
  type CommandEnvelope,
  type DwPreset,
  type DwPresetChange,
  type WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import { DwPresetStore } from "../utilities/dw-preset/store";
import { withDwPresetCommands } from "../utilities/dw-preset/commands";
import type { MainInternalCommandActiveRun } from "./internal-command-authorizer";
import { workspaceDwPresetDirectory } from "./ipc/dw-preset-commands";
import { presetChangeReviews } from "./preset-change-reviews";
import { handlePresetManagementCommand } from "./preset-management-bridge";
import { preparePresetManagementRunContext } from "./preset-management-run-context";

const roots: string[] = [];

afterEach(async () => {
  presetChangeReviews.clear("run");
  await Promise.all(
    roots.splice(0).map((path) =>
      rm(path, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50
      })
    )
  );
});

async function fixture(
  options: {
    toolEnabled?: boolean;
    experimentalDwPreset?: boolean;
    workspaceMissing?: boolean;
  } = {}
) {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-preset-mgmt-"));
  roots.push(root);
  const presetDir = workspaceDwPresetDirectory(root);
  const store = new DwPresetStore({ directory: presetDir });
  const created = await store.create("测试预设");
  const initial: DwPreset = {
    ...created,
    persona: { ...created.persona, prompt: "原始提示词\n保留动机。" }
  };
  const savedInitial = await store.save(initial); // version becomes 2

  const scope = { bookId: "book_1", bookType: "short" as const };
  const builtinSubagents = defaultBuiltinSubagentSettings();
  builtinSubagents.preset.enabled = options.toolEnabled ?? true;
  let experimentalDwPreset = options.experimentalDwPreset ?? true;

  const activeRuns = new Map<string, MainInternalCommandActiveRun>([
    [
      "run",
      {
        sessionId: "session",
        promptRequestId: "parent",
        accepted: true,
        presetManagementScope: scope
      }
    ]
  ]);
  const changed = vi.fn();
  const coreHandler = withDwPresetCommands(async () => {
    throw new Error("Unexpected non-dwPreset.core command");
  });

  async function command(
    type: CommandEnvelope["type"],
    payload: unknown,
    overrides: {
      source?: "agent" | "core";
      sessionId?: string;
      parentRequestId?: string;
      resourceId?: string;
      runId?: string;
    } = {}
  ) {
    const envelope = CommandEnvelopeSchema.parse(
      createEnvelope(type, payload, {
        id: "cmd_1",
        context: {
          sessionId: overrides.sessionId ?? "session",
          runId: overrides.runId ?? "run",
          resourceId: overrides.resourceId ?? scope.bookId
        }
      })
    );
    return handlePresetManagementCommand(
      {
        source: overrides.source ?? "agent",
        target: "core",
        message: {
          kind: "utility.internal.command.request",
          worker: "agent",
          target: "core",
          requestId: "bridge_1",
          parentRequestId: overrides.parentRequestId ?? "parent",
          timeoutMs: 60_000,
          command: envelope
        }
      },
      {
        activeRuns,
        teamSettings: async () => ({ builtinSubagents }),
        isDwPresetEnabled: async () => experimentalDwPreset,
        workspaceDirectory: async () =>
          options.workspaceMissing ? null : root,
        core: coreHandler,
        changed
      }
    );
  }

  function submitReview(
    change: DwPresetChange,
    decision: { selected?: string[]; text?: string; requestId?: string } = {}
  ) {
    const requestId = decision.requestId ?? "review_1";
    presetChangeReviews.receive(
      AgentUserInputRequestedPayloadSchema.parse({
        sessionId: "session",
        runId: "run",
        requestId,
        toolCallId: "propose_1",
        source: "dw_preset_change",
        questions: [
          {
            id: "preset-change",
            question: `审阅预设「${change.before.name}」的局部修改`,
            options: [
              { id: "accept", label: "接受并保存" },
              { id: "reject", label: "拒绝修改" }
            ]
          }
        ],
        presetReview: change,
        runtime: { provider: "test", model: "test", mode: "local-faux" }
      })
    );
    presetChangeReviews.answer({
      sessionId: "session",
      runId: "run",
      requestId,
      answers: [
        {
          id: "preset-change",
          ...(decision.selected !== undefined
            ? { selectedOptionIds: decision.selected }
            : { selectedOptionIds: ["accept"] }),
          ...(decision.text !== undefined ? { text: decision.text } : {})
        }
      ]
    });
  }

  return {
    root,
    store,
    preset: savedInitial,
    scope,
    activeRuns,
    builtinSubagents,
    setExperimentalDwPreset: (value: boolean) => {
      experimentalDwPreset = value;
    },
    command,
    submitReview,
    changed
  };
}

describe("preset management integration", () => {
  it("resolves run context only when both tool switch and experimentalDwPreset are enabled", async () => {
    const f = await fixture();
    const workspace: WorkspaceRuntimeContext = {
      shortWorkspace: {
        id: f.scope.bookId,
        title: "测试作品",
        categories: [],
        activeStageId: "plot_design",
        plotStages: createDefaultCreativePlotStages(),
        characterStructure: { format: "text" },
        expertDraft: {
          id: "draft",
          title: "正文",
          revision: createShortWorkspaceContentRevision(""),
          sections: []
        },
        stages: []
      }
    };
    const teams = {
      list: async () => ({ builtinSubagents: f.builtinSubagents })
    } as never;
    const settings = (enabled: boolean) =>
      ({
        list: async () => ({ settings: { experimentalDwPreset: enabled } })
      }) as never;

    expect(
      await preparePresetManagementRunContext(workspace, teams, settings(true))
    ).toEqual({
      scope: f.scope,
      description: f.builtinSubagents.preset.description
    });
    expect(
      await preparePresetManagementRunContext(workspace, teams, settings(false))
    ).toBeUndefined();

    f.builtinSubagents.preset.enabled = false;
    expect(
      await preparePresetManagementRunContext(workspace, teams, settings(true))
    ).toBeUndefined();
    expect(
      await preparePresetManagementRunContext(undefined, teams, settings(true))
    ).toBeUndefined();
  });

  it("enforces run authorization, tool switch, and experimentalDwPreset flag", async () => {
    const f = await fixture();
    expect(
      await f.command(
        "dwPreset.agentList",
        { scope: f.scope },
        { parentRequestId: "wrong_parent" }
      )
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.not_authorized" }
    });

    expect(
      await f.command("dwPreset.agentList", {
        scope: { bookId: "other_book", bookType: "short" }
      })
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.not_authorized" }
    });

    f.builtinSubagents.preset.enabled = false;
    expect(
      await f.command("dwPreset.agentList", { scope: f.scope })
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.tool_disabled" }
    });

    f.builtinSubagents.preset.enabled = true;
    f.setExperimentalDwPreset(false);
    expect(
      await f.command("dwPreset.agentList", { scope: f.scope })
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.feature_disabled" }
    });
  });

  it("lists, reads, previews, checks consent, saves to DwPresetStore, increments version, and broadcasts change", async () => {
    const f = await fixture();
    const listResult = await f.command("dwPreset.agentList", {
      scope: f.scope
    });
    expect(listResult).toMatchObject({
      status: "accepted",
      payload: {
        presets: [expect.objectContaining({ id: f.preset.id, version: 2 })]
      }
    });

    const readResult = await f.command("dwPreset.agentRead", {
      scope: f.scope,
      presetId: f.preset.id
    });
    expect(readResult).toMatchObject({
      status: "accepted",
      payload: { id: f.preset.id, version: 2 }
    });

    const previewResult = await f.command("dwPreset.agentPreviewChange", {
      scope: f.scope,
      presetId: f.preset.id,
      baseVersion: 2,
      summary: "强化规则与新增风格版本",
      operations: [
        {
          action: "update-persona",
          promptReplacements: [
            { originalText: "保留动机。", newText: "保留全部人物动机。" }
          ]
        },
        {
          action: "add-variant",
          groupId: "style",
          name: "白描",
          content: "短句精准。"
        }
      ]
    });
    expect(previewResult?.status).toBe("accepted");
    if (previewResult?.status !== "accepted")
      throw new Error("Expected preview");
    const change = DwPresetChangeSchema.strip().parse(previewResult.payload);

    // Without review consent, apply fails.
    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({ status: "rejected" });

    // Rejected or custom-text answers do not authorize apply.
    f.submitReview(change, { selected: ["reject"] });
    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({ status: "rejected" });

    f.submitReview(change, { selected: ["accept"], text: "还要微调" });
    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({ status: "rejected" });

    // Tampered change after acceptance fails.
    f.submitReview(change, { selected: ["accept"] });
    const tamperedAfter: DwPreset = {
      ...change.after,
      description: "偷偷篡改"
    };
    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        after: tamperedAfter,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({ status: "rejected" });
    expect(f.changed).not.toHaveBeenCalled();

    // Valid exact consent saves, increments version, and broadcasts change.
    f.submitReview(change, { selected: ["accept"] });
    const applyResult = await f.command("dwPreset.agentApplyChange", {
      ...change,
      reviewRequestId: "review_1"
    });
    expect(applyResult).toEqual({
      status: "accepted",
      requestId: "cmd_1",
      payload: {
        presetId: f.preset.id,
        name: f.preset.name,
        version: 3
      }
    });
    expect(f.changed).toHaveBeenCalledWith(f.preset.id);

    const onDisk = await f.store.get(f.preset.id);
    expect(onDisk.version).toBe(3);
    expect(onDisk.persona.prompt).toBe("原始提示词\n保留全部人物动机。");
    expect(onDisk.groups.find((g) => g.id === "style")?.variants).toHaveLength(
      1
    );

    // Consent is one-use; replaying fails.
    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({ status: "rejected" });
  });

  it("rejects stale version conflicts on both preview and apply", async () => {
    const f = await fixture();
    expect(
      await f.command("dwPreset.agentPreviewChange", {
        scope: f.scope,
        presetId: f.preset.id,
        baseVersion: 1,
        summary: "过期基线",
        operations: [{ action: "update-info", description: "x" }]
      })
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.version_conflict" }
    });

    const preview = await f.command("dwPreset.agentPreviewChange", {
      scope: f.scope,
      presetId: f.preset.id,
      baseVersion: 2,
      summary: "改说明",
      operations: [{ action: "update-info", description: "并发修改" }]
    });
    if (preview?.status !== "accepted") throw new Error("Expected preview");
    const change = DwPresetChangeSchema.strip().parse(preview.payload);

    // Simulate external edit bumping disk version to 3 before user accepts.
    await f.store.save({ ...f.preset, description: "工作台已抢先保存" });
    f.submitReview(change, { selected: ["accept"] });

    expect(
      await f.command("dwPreset.agentApplyChange", {
        ...change,
        reviewRequestId: "review_1"
      })
    ).toMatchObject({
      status: "rejected",
      error: { code: "dw_preset.version_conflict" }
    });
    expect((await f.store.get(f.preset.id)).description).toBe(
      "工作台已抢先保存"
    );
    expect(f.changed).not.toHaveBeenCalled();

    // Ensure createBlankDwPreset compatibility stays intact.
    expect(createBlankDwPreset({ id: "x", name: "n" }).version).toBe(1);
  });
});

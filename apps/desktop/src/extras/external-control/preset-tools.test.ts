import {
  createDefaultGeneralSettings,
  type CommandEnvelope,
  type CommandResult,
  type DwPreset,
  type DwPresetTestRunResult
} from "@deepwrite/contracts";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import { DwPresetError, DwPresetStore } from "../../utilities/dw-preset/store";
import {
  callExternalControlTool,
  type ExternalControlAppState
} from "./tool-routes";
import { createTrashStore } from "./trash-store";

interface PresetDetail {
  presets: { id: string; name: string; version: number }[];
  preset: { content: DwPreset; revision: string };
}
interface Mutation {
  id: string;
  title: string;
  revision?: string;
  renamed?: boolean;
  trashId?: string;
}
interface TestView {
  testId: string;
  status: string;
  result?: DwPresetTestRunResult;
}
interface TeamDetail {
  team: {
    settings: {
      teams: {
        parentAgentId: string;
        subagents: {
          id: string;
          name: string;
          agentMode: string;
          dwPreset?: {
            preset: DwPreset;
            defaultMode: string;
            variantOverrides: Record<string, string | null>;
          };
        }[];
      }[];
    };
  };
}

function testResult(delivery: string): DwPresetTestRunResult {
  return { ok: true, delivery, warnings: [], durationMs: 5 };
}

describe("external DW preset tools", () => {
  let root: string;
  let presets: DwPresetStore;
  let teams: AgentTeamConfigStore;
  let state: ExternalControlAppState;
  let trash: ReturnType<typeof createTrashStore>;
  let enabled = true;
  const broadcast = vi.fn();
  const testRuns: CommandEnvelope[] = [];
  let finishTest: ((result: CommandResult) => void) | undefined;

  const call = <T = Mutation>(name: string, args: Record<string, unknown>) =>
    callExternalControlTool(state, name, args, {
      trash,
      client: { name: "test-client" }
    }) as Promise<T>;
  const detail = (presetId: string) =>
    call<PresetDetail>("list_presets", { presetId });

  async function run(command: CommandEnvelope): Promise<unknown> {
    switch (command.type) {
      case "dwPreset.list":
        return presets.list();
      case "dwPreset.get":
        return presets.get(command.payload.id);
      case "dwPreset.save":
        return presets.save(command.payload.preset);
      case "dwPreset.create":
        return presets.create(command.payload.name);
      case "dwPreset.duplicate":
        return presets.duplicate(command.payload.id);
      case "dwPreset.delete":
        return presets.delete(command.payload.id);
      case "dwPreset.listTrash":
        return { items: await presets.listTrash() };
      case "dwPreset.restore":
        return presets.restore(command.payload.fileName);
      case "dwPreset.importPreset":
        return presets.importPreset(command.payload.preset);
      case "dwPreset.cancelTestRun":
        finishTest?.({
          status: "rejected",
          requestId: command.id,
          error: { code: "dwPreset.test_cancelled", message: "cancelled" }
        });
        return { cancelled: true };
      case "agentTeams.create":
        return teams.create(command.payload);
      case "agentTeams.save":
        return teams.save(command.payload);
      default:
        throw new Error(`unexpected command ${command.type}`);
    }
  }

  async function route(command: CommandEnvelope): Promise<CommandResult> {
    if (command.type === "dwPreset.testRun") {
      testRuns.push(command);
      return new Promise((resolve) => {
        finishTest = resolve;
      });
    }
    try {
      return {
        status: "accepted",
        requestId: command.id,
        payload: await run(command)
      };
    } catch (error: unknown) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: error instanceof DwPresetError ? error.code : "core.failed",
          message: error instanceof Error ? error.message : "failed"
        }
      };
    }
  }

  async function presetWithParts(name: string): Promise<PresetDetail> {
    const created = await call("manage_preset", { action: "create", name });
    const { preset } = await detail(created.id);
    await call("save_preset", {
      presetId: created.id,
      baseRevision: preset.revision,
      preset: {
        ...preset.content,
        groups: [
          {
            id: "style",
            name: "文笔",
            variants: [
              { id: "plain", name: "冷白描", content: "短句。" },
              { id: "warm", name: "暖色", content: "长句。" }
            ]
          }
        ],
        modes: [
          ...preset.content.modes,
          {
            id: "night",
            name: "夜行",
            instruction: "",
            requiredInputs: [],
            selection: { style: "plain" }
          }
        ],
        samples: [{ name: "雾港", task: "写一场雨夜追逐。", rules: "无魔法" }]
      }
    });
    return detail(created.id);
  }

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "deepwrite-preset-")));
    presets = new DwPresetStore({ directory: join(root, "presets") });
    teams = new AgentTeamConfigStore(join(root, "user-data"));
    trash = createTrashStore({ directory: () => join(root, "trash") });
    state = {
      appVersion: "1.0.0",
      platform: "darwin",
      rendererReady: () => true,
      activeRunCount: () => 0,
      generalSettings: () => ({
        ...createDefaultGeneralSettings(),
        experimentalDwPreset: enabled
      }),
      core: route,
      command: route,
      broadcastChange: broadcast,
      windowRequest: () => Promise.resolve({ dirty: false }),
      agentTeams: () => teams.list(),
      dataDirectory: () => root
    };
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  beforeEach(() => {
    enabled = true;
    broadcast.mockClear();
  });

  it("refuses every preset tool while DW presets are off", async () => {
    enabled = false;
    for (const [name, args] of [
      ["list_presets", {}],
      ["manage_preset", { action: "create", name: "关闭时" }],
      ["preset_test", { action: "get", testId: "dwtest_none" }],
      ["manage_team_preset_member", { action: "add", teamId: "t" }]
    ] as const) {
      await expect(call(name, args)).rejects.toMatchObject({
        code: "external.invalid_input",
        message: expect.stringContaining("DW 预设") as string
      });
    }
    expect((await presets.list()).presets).toHaveLength(0);
  });

  it("creates a preset and saves it only from the revision it read", async () => {
    const created = await call("manage_preset", {
      action: "create",
      name: "冷面掌世者"
    });
    const { presets: listed, preset } = await detail(created.id);
    expect(listed.map(({ name }) => name)).toContain("冷面掌世者");
    const saved = await call("save_preset", {
      presetId: created.id,
      baseRevision: preset.revision,
      preset: { ...preset.content, description: "世界规则优先" }
    });
    expect(saved.revision).toBe(String(preset.content.version + 1));
    expect((await detail(created.id)).preset.content.description).toBe(
      "世界规则优先"
    );
    expect(broadcast).toHaveBeenCalledWith({
      domain: "preset",
      resourceId: created.id
    });
    await expect(
      call("save_preset", {
        presetId: created.id,
        baseRevision: preset.revision,
        preset: { ...preset.content, description: "旧版覆盖" }
      })
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    expect((await detail(created.id)).preset.content.description).toBe(
      "世界规则优先"
    );
  });

  it("names the field that makes a preset invalid", async () => {
    const created = await call("manage_preset", {
      action: "create",
      name: "错误预设"
    });
    const { preset } = await detail(created.id);
    await expect(
      call("save_preset", {
        presetId: created.id,
        baseRevision: preset.revision,
        preset: { ...preset.content, modes: [] }
      })
    ).rejects.toMatchObject({
      code: "external.invalid_input",
      message: expect.stringContaining("modes") as string
    });
  });

  it("imports a copy under a new id and name when both are taken", async () => {
    const created = await call("manage_preset", {
      action: "create",
      name: "导入源"
    });
    const { preset } = await detail(created.id);
    const imported = await call("manage_preset", {
      action: "import",
      preset: preset.content
    });
    expect(imported.renamed).toBe(true);
    expect(imported.id).not.toBe(created.id);
    expect(imported.title).not.toBe("导入源");
    const copy = await call("manage_preset", {
      action: "duplicate",
      presetId: created.id
    });
    expect(copy.title).toContain("导入源");
  });

  it("deletes into the preset trash and restores through restore_trash_item", async () => {
    const created = await call("manage_preset", {
      action: "create",
      name: "待删预设"
    });
    const deleted = await call("manage_preset", {
      action: "delete",
      presetId: created.id
    });
    await expect(detail(created.id)).rejects.toMatchObject({
      code: "external.not_found"
    });
    const { items } = await call<{
      items: { trashId: string; kind: string; expiresAt: string | null }[];
    }>("list_trash", {});
    expect(items).toContainEqual(
      expect.objectContaining({
        trashId: deleted.trashId,
        kind: "preset",
        expiresAt: null
      })
    );
    const restored = await call("restore_trash_item", {
      trashId: deleted.trashId
    });
    expect(restored).toMatchObject({ id: created.id, title: "待删预设" });
    expect((await detail(created.id)).preset.content.name).toBe("待删预设");
  });

  it("starts a trial run from a sample and reports its result on get", async () => {
    const { preset } = await presetWithParts("试运行预设");
    const started = await call<TestView>("preset_test", {
      action: "start",
      presetId: preset.content.id,
      mode: "night",
      sample: "雾港",
      world: { state: "主角受伤" }
    });
    expect(started.status).toBe("running");
    expect(testRuns.at(-1)?.payload).toMatchObject({
      requestId: started.testId,
      mode: "night",
      world: { task: "写一场雨夜追逐。", rules: "无魔法", state: "主角受伤" }
    });
    finishTest?.({
      status: "accepted",
      requestId: "done",
      payload: testResult("雨夜里，他追了过去。")
    });
    await vi.waitFor(async () => {
      const view = await call<TestView>("preset_test", {
        action: "get",
        testId: started.testId
      });
      expect(view.status).toBe("completed");
      expect(view.result?.delivery).toBe("雨夜里，他追了过去。");
    });
  });

  it("stops a running trial and refuses an unknown mode", async () => {
    const { preset } = await presetWithParts("可停预设");
    await expect(
      call("preset_test", {
        action: "start",
        presetId: preset.content.id,
        mode: "missing",
        world: { task: "写" }
      })
    ).rejects.toMatchObject({
      code: "external.invalid_input",
      message: expect.stringContaining("night") as string
    });
    const started = await call<TestView>("preset_test", {
      action: "start",
      presetId: preset.content.id,
      world: { task: "写一段。" }
    });
    const stopped = await call<TestView>("preset_test", {
      action: "stop",
      testId: started.testId
    });
    expect(stopped.status).toBe("stopped");
  });

  describe("team members", () => {
    const team = async (teamId: string) =>
      (
        await call<TeamDetail>("list_agent_teams", { teamId })
      ).team.settings.teams.flatMap(({ subagents }) => subagents);
    const newTeam = async (name: string, type = "short") => {
      const before = new Set((await teams.list()).teams.map(({ id }) => id));
      const { teams: after } = await teams.create({
        name,
        workspaceType: type
      } as never);
      return after.find(({ id }) => !before.has(id))!.id;
    };

    it("adds a frozen preset member and refreshes it from the library", async () => {
      const { preset } = await presetWithParts("成员预设");
      const teamId = await newTeam("预设团队");
      const added = await call("manage_team_preset_member", {
        action: "add",
        teamId,
        presetId: preset.content.id,
        defaultMode: "night"
      });
      expect(added).toMatchObject({ title: "成员预设", presetVersion: 2 });
      const member = (await team(teamId)).find(({ id }) => id === added.id);
      expect(member).toMatchObject({
        agentMode: "pure-bare",
        dwPreset: { defaultMode: "night", variantOverrides: {} }
      });

      const latest = await detail(preset.content.id);
      await call("save_preset", {
        presetId: preset.content.id,
        baseRevision: latest.preset.revision,
        preset: {
          ...latest.preset.content,
          groups: [],
          modes: latest.preset.content.modes.filter(({ id }) => id !== "night")
        }
      });
      const updated = await call<{
        presetVersion: number;
        defaultModeReset: boolean;
        droppedOverrides: string[];
      }>("manage_team_preset_member", {
        action: "update",
        teamId,
        memberId: added.id
      });
      expect(updated).toMatchObject({
        presetVersion: 3,
        defaultModeReset: true,
        droppedOverrides: []
      });

      await call("manage_team_preset_member", {
        action: "configure",
        teamId,
        memberId: added.id,
        defaultMode: "default"
      });
      expect(
        (await team(teamId)).find(({ id }) => id === added.id)?.dwPreset
      ).toMatchObject({ defaultMode: "default", variantOverrides: {} });
      expect(broadcast).toHaveBeenCalledWith({
        domain: "agent_team",
        resourceId: teamId
      });
    });

    it("adds, configures and updates a preset member on a wemedia team", async () => {
      const { preset } = await presetWithParts("自媒体成员预设");
      const teamId = await newTeam("自媒体预设团队", "wemedia");
      const added = await call("manage_team_preset_member", {
        action: "add",
        teamId,
        presetId: preset.content.id,
        defaultMode: "night"
      });
      expect(added).toMatchObject({
        title: "自媒体成员预设",
        presetVersion: 2
      });
      expect(
        (await team(teamId)).find(({ id }) => id === added.id)
      ).toMatchObject({
        agentMode: "pure-bare",
        dwPreset: { defaultMode: "night", variantOverrides: {} }
      });

      await call("manage_team_preset_member", {
        action: "configure",
        teamId,
        memberId: added.id,
        defaultMode: "default"
      });
      expect(
        (await team(teamId)).find(({ id }) => id === added.id)?.dwPreset
      ).toMatchObject({ defaultMode: "default", variantOverrides: {} });

      const latest = await detail(preset.content.id);
      await call("save_preset", {
        presetId: preset.content.id,
        baseRevision: latest.preset.revision,
        preset: {
          ...latest.preset.content,
          groups: [],
          modes: latest.preset.content.modes.filter(({ id }) => id !== "night")
        }
      });
      const updated = await call<{
        presetVersion: number;
        defaultModeReset: boolean;
        droppedOverrides: string[];
      }>("manage_team_preset_member", {
        action: "update",
        teamId,
        memberId: added.id
      });
      expect(updated).toMatchObject({
        presetVersion: 3,
        defaultModeReset: false,
        droppedOverrides: []
      });
    });

    it("names the problem when a member cannot be added or found", async () => {
      const { preset } = await presetWithParts("拒绝预设");
      const teamId = await newTeam("拒绝团队");
      await expect(
        call("manage_team_preset_member", {
          action: "add",
          teamId,
          presetId: preset.content.id,
          defaultMode: "nowhere"
        })
      ).rejects.toMatchObject({
        code: "external.invalid_input",
        message: expect.stringContaining("defaultMode") as string
      });
      await expect(
        call("manage_team_preset_member", {
          action: "update",
          teamId,
          memberId: "subagent_missing"
        })
      ).rejects.toMatchObject({ code: "external.not_found" });
      const academic = await newTeam("学术团队", "academic");
      await expect(
        call("manage_team_preset_member", {
          action: "add",
          teamId: academic,
          presetId: preset.content.id
        })
      ).rejects.toMatchObject({
        code: "external.invalid_input",
        message: expect.stringContaining("学术") as string
      });
    });
  });
});

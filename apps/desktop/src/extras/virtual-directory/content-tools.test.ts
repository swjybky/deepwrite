import { it, expect } from "vitest";
import type { AgentTeamSettings, DwPreset } from "@deepwrite/contracts";
import { fixture } from "./test-support";
import { virtualDirectoryTools } from "../external-control/virtual-directory-scope";

it("only adds and edits content inside existing presets and active teams", async () => {
  const f = await fixture();
  try {
    const { bookId } = f.book;
    const call = (name: string, args: Record<string, unknown> = {}) =>
      f.external.callVirtualDirectoryTool(name, args, bookId);
    const { id: presetId } = await f.presets.create("Fog");
    const { teams } = await f.teams.create({
      workspaceType: "short",
      name: "Writers"
    });
    const teamId = teams.find((team) => team.name === "Writers")!.id;
    await f.teams.setBookBinding({
      bookId,
      workspaceType: "short",
      teamIds: [teamId]
    });
    const other = (
      await f.teams.create({ workspaceType: "short", name: "Other" })
    ).teams.find((team) => team.name === "Other")!.id;
    for (const name of [
      "list_presets",
      "save_preset",
      "save_agent_team",
      "list_agent_teams",
      "manage_team_preset_member"
    ])
      expect(virtualDirectoryTools).toContain(name);
    expect(await call("list_agent_teams")).toMatchObject({
      teams: [{ id: teamId }]
    });
    await expect(call("list_agent_teams", { teamId: other })).rejects.toThrow(
      "本书"
    );
    for (const action of ["delete", "create", "duplicate", "import"]) {
      for (const name of ["manage_preset", "manage_agent_team"])
        await expect(call(name, { action, presetId, teamId })).rejects.toThrow(
          "DeepWrite 客户端"
        );
    }
    await expect(
      call("update_work_bindings", { teamIds: [] })
    ).rejects.toThrow();
    const readTeam = async () =>
      (
        (await call("list_agent_teams", { teamId })) as {
          team: { settings: AgentTeamSettings; revision: string };
        }
      ).team;
    const readPreset = async () =>
      (
        (await call("list_presets", { presetId })) as {
          preset: { content: DwPreset; revision: string };
        }
      ).preset;
    const preset = await readPreset();
    preset.content.groups.push({
      id: "voice",
      name: "Voice",
      variants: [{ id: "quiet", name: "Quiet", content: "Speak softly." }]
    });
    preset.content.modes.push({
      id: "night",
      name: "Night",
      instruction: "",
      requiredInputs: [],
      selection: { voice: "quiet" }
    });
    const edit = {
      presetId,
      preset: preset.content,
      baseRevision: preset.revision
    };
    await call("save_preset", edit);
    await expect(call("save_preset", edit)).rejects.toMatchObject({
      code: "external.stale_revision"
    });
    const latest = await readPreset();
    expect(latest.content.groups).toEqual(preset.content.groups);
    await expect(
      call("save_preset", {
        ...edit,
        baseRevision: latest.revision,
        preset: { ...latest.content, id: "different" }
      })
    ).rejects.toThrow("ID");
    await expect(
      call("save_preset", {
        ...edit,
        baseRevision: latest.revision,
        preset: { ...latest.content, modes: latest.content.modes.slice(0, 1) }
      })
    ).rejects.toThrow("搭配");
    const { settings, revision } = await readTeam();
    const member = {
      id: "editor",
      name: "Editor",
      description: "Review",
      systemPrompt: "Check text",
      enabled: true,
      agentMode: "standard" as const,
      modelMode: "inherit" as const
    };
    settings.teams[0]!.subagents.push(member);
    const save = { teamId, settings, baseRevision: revision };
    await expect(
      call("save_agent_team", { ...save, teamId: other })
    ).rejects.toThrow("本书");
    await call("save_agent_team", save);
    await expect(call("save_agent_team", save)).rejects.toMatchObject({
      code: "external.stale_revision"
    });
    await expect(
      call("manage_team_preset_member", {
        action: "add",
        teamId: other,
        presetId
      })
    ).rejects.toThrow("本书");
    const { id: memberId } = (await call("manage_team_preset_member", {
      action: "add",
      teamId,
      presetId
    })) as { id: string };
    const updated = await readTeam();
    const subs = updated.settings.teams[0]!.subagents;
    subs.find((item) => item.id === member.id)!.systemPrompt = "Check pacing";
    await call("save_agent_team", {
      teamId,
      settings: updated.settings,
      baseRevision: updated.revision
    });
    const check = await readTeam();
    const list = check.settings.teams[0]!.subagents;
    expect(list.find((item) => item.id === member.id)?.systemPrompt).toBe(
      "Check pacing"
    );
    const attempt = () =>
      call("save_agent_team", {
        teamId,
        settings: check.settings,
        baseRevision: check.revision
      });
    delete list.find((item) => item.id === memberId)!.dwPreset;
    await expect(attempt()).rejects.toThrow("解绑");
    check.settings.teams[0]!.subagents = list.filter(
      (item) => item.id !== memberId
    );
    await expect(attempt()).rejects.toThrow("删除团队成员");
    latest.content.persona.prompt = "Remember the tide";
    await call("save_preset", {
      presetId,
      preset: latest.content,
      baseRevision: latest.revision
    });
    await call("manage_team_preset_member", {
      action: "update",
      teamId,
      memberId
    });
    await call("manage_team_preset_member", {
      action: "configure",
      teamId,
      memberId,
      defaultMode: "night"
    });
    expect(
      (await readTeam()).settings.teams[0]!.subagents.find(
        (item) => item.id === memberId
      )?.dwPreset
    ).toMatchObject({
      defaultMode: "night",
      preset: { persona: { prompt: "Remember the tide" } }
    });
    await f.teams.setBookBinding({
      bookId,
      workspaceType: "short",
      teamIds: [other]
    });
    await expect(
      call("manage_team_preset_member", { action: "update", teamId, memberId })
    ).rejects.toThrow("本书");
  } finally {
    await f.cleanup();
  }
}, 30000);

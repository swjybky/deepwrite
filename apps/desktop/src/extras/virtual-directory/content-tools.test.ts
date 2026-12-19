import { it, expect, vi } from "vitest";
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
    expect(await call("save_preset", edit)).toMatchObject({
      teamSync: { status: "synced", teamIds: [], updatedMembers: 0 }
    });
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
    await call("manage_team_preset_member", {
      action: "configure",
      teamId,
      memberId,
      defaultMode: "night",
      enabledModes: ["night"]
    });
    const updated = await readTeam();
    const subs = updated.settings.teams[0]!.subagents;
    subs.find((item) => item.id === memberId)!.enabled = false;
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
    expect(
      await call("save_preset", {
        presetId,
        preset: latest.content,
        baseRevision: latest.revision
      })
    ).toMatchObject({
      teamSync: { status: "synced", teamIds: [teamId], updatedMembers: 1 }
    });
    expect((await readTeam()).revision).not.toBe(check.revision);
    expect(
      (await readTeam()).settings.teams[0]!.subagents.find(
        (item) => item.id === memberId
      )
    ).toMatchObject({
      enabled: false,
      dwPreset: {
        defaultMode: "night",
        enabledModes: ["night"],
        preset: { persona: { prompt: "Remember the tide" } }
      }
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

it("refreshes all matching copies in active teams, including shared and default teams", async () => {
  const f = await fixture();
  try {
    const { bookId } = f.book;
    const otherBook = (
      await f.store.createShortBook({ title: "Snow", genre: "悬疑" }, f.parent)
    ).resource.id;
    const preset = await f.presets.create("Fog");
    const otherPreset = await f.presets.create("Wind");
    const create = async (name: string) => {
      const { teams } = await f.teams.create({ workspaceType: "short", name });
      return teams.find((team) => team.name === name)!.id;
    };
    const shared = await create("Shared");
    const local = await create("Local");
    const other = await create("Other");
    const bind = (bookId: string, teamIds: string[]) =>
      f.teams.setBookBinding({ bookId, workspaceType: "short", teamIds });
    await bind(bookId, [shared, local]);
    await bind(otherBook, [shared, other]);
    await f.teams.setEnabled({ teamId: other, enabled: true });
    const add = (teamId: string, name: string, presetId = preset.id) =>
      f.call("manage_team_preset_member", {
        action: "add",
        teamId,
        presetId,
        name
      });
    await add(shared, "A");
    await add(shared, "B");
    await add(shared, "C", otherPreset.id);
    await add(local, "D");
    await add(other, "E");
    const members = async (teamId: string) => {
      const { teams } = await f.teams.list();
      return teams
        .find((team) => team.id === teamId)!
        .settings.teams.flatMap((group) => group.subagents)
        .filter((m) => m.dwPreset);
    };
    const before = await members(other);
    const save = (source: DwPreset) =>
      f.external.callVirtualDirectoryTool(
        "save_preset",
        {
          presetId: source.id,
          preset: { ...source, description: "Version " + source.version },
          baseRevision: String(source.version)
        },
        bookId
      );
    expect(await save(preset)).toMatchObject({
      teamSync: {
        status: "synced",
        teamIds: [shared, local],
        updatedMembers: 3
      }
    });
    const latest = await f.presets.get(preset.id);
    expect((await members(shared)).map((m) => m.dwPreset?.preset)).toEqual([
      latest,
      latest,
      otherPreset
    ]);
    expect((await members(local))[0]?.dwPreset?.preset).toEqual(latest);
    expect(await members(other)).toEqual(before);
    expect((await f.teams.list()).bookBindings?.[otherBook]).toEqual([
      shared,
      other
    ]);

    await bind(bookId, []);
    expect(await save(latest)).toMatchObject({
      teamSync: { status: "synced", teamIds: [other], updatedMembers: 1 }
    });
    expect((await members(other))[0]?.dwPreset?.preset).toEqual(
      await f.presets.get(preset.id)
    );
    expect((await members(shared))[0]?.dwPreset?.preset).toEqual(latest);
  } finally {
    await f.cleanup();
  }
}, 30000);

it("reports a committed preset separately when team persistence fails", async () => {
  const f = await fixture();
  try {
    const preset = await f.presets.create("Fog");
    const sync = vi
      .spyOn(f.teams, "syncBookPreset")
      .mockRejectedValueOnce(new Error("write failed"));
    const input = {
      presetId: preset.id,
      preset,
      baseRevision: String(preset.version)
    };
    const saved = await f.external.callVirtualDirectoryTool(
      "save_preset",
      input,
      f.book.bookId
    );
    const latest = await f.presets.get(preset.id);
    expect(latest.version).toBeGreaterThan(preset.version);
    expect(saved).toMatchObject({
      revision: String(latest.version),
      teamSync: { status: "failed" }
    });
    const standalone = await f.call("save_preset", {
      ...input,
      preset: latest,
      baseRevision: String(latest.version)
    });
    expect(standalone).not.toHaveProperty("teamSync");
    expect(sync).toHaveBeenCalledTimes(1);
  } finally {
    await f.cleanup();
  }
});

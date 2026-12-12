import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DwPresetSchema,
  createDwPresetMember,
  dwPresetMemberSystemPrompt
} from "@deepwrite/contracts";
import { AgentTeamConfigStore } from "./agent-team-config-store";

const roots = new Set<string>();

afterEach(async () => {
  await Promise.all(
    [...roots].map((root) => rm(root, { recursive: true, force: true }))
  );
  roots.clear();
});

const preset = DwPresetSchema.parse({
  format: "deepwrite.dw-preset",
  schemaVersion: 1,
  id: "lantern-keeper",
  name: "灯塔掌世者",
  description: "",
  version: 1,
  persona: { name: "守灯人", prompt: "我守着这座城。", dialogue: [] },
  groups: [
    {
      id: "style",
      name: "文笔",
      variants: [
        { id: "plain", name: "白描", content: "白描" },
        { id: "warm", name: "温暖", content: "温暖" }
      ]
    }
  ],
  modes: [
    {
      id: "prose",
      name: "正文",
      instruction: "",
      requiredInputs: [],
      selection: { style: "plain" }
    }
  ]
});

function presetMember(variantOverrides: Record<string, string | null>) {
  return {
    id: "keeper",
    name: "灯塔掌世者",
    description: "组织世界",
    systemPrompt: dwPresetMemberSystemPrompt(preset),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: "inherit",
    dwPreset: { ...createDwPresetMember(preset), variantOverrides }
  };
}

describe("DW preset member variant overrides", () => {
  it("clears overrides stored by older versions and rewrites the catalog", async () => {
    const root = await mkdtemp(join(tmpdir(), "deepwrite-dw-overrides-"));
    roots.add(root);
    const store = new AgentTeamConfigStore(root);
    await store.list();

    const file = join(root, "config", "agent-team-profiles.json");
    const disk = JSON.parse(await readFile(file, "utf8"));
    const short = disk.teams.find(
      (team: { workspaceType: string }) => team.workspaceType === "short"
    );
    short.settings.teams[0].subagents.push(presetMember({ style: "warm" }));
    await writeFile(file, JSON.stringify(disk), "utf8");

    const snapshot = await new AgentTeamConfigStore(root).list();
    const member = snapshot.teams
      .find(({ id }) => id === short.id)!
      .settings.teams[0]!.subagents.find(({ id }) => id === "keeper");
    expect(member?.dwPreset?.variantOverrides).toEqual({});

    const rewritten = JSON.parse(await readFile(file, "utf8"));
    const stored = rewritten.teams
      .find(({ id }: { id: string }) => id === short.id)
      .settings.teams[0].subagents.find(
        ({ id }: { id: string }) => id === "keeper"
      );
    expect(stored.dwPreset.variantOverrides).toEqual({});
  });
});

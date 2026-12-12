import {
  SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH,
  createDwPresetSubagent,
  dwPresetMemberSystemPrompt,
  updateDwPresetMember,
  type ShortAgentSubagentDefinition
} from "@deepwrite/contracts";
import {
  ExternalTeamPresetMemberResultSchema,
  type ExternalManageTeamPresetMemberInput
} from "@deepwrite/contracts/external-control";
import { randomUUID } from "node:crypto";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  requireField,
  type MutationContext
} from "./mutation-client";
import { assertPresetsEnabled, getPreset } from "./preset-tools";
import { agentTeamRevision } from "./team-read-tools";
import {
  assertWritableTeam,
  requireTeam,
  writeTeamSettings
} from "./team-write-tools";

function memberNotFound(): ExternalControlError {
  return new ExternalControlError(
    "external.not_found",
    "这个团队里找不到该 DW 预设成员。请用 list_agent_teams 和 teamId 确认成员 ID。"
  );
}

export async function manageTeamPresetMember(
  context: MutationContext,
  input: ExternalManageTeamPresetMemberInput
) {
  assertPresetsEnabled(context);
  assertNoActiveRun(context);
  const team = await requireTeam(context, input.teamId);
  assertWritableTeam(team);
  if (team.workspaceType === "academic")
    throw new ExternalControlError(
      "external.invalid_input",
      "学术团队不支持 DW 预设成员。"
    );
  const settings = structuredClone(team.settings);
  const memberTeams: {
    parentAgentId: string;
    subagents: ShortAgentSubagentDefinition[];
  }[] = settings.teams;
  const extra: {
    defaultModeReset?: boolean;
    droppedOverrides?: string[];
    droppedModes?: string[];
  } = {};
  let member: ShortAgentSubagentDefinition;

  if (input.action === "add") {
    const preset = await getPreset(
      context,
      requireField(input.presetId, "add", "presetId")
    );
    const target = input.parentAgentId
      ? memberTeams.find(
          ({ parentAgentId }) => parentAgentId === input.parentAgentId
        )
      : memberTeams[0];
    if (!target)
      throw new ExternalControlError(
        "external.invalid_input",
        `团队里没有主智能体「${input.parentAgentId}」。可用的：${memberTeams.map(({ parentAgentId }) => parentAgentId).join("、")}。`
      );
    member = createDwPresetSubagent({
      id: `subagent_${randomUUID().slice(0, 8)}`,
      name: input.name ?? preset.name,
      description: (
        input.description ??
        (preset.description.trim() ||
          `按「${preset.name}」预设推演世界并交付成稿。`)
      ).slice(0, SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH),
      preset,
      defaultMode:
        input.defaultMode ?? input.enabledModes?.[0] ?? preset.modes[0]!.id,
      ...(input.enabledModes ? { enabledModes: input.enabledModes } : {}),
      variantOverrides: input.variantOverrides ?? {},
      model: input.modelId
        ? {
            modelMode: "custom",
            modelId: input.modelId,
            ...(input.thinkingLevel
              ? { thinkingLevel: input.thinkingLevel }
              : {})
          }
        : { modelMode: "inherit" }
    });
    target.subagents.push(member);
  } else {
    const memberId = requireField(input.memberId, input.action, "memberId");
    const found = memberTeams
      .flatMap(({ subagents }) => subagents)
      .find(({ id }) => id === memberId);
    if (!found?.dwPreset) throw memberNotFound();
    member = found;
    const dwPreset = found.dwPreset;
    if (input.action === "update") {
      const latest = await getPreset(context, dwPreset.preset.id);
      const update = updateDwPresetMember(dwPreset, latest);
      found.dwPreset = update.member;
      found.systemPrompt = dwPresetMemberSystemPrompt(latest);
      extra.defaultModeReset = update.defaultModeReset;
      extra.droppedOverrides = update.droppedOverrides;
      extra.droppedModes = update.droppedModes;
    } else {
      if (!input.defaultMode && !input.variantOverrides && !input.enabledModes)
        throw new ExternalControlError(
          "external.invalid_input",
          "configure 需要提供 defaultMode、enabledModes 或 variantOverrides。"
        );
      const enabledModes = input.enabledModes ?? dwPreset.enabledModes;
      const defaultMode = input.defaultMode ?? dwPreset.defaultMode;
      found.dwPreset = {
        ...dwPreset,
        ...(input.enabledModes ? { enabledModes: input.enabledModes } : {}),
        defaultMode:
          enabledModes &&
          !enabledModes.includes(defaultMode) &&
          !input.defaultMode
            ? enabledModes[0]!
            : defaultMode,
        ...(input.variantOverrides
          ? { variantOverrides: input.variantOverrides }
          : {})
      };
    }
  }

  const saved = await writeTeamSettings(context, team.id, settings);
  context.broadcastChange({ domain: "agent_team", resourceId: team.id });
  return ExternalTeamPresetMemberResultSchema.parse({
    id: member.id,
    title: member.name,
    revision: agentTeamRevision(saved),
    presetVersion: member.dwPreset!.preset.version,
    ...extra
  });
}

import { isDeepStrictEqual } from "node:util";
import type {
  AgentTeamProfile,
  AgentTeamProfileSaveInput,
  DwPreset
} from "@deepwrite/contracts";
import { ExternalControlError } from "./errors";

function deny(message: string): never {
  throw new ExternalControlError("external.invalid_input", message);
}

// Whole-object saves must not turn an omitted member into an implicit removal.
export function assertTeamContentEdit(
  current: AgentTeamProfile,
  next: AgentTeamProfileSaveInput["settings"]
) {
  if (current.workspaceType !== next.workspaceType) deny("不能更换团队类型。");
  for (const group of current.settings.teams) {
    const updated = next.teams.find(
      (item) => item.parentAgentId === group.parentAgentId
    );
    if (!updated) deny("不能移除主智能体。");
    for (const member of group.subagents) {
      const saved = updated.subagents.find((item) => item.id === member.id);
      if (!saved) deny("不能删除团队成员或更换其所属主智能体。");
      if (
        member.dwPreset &&
        (!saved.dwPreset ||
          saved.dwPreset.hash !== member.dwPreset.hash ||
          !isDeepStrictEqual(saved.dwPreset.preset, member.dwPreset.preset))
      )
        deny(
          "不能解绑或替换成员预设。用 preset save 保存原预设会自动刷新本书生效团队中的所有关联成员。"
        );
    }
    for (const member of updated.subagents) {
      if (
        member.dwPreset &&
        !group.subagents.some((item) => item.id === member.id && item.dwPreset)
      )
        deny("请通过 team add-preset 把已有预设添加为团队成员。");
    }
  }
}

export function assertPresetContentEdit(current: DwPreset, next: DwPreset) {
  for (const group of current.groups) {
    const updated = next.groups.find((item) => item.id === group.id);
    if (
      !updated ||
      group.variants.some(
        (v) => !updated.variants.some((item) => item.id === v.id)
      )
    )
      deny("不能删除已有部件组或版本，请保留原 ID。");
  }
  if (
    current.modes.some(
      (mode) => !next.modes.some((item) => item.id === mode.id)
    )
  )
    deny("不能删除已有搭配，请保留原 ID。");
  if (
    next.samples.length < current.samples.length ||
    next.persona.dialogue.length < current.persona.dialogue.length
  )
    deny("不能删除已有样例或对话体宣言条目。");
}

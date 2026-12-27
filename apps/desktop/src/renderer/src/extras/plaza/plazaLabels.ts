import type { PlazaWorkspaceType } from "@deepwrite/contracts/renderer";
import { registerFeatureMessages } from "../../i18n";
import plazaEn from "../../i18n/messages/extras/plaza/en-US";
import plazaZh from "../../i18n/messages/extras/plaza/zh-CN";
import { workspaceTypeLabel } from "../agent-team-marketplace/teamPlazaLabels";

export { teamPlazaT as sharedT } from "../agent-team-marketplace/teamPlazaLabels";
export { statusLabel } from "../agent-team-marketplace/teamPlazaLabels";
export const plazaT = registerFeatureMessages("extras.plaza", {
  "zh-CN": plazaZh,
  "en-US": plazaEn
});

const WORKSPACE_TYPES: readonly PlazaWorkspaceType[] = [
  "short",
  "script",
  "long",
  "wemedia",
  "academic",
  "mystery"
];

export function plazaTypeLabel(type: PlazaWorkspaceType): string {
  return type === "mystery" ? plazaT("mystery") : workspaceTypeLabel(type);
}

export const plazaTypeOptions = () =>
  WORKSPACE_TYPES.map((value) => ({ value, label: plazaTypeLabel(value) }));

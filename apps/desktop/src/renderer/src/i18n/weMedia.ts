import { createScopedTranslator } from "./index";
import {
  DEFAULT_WEMEDIA_STAGES,
  type WeMediaStage
} from "@deepwrite/contracts/renderer";
export const wm = createScopedTranslator("workspace.wemedia");
export function stageLabel(
  stage: WeMediaStage,
  field: "title" | "description" = "title"
) {
  const role = stage.role;
  if (
    role === "custom" ||
    DEFAULT_WEMEDIA_STAGES.find((item) => item.id === stage.id)?.[field] !==
      stage[field]
  )
    return stage[field];
  return field === "title" ? wm(role) : wm(`${role}Desc`);
}

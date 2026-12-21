import type { DwReferenceTarget } from "../subagent-types";
import {
  currentWeMediaWorkspace,
  type WeMediaWorkspaceToolSharedState
} from "./shared";

export function weMediaReferenceTargets(
  state: WeMediaWorkspaceToolSharedState
): DwReferenceTarget[] {
  const workspace = currentWeMediaWorkspace(state);
  return [
    ...workspace.stages.map((stage) => ({
      title: stage.title,
      locator: `stage/${stage.id}`
    })),
    { title: "AGENTS.md", locator: "agents_md/agents_md" },
    {
      title: "自媒体写作上下文（AGENTS.md）",
      locator: "agents_md/agents_md"
    },
    { title: "自媒体写作上下文", locator: "agents_md/agents_md" },
    { title: "写作上下文", locator: "agents_md/agents_md" }
  ];
}

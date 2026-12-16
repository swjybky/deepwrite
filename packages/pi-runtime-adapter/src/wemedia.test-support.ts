import {
  DEFAULT_WEMEDIA_STAGES,
  createShortWorkspaceContentRevision,
  WeMediaWorkspaceSnapshotSchema,
  getDefaultWeMediaAgentProfile,
  type WeMediaWorkspaceSnapshot
} from "@deepwrite/contracts";
import type { AgentRunInput } from "./runtime-types";

export function article(
  body = "初稿。",
  customCount = 1
): WeMediaWorkspaceSnapshot {
  const stages = [
    ...DEFAULT_WEMEDIA_STAGES,
    ...Array.from({ length: customCount }, (_, i) => ({
      id: `stage_${i}`,
      title: `访谈${i}`,
      description: "核查访谈记录",
      role: "custom",
      builtin: false,
      enabled: true
    }))
  ];
  return WeMediaWorkspaceSnapshotSchema.parse({
    id: "book_article",
    title: "专栏",
    genre: "观点评论",
    agentsMd: "尽量使用作者的第一人称叙述。",
    projectRevision: 7,
    activeStageId: "body",
    existingImagePaths: ["images/chart.png"],
    stages: stages.map((stage) => {
      const content = stage.id === "body" ? body : "";
      return {
        ...stage,
        content,
        revision: createShortWorkspaceContentRevision(content),
        characterCount: content.length
      };
    })
  });
}
export function articleRun(workspace = article()): AgentRunInput {
  return {
    sessionId: "session",
    runId: "run",
    prompt: "写一篇专栏",
    workspaceContext: { wemediaWorkspace: workspace },
    wemediaAgentProfile: getDefaultWeMediaAgentProfile()
  };
}

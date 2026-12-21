import type { AgentTool } from "@earendil-works/pi-agent-core";
import { buildAskUserQuestionTool } from "../ask-user-question-tool";
import {
  buildLoadSkillTool,
  buildQueryLinkedMaterialEntriesTool
} from "../short-agent-tools/catalog-tools";
import { buildWeMediaReadTool } from "./read";
import { buildWeMediaCreateTool } from "./create";
import { buildWeMediaEditTool } from "./edit";
import { buildWeMediaDeleteTool } from "./delete";
import {
  createWeMediaWorkspaceToolSharedState,
  refreshWorkspace,
  type BuildWeMediaWorkspaceToolsInput,
  type ToolContext,
  type WeMediaToolDetails
} from "./shared";

export {
  createWeMediaWritingReader,
  type WeMediaWritingReader
} from "./core-reader";
export { weMediaReferenceTargets } from "./reference-targets";
export {
  createWeMediaWorkspaceToolSharedState,
  currentWeMediaWorkspace,
  settleWeMediaMutations,
  type BuildWeMediaWorkspaceToolsInput,
  type WeMediaWorkspaceToolSharedState,
  type WeMediaToolDetails
} from "./shared";

export function isWeMediaWorkspaceToolDetails(
  value: unknown
): value is WeMediaToolDetails {
  return (
    !!value &&
    typeof value === "object" &&
    "kind" in value &&
    value.kind === "wemedia-workspace-mutation"
  );
}

export function buildWeMediaWorkspaceTools(
  input: BuildWeMediaWorkspaceToolsInput
): AgentTool[] {
  const state =
    input.sharedState ?? createWeMediaWorkspaceToolSharedState(input.workspace);
  const ctx: ToolContext = {
    input,
    state,
    english: input.promptLocale === "en-US",
    fullyRead: new Map()
  };
  input.onContextCompacted?.(() => ctx.fullyRead.clear());
  const tools: AgentTool[] = [
    buildWeMediaReadTool(ctx),
    buildWeMediaEditTool(ctx),
    buildWeMediaCreateTool(ctx),
    buildWeMediaDeleteTool(ctx)
  ];
  // Serialize Core reads and proposal replay across the lead and parallel members.
  return [
    ...tools.map((tool): AgentTool => ({
      ...tool,
      execute(call, params, signal, update) {
        const result = state.queue.then(async () => {
          signal?.throwIfAborted();
          if (
            tool.name !== "read" ||
            (params as { kind?: string }).kind !== "manual_revision"
          )
            await refreshWorkspace(ctx, signal);
          signal?.throwIfAborted();
          return tool.execute(call, params, signal, update);
        });
        state.queue = result.then(
          () => {},
          () => {}
        );
        return result;
      }
    })),
    ...(input.includeAskUserQuestion === false
      ? []
      : [buildAskUserQuestionTool(input.requestUserInput, input.promptLocale)]),
    ...(input.attachedMaterials?.length || input.queryMaterials
      ? [buildQueryLinkedMaterialEntriesTool(input)]
      : []),
    ...(input.attachedSkills?.length ? [buildLoadSkillTool(input)] : [])
  ];
}

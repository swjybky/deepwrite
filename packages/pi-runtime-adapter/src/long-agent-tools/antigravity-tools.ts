import { Check } from "typebox/value";
import { createMaterialQueryRunner } from "../material-query-runtime";
import type { AgentRunInput } from "../runtime-types";
import {
  buildLongWorkspaceTools,
  createLongWorkspaceToolSharedState
} from "./index";

const ALLOWED_TOOLS = new Set([
  "list",
  "read",
  "search",
  "create",
  "edit",
  "query_linked_material_entries",
  "load_skill",
  "propose_continuity_commit"
]);

export function buildAntigravityLongTools(input: AgentRunInput) {
  const workspace = input.workspaceContext?.longWorkspace;
  const profile = input.longAgentProfile;
  if (!workspace || !profile || !input.longCommandExecutor)
    throw new Error(
      "Antigravity requires an authorized long workspace reader."
    );
  const tools = buildLongWorkspaceTools({
    workspace,
    profile,
    sessionId: input.sessionId,
    runId: input.runId,
    writeApprovalMode: input.writeApprovalMode ?? "request-approval",
    attachedSkills: input.workspaceContext?.attachedSkills,
    attachedMaterials: input.workspaceContext?.attachedMaterials,
    queryMaterials: createMaterialQueryRunner(input),
    executor: input.longCommandExecutor,
    includeAskUserQuestion: false,
    sharedState: createLongWorkspaceToolSharedState()
  }).filter(({ name }) => ALLOWED_TOOLS.has(name));
  return {
    tools: tools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    })),
    execute(name: string, id: string, args: unknown, signal: AbortSignal) {
      const tool = tools.find((tool) => tool.name === name);
      if (!tool || !Check(tool.parameters, args))
        throw new Error("Invalid DeepWrite tool arguments.");
      return tool.execute(id, args, signal);
    }
  };
}

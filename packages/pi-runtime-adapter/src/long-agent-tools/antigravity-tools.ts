import { Check } from "typebox/value";
import type { AgentRunInput } from "../runtime-types";
import type { ManualRevisionReader } from "../manual-revision-read";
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
  "delete",
  "propose_continuity_commit"
]);

export function buildAntigravityLongTools(
  input: AgentRunInput,
  manualRevisionReader?: ManualRevisionReader
) {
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
    executor: input.longCommandExecutor,
    manualRevisionReader,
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
      if (!tool) throw new Error("Invalid DeepWrite tool arguments.");
      const prepared = tool.prepareArguments
        ? tool.prepareArguments(args)
        : args;
      if (!Check(tool.parameters, prepared))
        throw new Error("Invalid DeepWrite tool arguments.");
      return tool.execute(id, prepared, signal);
    }
  };
}

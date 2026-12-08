import {
  activeSubagentDraw,
  resolveSubagentChannelModel,
  type AcademicAgentId,
  type AgentProviderRuntimeConfig,
  type AgentTeamRunMode,
  type AgentTeamWorkspaceType,
  type LongAgentId,
  type MysteryAgentId,
  type ShortAgentSubagentDefinition,
  type WorkspaceAgentId
} from "@deepwrite/contracts";
import { assertModelRunSettings } from "./model-run-settings";
import { ModelNotFoundError } from "./model-config-errors";

const missingTeamModelMessage =
  "智能体团队成员配置模型不存在，请检查团队配置。";

export interface AgentTeamRunTarget {
  workspaceType: AgentTeamWorkspaceType;
  parentAgentId:
    WorkspaceAgentId | LongAgentId | "long" | AcademicAgentId | MysteryAgentId;
  /** The book being written; a book's team binding outranks the enabled team. */
  bookId?: string;
}

export interface AgentTeamRunModeDependencies {
  resolveDefinitions(
    workspaceType: AgentTeamWorkspaceType,
    parentAgentId:
      | WorkspaceAgentId
      | LongAgentId
      | "long"
      | AcademicAgentId
      | MysteryAgentId,
    bookId?: string
  ): Promise<ShortAgentSubagentDefinition[]>;
  resolveModel(
    modelId: string
  ): Promise<AgentProviderRuntimeConfig | undefined>;
  resolveParallelSubagents?(
    workspaceType: AgentTeamWorkspaceType,
    bookId?: string
  ): Promise<boolean>;
  /** Without it, or while the experimental switch is off, DW preset members do not exist at runtime. */
  isDwPresetEnabled?(): Promise<boolean>;
}

export interface ResolvedAgentTeamRuntime {
  subagentDefinitions?: ShortAgentSubagentDefinition[];
  subagentRuntimeConfigs: Record<string, AgentProviderRuntimeConfig>;
  parallelSubagents?: true;
}

export async function resolveAgentTeamRuntime(
  mode: AgentTeamRunMode | undefined,
  target: AgentTeamRunTarget | undefined,
  dependencies: AgentTeamRunModeDependencies
): Promise<ResolvedAgentTeamRuntime> {
  if (mode !== "team") {
    return { subagentRuntimeConfigs: {} };
  }
  if (!target) {
    throw new Error(
      "团队模式仅适用于短篇、剧本、长篇、学术或剧本杀创作智能体。"
    );
  }

  const resolved = await dependencies.resolveDefinitions(
    target.workspaceType,
    target.parentAgentId,
    target.bookId
  );
  const dwPresetEnabled = (await dependencies.isDwPresetEnabled?.()) === true;
  const subagentDefinitions = dwPresetEnabled
    ? resolved
    : resolved.filter((definition) => !definition.dwPreset);
  if (subagentDefinitions.length === 0) {
    throw new Error(
      "当前智能体没有已启用且含可用成员的团队，请先在“智能体团队”中完成配置。"
    );
  }

  const subagentRuntimeConfigs: Record<string, AgentProviderRuntimeConfig> = {};
  const resolveCustomModel = async (settings: {
    modelId: string;
    thinkingLevel: ShortAgentSubagentDefinition["thinkingLevel"];
    temperature: ShortAgentSubagentDefinition["temperature"];
  }): Promise<void> => {
    const resolved =
      subagentRuntimeConfigs[settings.modelId] ??
      (await dependencies
        .resolveModel(settings.modelId)
        .catch((error: unknown) => {
          if (error instanceof ModelNotFoundError) {
            throw new Error(missingTeamModelMessage);
          }
          throw error;
        }));
    if (!resolved) {
      throw new Error(missingTeamModelMessage);
    }
    assertModelRunSettings(resolved, {
      thinkingLevel: settings.thinkingLevel,
      temperature: settings.temperature
    });
    subagentRuntimeConfigs[settings.modelId] = resolved;
  };
  for (const definition of subagentDefinitions) {
    const baseModel = resolveSubagentChannelModel(definition, "base");
    if (baseModel.kind === "override") {
      await resolveCustomModel({
        modelId: baseModel.override.modelId,
        thinkingLevel: baseModel.override.thinkingLevel,
        temperature: baseModel.override.temperature
      });
    } else if (
      definition.modelMode === "custom" &&
      !definition.modelOverrides &&
      definition.modelId?.trim()
    ) {
      await resolveCustomModel({
        modelId: definition.modelId.trim(),
        thinkingLevel: definition.thinkingLevel,
        temperature: definition.temperature
      });
    }
    const draw = activeSubagentDraw(definition);
    const evaluator = draw?.evaluator;
    if (
      draw?.selection === "auto" &&
      evaluator?.modelMode === "custom" &&
      evaluator.modelId
    ) {
      await resolveCustomModel({
        modelId: evaluator.modelId,
        thinkingLevel: evaluator.thinkingLevel,
        temperature: evaluator.temperature
      });
    }
  }

  const parallelSubagents =
    (await dependencies.resolveParallelSubagents?.(
      target.workspaceType,
      target.bookId
    )) === true;
  return {
    subagentDefinitions,
    subagentRuntimeConfigs,
    ...(parallelSubagents ? { parallelSubagents: true as const } : {})
  };
}

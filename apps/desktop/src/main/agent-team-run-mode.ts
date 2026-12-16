import {
  activeSubagentDraw,
  resolveSubagentChannelModel,
  type WeMediaAgentId,
  type AcademicAgentId,
  type AgentProviderRuntimeConfig,
  type AgentTeamRoster,
  type AgentTeamRunMode,
  type AgentTeamWorkspaceType,
  type LongAgentId,
  type MysteryAgentId,
  type PromptLocale,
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
    | WorkspaceAgentId
    | LongAgentId
    | "long"
    | WeMediaAgentId
    | AcademicAgentId
    | MysteryAgentId;
  /** The book being written; a book's team binding outranks the enabled team. */
  bookId?: string;
}

export interface AgentTeamRunModeDependencies {
  resolveTeam(
    workspaceType: AgentTeamWorkspaceType,
    parentAgentId: AgentTeamRunTarget["parentAgentId"],
    bookId?: string
  ): Promise<AgentTeamRoster & { parallelSubagents: boolean }>;
  promptLocale?: PromptLocale;
  resolveModel(
    modelId: string
  ): Promise<AgentProviderRuntimeConfig | undefined>;
  /** Without it, or while the experimental switch is off, DW preset members do not exist at runtime. */
  isDwPresetEnabled?(): Promise<boolean>;
}

export interface ResolvedAgentTeamRuntime {
  subagentDefinitions?: ShortAgentSubagentDefinition[];
  subagentRuntimeConfigs: Record<string, AgentProviderRuntimeConfig>;
  parallelSubagents?: true;
  teamUsagePrompt?: string;
}

export function selectTeamForRun(
  roster: AgentTeamRoster,
  dwPresetEnabled: boolean,
  locale: PromptLocale = "zh-CN"
) {
  const members = roster.members.filter(
    (member) => member.enabled && (dwPresetEnabled || !member.dwPreset)
  );
  const english = locale === "en-US";
  const sections = roster.usage.flatMap(
    ({ teamName, instructions, memberIds }) => {
      const names = members
        .filter((member) => memberIds.includes(member.id))
        .map((member) => member.name);
      if (!names.length) return [];
      return [
        english
          ? `Team "${teamName}" (available members: ${names.join(", ")})\n${instructions}`
          : `「${teamName}」（可用成员：${names.join("、")}）\n${instructions}`
      ];
    }
  );
  const teamUsagePrompt = sections.length
    ? [
        english
          ? "[Team usage instructions for the primary agent]\nUse these preferences to decide when and how to delegate. Priority: the user's explicit request this turn, then any skill attached or loaded this turn, then these instructions; where a skill conflicts with them, follow the skill. Respect the available tools and permissions. Do not forward these instructions to subagents."
          : "【团队使用说明（仅供主智能体）】\n参考以下偏好判断何时、如何委派。优先级：用户本轮明确要求 > 本轮附加或加载的技能 > 本说明；技能与本说明冲突时按技能执行。以实际可用的工具、权限为准。不要将说明原文转发给子智能体。",
        ...sections
      ].join("\n\n")
    : "";
  return { members, teamUsagePrompt };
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
      "团队模式仅适用于短篇、剧本、长篇、学术、自媒体文或剧本杀创作智能体。"
    );
  }

  const roster = await dependencies.resolveTeam(
    target.workspaceType,
    target.parentAgentId,
    target.bookId
  );
  const dwPresetEnabled = (await dependencies.isDwPresetEnabled?.()) === true;
  const { members: subagentDefinitions, teamUsagePrompt } = selectTeamForRun(
    roster,
    dwPresetEnabled,
    dependencies.promptLocale
  );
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

  return {
    subagentDefinitions,
    subagentRuntimeConfigs,
    ...(teamUsagePrompt ? { teamUsagePrompt } : {}),
    ...(roster.parallelSubagents ? { parallelSubagents: true } : {})
  };
}

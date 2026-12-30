import {
  acquireConversationOperation,
  mappedWorkBusy
} from "./conversation-operation-guard";
import { createId } from "@deepwrite/shared";
import {
  externalAgentHosts,
  type ExternalAgentHostContext
} from "./external-agent-hosts";
import { resolveWorkspaceManagementScope } from "../management-scope";
import { resolveAgentTeamRuntime } from "../agent-team-run-mode";
import { prepareLibraryManagementRunContext } from "../library-management-run-context";
import { prepareTeamManagementRunContext } from "../team-management-run-context";
import { preparePresetManagementRunContext } from "../preset-management-run-context";
import { prepareMaterialRunContext } from "../material-run-context";
import {
  CommandEnvelopeSchema,
  SessionPromptAcceptedPayloadSchema,
  createEnvelope,
  conversationPromptBudgetError,
  subagentsNeedWebSearch,
  type AgentTeamCatalogSnapshot,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import {
  resolveContextCompactionRun,
  withCompactionUsageConfig
} from "../context-compaction-run";
import { resolveModelRunSettings } from "../model-run-settings";
import { createUsageRunContext } from "../usage-observation";
import { usageModuleForPrompt } from "../usage-module";
import { nativeLocale } from "../native-i18n";
import { siteAgentMessages } from "../../localization/site-agent";
import { safeErrorDetails } from "./errors";
import type { IpcCommandContext } from "./command-types";
import { handleSessionRunControlCommands } from "./session-run-control-commands";
import { rejectedResult } from "./errors";

export async function handleSessionCommands(
  ctx: Pick<
    IpcCommandContext,
    | "activeRuns"
    | "supervisor"
    | "pendingUsageContexts"
    | "terminalRuns"
    | "requireModelConfigStore"
    | "requireWorkspaceAgentConfigStore"
    | "requireLongAgentConfigStore"
    | "requireWeMediaAgentConfigStore"
    | "requireAcademicAgentConfigStore"
    | "requireAgentTeamConfigStore"
    | "requireLibraryAgentConfigStore"
    | "requireGeneralSettingsStore"
    | "resolveWebSearch"
    | "resolveRankRadarRoot"
  > &
    Partial<Pick<IpcCommandContext, "requireMysteryAgentConfigStore">> &
    ExternalAgentHostContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  const runControl = await handleSessionRunControlCommands(ctx, command);
  if (runControl) return runControl;

  if (command.type === "session.prompt") {
    const {
      externalAgent: requestedAgent,
      virtualDirectoryBookId,
      workspaceContext: workspace
    } = command.payload;
    if (
      virtualDirectoryBookId &&
      (requestedAgent ||
        resolveWorkspaceManagementScope(workspace)?.bookId !==
          virtualDirectoryBookId)
    )
      return rejectedResult(
        command.id,
        "agent.invalid_workspace",
        "Gemini APP 书籍同步只能启动映射书籍的内置写作智能体。"
      );
    let host =
      requestedAgent &&
      externalAgentHosts[requestedAgent.provider](ctx, requestedAgent);
    if (host) {
      try {
        host.requireEnabled();
      } catch (error) {
        return host.rejected(command.id, error);
      }
    }
    const mappedWorkId =
      requestedAgent && requestedAgent.provider !== "official-agent"
        ? (workspace?.shortWorkspace?.id ??
          workspace?.scriptWorkspace?.id ??
          workspace?.wemediaWorkspace?.id ??
          workspace?.academicWorkspace?.id ??
          workspace?.mysteryWorkspace?.bookId ??
          workspace?.longWorkspace?.bookId)
        : undefined;
    if (mappedWorkId && mappedWorkBusy(ctx.activeRuns, mappedWorkId))
      return rejectedResult(
        command.id,
        "agent.work_busy",
        nativeLocale() === "en-US"
          ? "Another local agent is using this work."
          : "本作品正在使用本机智能体，请等待本轮结束。"
      );
    const ownerId = createId("prompt");
    const release = acquireConversationOperation(
      ctx.activeRuns,
      command.payload.sessionId,
      "prompt",
      ownerId,
      mappedWorkId
    );
    if (!release)
      return rejectedResult(
        command.id,
        "agent.session_busy",
        "此对话仍在运行或管理历史，请稍后重试。"
      );
    let keepOwnership = false;
    let endExternalAgentStart: (() => void) | undefined;
    try {
      const configured = requestedAgent
        ? undefined
        : await ctx
            .requireModelConfigStore()
            .resolve(command.payload.modelId, "session");
      const siteAgent = configured?.executionMode === "official_agent";
      const runtimeConfig = siteAgent ? undefined : configured;
      const { thinkingLevel, temperature } = resolveModelRunSettings(
        configured,
        command.payload
      );
      let externalAgent = requestedAgent;
      if (siteAgent) {
        if (
          virtualDirectoryBookId ||
          !(
            workspace?.longWorkspace ||
            workspace?.shortWorkspace ||
            workspace?.scriptWorkspace ||
            workspace?.wemediaWorkspace ||
            workspace?.academicWorkspace ||
            workspace?.mysteryWorkspace
          )
        ) {
          return rejectedResult(
            command.id,
            "official_agent.work_required",
            siteAgentMessages[nativeLocale()].work_required
          );
        }
        externalAgent = {
          provider: "official-agent",
          model: configured.modelId,
          ...(thinkingLevel && thinkingLevel !== "off"
            ? { thoughtLevel: thinkingLevel }
            : {})
        };
        host = externalAgentHosts["official-agent"](ctx, externalAgent, true);
      }
      const starting = await host?.beginRun();
      endExternalAgentStart = starting?.release;
      const promptLocale = nativeLocale();
      const shortWorkspace = command.payload.workspaceContext?.shortWorkspace;
      const scriptWorkspace = command.payload.workspaceContext?.scriptWorkspace;
      const longWorkspace = command.payload.workspaceContext?.longWorkspace;
      const wemediaWorkspace =
        command.payload.workspaceContext?.wemediaWorkspace;
      const academicWorkspace =
        command.payload.workspaceContext?.academicWorkspace;
      const mysteryWorkspace =
        command.payload.workspaceContext?.mysteryWorkspace;
      const libraryWorkspace =
        command.payload.workspaceContext?.libraryWorkspace;
      const creativeWorkspace = shortWorkspace ?? scriptWorkspace;
      const creativeWorkspaceType = scriptWorkspace ? "script" : "short";
      const agentProfile = creativeWorkspace
        ? await ctx
            .requireWorkspaceAgentConfigStore()
            .resolveForWorkspace(creativeWorkspace, creativeWorkspaceType)
        : undefined;
      const longAgentProfile = longWorkspace
        ? await ctx
            .requireLongAgentConfigStore()
            .resolve(longWorkspace.activeAgentId)
        : undefined;
      const wemediaAgentProfile = wemediaWorkspace
        ? await ctx.requireWeMediaAgentConfigStore().resolve("wemedia")
        : undefined;
      const academicAgentProfile = academicWorkspace
        ? await ctx.requireAcademicAgentConfigStore().resolve("academic")
        : undefined;
      const requireMysteryStore = ctx.requireMysteryAgentConfigStore;
      if (mysteryWorkspace && typeof requireMysteryStore !== "function") {
        throw new Error("剧本杀智能体设置存储尚未初始化。");
      }
      const mysteryAgentProfile =
        mysteryWorkspace && requireMysteryStore
          ? await requireMysteryStore().resolve(mysteryWorkspace.activeAgentId)
          : undefined;
      const {
        subagentDefinitions,
        subagentRuntimeConfigs,
        parallelSubagents,
        teamUsagePrompt
      } = externalAgent
        ? {
            subagentDefinitions: undefined,
            subagentRuntimeConfigs: {},
            parallelSubagents: undefined,
            teamUsagePrompt: undefined
          }
        : await resolveAgentTeamRuntime(
            command.payload.agentTeamMode,
            agentProfile
              ? {
                  workspaceType: creativeWorkspaceType,
                  parentAgentId: agentProfile.id,
                  ...(creativeWorkspace ? { bookId: creativeWorkspace.id } : {})
                }
              : longAgentProfile
                ? {
                    workspaceType: "long",
                    parentAgentId: longAgentProfile.id,
                    ...(longWorkspace ? { bookId: longWorkspace.bookId } : {})
                  }
                : wemediaAgentProfile
                  ? {
                      workspaceType: "wemedia",
                      parentAgentId: wemediaAgentProfile.id,
                      ...(wemediaWorkspace
                        ? { bookId: wemediaWorkspace.id }
                        : {})
                    }
                  : academicAgentProfile
                    ? {
                        workspaceType: "academic",
                        parentAgentId: academicAgentProfile.id,
                        ...(academicWorkspace
                          ? { bookId: academicWorkspace.id }
                          : {})
                      }
                    : mysteryAgentProfile
                      ? {
                          workspaceType: "mystery",
                          parentAgentId: mysteryAgentProfile.id,
                          ...(mysteryWorkspace
                            ? { bookId: mysteryWorkspace.bookId }
                            : {})
                        }
                      : undefined,
            {
              promptLocale,
              resolveTeam: (workspaceType, parentAgentId, bookId) =>
                ctx
                  .requireAgentTeamConfigStore()
                  .resolve(workspaceType, parentAgentId, bookId),
              resolveModel: (modelId) =>
                ctx.requireModelConfigStore().resolve(modelId),
              isDwPresetEnabled: async () =>
                (await ctx.requireGeneralSettingsStore().list()).settings
                  .experimentalDwPreset
            }
          );
      // Search exists for the run when the user switched it on or a member asks
      // for it; the search settings still decide whether it can be given.
      const webSearch =
        !externalAgent &&
        (command.payload.webSearchEnabled === true ||
          subagentsNeedWebSearch(subagentDefinitions))
          ? await ctx.resolveWebSearch?.()
          : undefined;
      const rankRadarRoot = await ctx.resolveRankRadarRoot?.();
      const libraryAgentProfile = libraryWorkspace
        ? await ctx
            .requireLibraryAgentConfigStore()
            .resolve(libraryWorkspace.domain)
        : undefined;
      const {
        agentTeamMode: _requestedAgentTeamMode,
        thinkingLevel: _requestedThinkingLevel,
        temperature: _requestedTemperature,
        ...promptPayload
      } = command.payload;
      const compaction = externalAgent
        ? undefined
        : await resolveContextCompactionRun(
            async () =>
              (await ctx.requireGeneralSettingsStore().list()).settings,
            (modelId) => ctx.requireModelConfigStore().resolve(modelId),
            runtimeConfig?.id
          );
      const promptError = conversationPromptBudgetError(
        command.payload,
        compaction?.contextCompactionSettings.budgetTokens
      );
      if (promptError)
        return {
          status: "rejected",
          requestId: command.id,
          error: promptError
        };
      const usageContext = createUsageRunContext(
        usageModuleForPrompt(command.payload),
        runtimeConfig,
        compaction
          ? withCompactionUsageConfig(subagentRuntimeConfigs, compaction)
          : {}
      );
      ctx.pendingUsageContexts.set(command.context.correlationId, usageContext);
      // Separate reads could mix permissions across a concurrent edit.
      let teamSnapshot: Promise<AgentTeamCatalogSnapshot> | undefined;
      // Keep bound writing teams and material reads, but never grant their
      // management tools or write scopes to a virtual-directory turn.
      const managementTeams =
        !externalAgent && !virtualDirectoryBookId
          ? {
              list: () =>
                (teamSnapshot ??= ctx.requireAgentTeamConfigStore().list())
            }
          : undefined;
      const [
        libraryManagement,
        teamManagement,
        presetManagement,
        materialWorkspaceContext
      ] = await Promise.all([
        !managementTeams
          ? Promise.resolve(undefined)
          : prepareLibraryManagementRunContext(
              workspace,
              managementTeams,
              (query) => ctx.supervisor.requestCommand("core", query, 60_000)
            ),
        !managementTeams
          ? Promise.resolve(undefined)
          : prepareTeamManagementRunContext(workspace, managementTeams),
        virtualDirectoryBookId
          ? Promise.resolve(undefined)
          : preparePresetManagementRunContext(
              workspace,
              managementTeams ??
                (typeof ctx.requireAgentTeamConfigStore === "function"
                  ? ctx.requireAgentTeamConfigStore()
                  : undefined),
              typeof ctx.requireGeneralSettingsStore === "function"
                ? ctx.requireGeneralSettingsStore()
                : undefined
            ),
        externalAgent && !longWorkspace
          ? Promise.resolve(undefined)
          : prepareMaterialRunContext(
              {
                workspaceContext: command.payload.workspaceContext,
                ...(agentProfile ? { agentProfile } : {}),
                ...(longAgentProfile ? { longAgentProfile } : {}),
                ...(wemediaAgentProfile ? { wemediaAgentProfile } : {}),
                ...(academicAgentProfile ? { academicAgentProfile } : {}),
                ...(mysteryAgentProfile ? { mysteryAgentProfile } : {}),
                snapshotMode:
                  process.env.DEEPWRITE_MATERIAL_SNAPSHOT_MODE === "1"
              },
              (query) => ctx.supervisor.requestCommand("core", query, 60_000)
            )
      ]);
      const externalAgentRuntime = await starting?.prepareRuntime(
        command.payload,
        promptLocale,
        agentProfile,
        longAgentProfile,
        wemediaAgentProfile,
        presetManagement,
        academicAgentProfile,
        mysteryAgentProfile
      );
      const internalCommand = CommandEnvelopeSchema.parse(
        createEnvelope(
          "agent.prompt",
          {
            ...promptPayload,
            ...(siteAgent ? { modelId: configured.id } : {}),
            promptLocale,
            ...(externalAgentRuntime
              ? { externalAgent, externalAgentRuntime }
              : {}),
            ...(libraryManagement ? { libraryManagement } : {}),
            ...(teamManagement ? { teamManagement } : {}),
            ...(presetManagement ? { presetManagement } : {}),
            ...(materialWorkspaceContext
              ? { workspaceContext: materialWorkspaceContext }
              : {}),
            ...(thinkingLevel ? { thinkingLevel } : {}),
            ...(temperature !== undefined ? { temperature } : {}),
            ...(runtimeConfig ? { runtimeConfig } : {}),
            ...(webSearch ? { webSearch } : {}),
            ...(rankRadarRoot ? { rankRadarRoot } : {}),
            ...compaction,
            ...(agentProfile
              ? scriptWorkspace
                ? { scriptAgentProfile: agentProfile }
                : { agentProfile }
              : {}),
            ...(longAgentProfile ? { longAgentProfile } : {}),
            ...(wemediaAgentProfile ? { wemediaAgentProfile } : {}),
            ...(academicAgentProfile ? { academicAgentProfile } : {}),
            ...(mysteryAgentProfile ? { mysteryAgentProfile } : {}),
            ...(subagentDefinitions ? { subagentDefinitions } : {}),
            ...(parallelSubagents ? { parallelSubagents } : {}),
            ...(teamUsagePrompt ? { teamUsagePrompt } : {}),
            ...(Object.keys(subagentRuntimeConfigs).length > 0
              ? { subagentRuntimeConfigs }
              : {}),
            ...(libraryAgentProfile ? { libraryAgentProfile } : {})
          },
          { id: ownerId, context: command.context }
        )
      );
      host?.requireEnabled();
      // Once sent, a transport failure cannot prove that Agent did not start.
      keepOwnership = true;
      const result = await ctx.supervisor.requestCommand(
        "agent",
        internalCommand,
        10_000
      );
      if (result.status === "accepted") {
        const accepted = SessionPromptAcceptedPayloadSchema.parse(
          result.payload
        );
        if (accepted.sessionId !== command.payload.sessionId) {
          return rejectedResult(
            command.id,
            "ipc.invalid_agent_acceptance",
            "Agent acceptance sessionId does not match the prompt command."
          );
        }
        const provisional = [...ctx.activeRuns.entries()].find(
          ([, run]) => run.correlationId === command.context.correlationId
        );
        if (provisional && provisional[0] !== accepted.runId) {
          return rejectedResult(
            command.id,
            "ipc.invalid_agent_acceptance",
            "Agent acceptance runId does not match the provisional event stream."
          );
        }
        if (!ctx.terminalRuns.has(accepted.runId)) {
          ctx.activeRuns.set(accepted.runId, {
            sessionId: accepted.sessionId,
            externalResourceIds: [
              ...(creativeWorkspace ? [creativeWorkspace.id] : []),
              ...(longWorkspace ? [longWorkspace.bookId] : []),
              ...(wemediaWorkspace ? [wemediaWorkspace.id] : []),
              ...(academicWorkspace ? [academicWorkspace.id] : []),
              ...(mysteryWorkspace ? [mysteryWorkspace.bookId] : []),
              ...(libraryWorkspace
                ? [
                    `library-domain:${libraryWorkspace.domain}`,
                    ...(
                      libraryWorkspace.readableLibraries ?? [libraryWorkspace]
                    )
                      .filter((library) => !library.readOnly)
                      .map((library) => library.libraryId)
                  ]
                : []),
              ...(libraryManagement?.libraries
                .filter((library) => !library.readOnly)
                .map((library) => library.libraryId) ?? [])
            ],
            correlationId: command.context.correlationId,
            runtime: accepted.runtime,
            accepted: true,
            graphAutoApprove:
              command.payload.writeApprovalMode === "auto-approve",
            ...(libraryWorkspace
              ? { libraryAgentScope: { domain: libraryWorkspace.domain } }
              : {}),
            ...(creativeWorkspace
              ? {
                  writingScope: {
                    bookId: creativeWorkspace.id,
                    bookType: creativeWorkspaceType
                  }
                }
              : wemediaWorkspace
                ? {
                    writingScope: {
                      bookId: wemediaWorkspace.id,
                      bookType: "wemedia" as const
                    }
                  }
                : academicWorkspace
                  ? {
                      writingScope: {
                        bookId: academicWorkspace.id,
                        bookType: "academic" as const
                      }
                    }
                  : {}),
            promptRequestId: internalCommand.id,
            ...(externalAgentRuntime?.provider === "official-agent" &&
            externalAgentRuntime.siteModel
              ? {
                  siteAgent: {
                    workId: externalAgentRuntime.workId,
                    publicModelId: externalAgentRuntime.siteModel.publicModelId,
                    scope: externalAgentRuntime.scope
                  }
                }
              : {}),
            ...(externalAgentRuntime?.provider === "codex" ||
            externalAgentRuntime?.provider === "claude-code" ||
            externalAgentRuntime?.provider === "pi"
              ? {
                  localCopies: {
                    workId: externalAgentRuntime.workId,
                    paths: externalAgentRuntime.activePaths
                  }
                }
              : {}),
            ...(teamManagement
              ? { teamManagementScope: teamManagement.scope }
              : {}),
            ...(presetManagement
              ? { presetManagementScope: presetManagement.scope }
              : {}),
            ...(libraryManagement
              ? {
                  libraryManagementScope: {
                    ...libraryManagement.scope,
                    domains: libraryManagement.managers.map(
                      ({ domain }) => domain
                    )
                  }
                }
              : {}),
            ...(materialWorkspaceContext?.materialCatalog
              ? {
                  materialScope: materialWorkspaceContext.materialCatalog.scope
                }
              : {}),
            usageContext,
            ...(longWorkspace ? { resourceId: longWorkspace.bookId } : {}),
            ...(mysteryWorkspace
              ? { mysteryResourceId: mysteryWorkspace.bookId }
              : {})
          });
        }
        ctx.pendingUsageContexts.delete(command.context.correlationId);
        return { status: "accepted", requestId: command.id, payload: accepted };
      }
      ctx.pendingUsageContexts.delete(command.context.correlationId);
      keepOwnership = false;
      return { ...result, requestId: command.id };
    } catch (error: unknown) {
      ctx.pendingUsageContexts.delete(command.context.correlationId);
      if (host) return host.rejected(command.id, error);
      return rejectedResult(
        command.id,
        "ipc.agent_command_failed",
        error instanceof Error ? error.message : "Agent command failed.",
        safeErrorDetails(error)
      );
    } finally {
      endExternalAgentStart?.();
      if (!keepOwnership) release();
    }
  }
  return undefined;
}

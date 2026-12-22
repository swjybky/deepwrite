import { workGraphBook } from "@deepwrite/contracts";
import { createGraphBridge } from "./work-graphs/agent-bridge";
import type {
  WorkGraphCommandEnvelope,
  AgentPromptCommandPayload,
  CommandResult,
  CommandEnvelope
} from "@deepwrite/contracts";
import type {
  AgentRunInput,
  LongCommandExecutor,
  MysteryCommandExecutor,
  LibraryManagementCommandExecutor,
  MaterialCommandExecutor,
  TeamManagementCommandExecutor,
  PresetManagementCommandExecutor
} from "@deepwrite/pi-runtime-adapter";
import { RankRadarStore } from "../extras/rank-radar/store";
import type { UtilityCommandHandlerContext } from "./runtime";

function abortedError(): Error {
  const error = new Error("Workspace Core request was aborted.");
  error.name = "AbortError";
  return error;
}

/** Agent -> Core query bridge; Main authorizes each command per run. */
export function createCoreCommandExecutor(
  context: UtilityCommandHandlerContext
): (
  command:
    | WorkGraphCommandEnvelope
    | Extract<
        CommandEnvelope,
        {
          type:
            | "manualRevisions.list"
            | "manualRevisions.read"
            | "manualRevisions.readExperience"
            | "catalog.readWritingWorkspace"
            | "catalog.readLibraryAgentLibrary"
            | "catalog.previewLibraryStructure";
        }
      >
    | Parameters<LongCommandExecutor>[0]
    | Parameters<MysteryCommandExecutor>[0]
    | Parameters<MaterialCommandExecutor>[0]
    | Parameters<LibraryManagementCommandExecutor>[0]
    | Parameters<TeamManagementCommandExecutor>[0]
    | Parameters<PresetManagementCommandExecutor>[0],
  signal?: AbortSignal
) => Promise<CommandResult> {
  return (command, signal) => {
    if (signal?.aborted) return Promise.reject(abortedError());
    const request = context.requestInternalCommand("core", command, {
      timeoutMs: 60_000
    });
    if (!signal) return request;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        signal.removeEventListener("abort", onAbort);
        reject(abortedError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void request.then(
        (result) => {
          signal.removeEventListener("abort", onAbort);
          if (signal.aborted) reject(abortedError());
          else resolve(result);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        }
      );
    });
  };
}

export function createAgentRunInput(
  payload: AgentPromptCommandPayload,
  runId: string,
  signal: AbortSignal,
  context?: UtilityCommandHandlerContext
): AgentRunInput {
  const writingWorkspace =
    payload.workspaceContext?.shortWorkspace ||
    payload.workspaceContext?.scriptWorkspace ||
    payload.workspaceContext?.wemediaWorkspace ||
    payload.workspaceContext?.academicWorkspace;
  const executor = context && createCoreCommandExecutor(context);
  const book = workGraphBook(payload.workspaceContext);
  return {
    ...(book && context
      ? {
          workGraphBridge: createGraphBridge(
            book,
            payload.sessionId,
            runId,
            payload.promptLocale ?? "zh-CN",
            createCoreCommandExecutor(context)
          )
        }
      : {}),
    runId,
    sessionId: payload.sessionId,
    prompt: payload.message,
    ...(payload.virtualDirectoryBookId
      ? { allowSharedPlotChanges: false }
      : {}),
    ...(payload.conversationHistory?.length
      ? { conversationHistory: payload.conversationHistory }
      : {}),
    ...(payload.conversationHistoryMode
      ? { conversationHistoryMode: payload.conversationHistoryMode }
      : {}),
    ...(payload.conversationCheckpoint
      ? { conversationCheckpoint: payload.conversationCheckpoint }
      : {}),
    ...(payload.contextCompaction
      ? { contextCompaction: payload.contextCompaction }
      : {}),
    ...(payload.contextCompactionSettings
      ? { contextCompactionSettings: payload.contextCompactionSettings }
      : {}),
    ...(payload.compactionRuntimeConfig
      ? { compactionRuntimeConfig: payload.compactionRuntimeConfig }
      : {}),
    ...(payload.attachments?.length
      ? { attachments: payload.attachments }
      : {}),
    ...(payload.promptLocale ? { promptLocale: payload.promptLocale } : {}),
    ...(payload.writeApprovalMode
      ? { writeApprovalMode: payload.writeApprovalMode }
      : {}),
    ...(payload.proposalSettlements
      ? { proposalSettlements: payload.proposalSettlements }
      : {}),
    ...(payload.thinkingLevel ? { thinkingLevel: payload.thinkingLevel } : {}),
    ...(payload.temperature !== undefined
      ? { temperature: payload.temperature }
      : {}),
    ...(payload.runtimeConfig ? { runtimeConfig: payload.runtimeConfig } : {}),
    ...(payload.webSearch ? { webSearch: payload.webSearch } : {}),
    ...(payload.webSearchEnabled === true ? { webSearchEnabled: true } : {}),
    ...(payload.rankRadarRoot
      ? { rankRadar: new RankRadarStore(payload.rankRadarRoot) }
      : {}),
    ...(payload.agentProfile ? { agentProfile: payload.agentProfile } : {}),
    ...(payload.scriptAgentProfile
      ? { scriptAgentProfile: payload.scriptAgentProfile }
      : {}),
    ...(payload.longAgentProfile
      ? { longAgentProfile: payload.longAgentProfile }
      : {}),
    ...(payload.wemediaAgentProfile
      ? { wemediaAgentProfile: payload.wemediaAgentProfile }
      : {}),
    ...(payload.academicAgentProfile
      ? { academicAgentProfile: payload.academicAgentProfile }
      : {}),
    ...(payload.mysteryAgentProfile
      ? { mysteryAgentProfile: payload.mysteryAgentProfile }
      : {}),
    ...(executor &&
    (writingWorkspace ||
      payload.longAgentProfile ||
      payload.mysteryAgentProfile)
      ? { manualRevisionCommandExecutor: executor }
      : {}),
    ...(writingWorkspace && executor
      ? { writingCommandExecutor: executor }
      : {}),
    ...(payload.longAgentProfile && context
      ? { longCommandExecutor: createCoreCommandExecutor(context) }
      : {}),
    ...(payload.mysteryAgentProfile && context
      ? { mysteryCommandExecutor: createCoreCommandExecutor(context) }
      : {}),
    ...(payload.workspaceContext?.materialCatalog && context
      ? { materialCommandExecutor: createCoreCommandExecutor(context) }
      : {}),
    ...(payload.subagentDefinitions
      ? { subagentDefinitions: payload.subagentDefinitions }
      : {}),
    ...(payload.subagentRuntimeConfigs
      ? { subagentRuntimeConfigs: payload.subagentRuntimeConfigs }
      : {}),
    ...(payload.parallelSubagents ? { parallelSubagents: true } : {}),
    ...(payload.teamUsagePrompt
      ? { teamUsagePrompt: payload.teamUsagePrompt }
      : {}),
    ...(payload.libraryManagement && context
      ? {
          libraryManagement: payload.libraryManagement,
          libraryManagementCommandExecutor: createCoreCommandExecutor(context)
        }
      : {}),
    ...(payload.teamManagement && context
      ? {
          teamManagement: payload.teamManagement,
          teamManagementCommandExecutor: createCoreCommandExecutor(context)
        }
      : {}),
    ...(payload.presetManagement && context
      ? {
          presetManagement: payload.presetManagement,
          presetManagementCommandExecutor: createCoreCommandExecutor(context)
        }
      : {}),
    ...(payload.libraryAgentProfile
      ? {
          libraryAgentProfile: payload.libraryAgentProfile,
          ...(context
            ? {
                libraryAgentCommandExecutor: createCoreCommandExecutor(context)
              }
            : {})
        }
      : {}),
    ...(payload.workspaceContext
      ? { workspaceContext: payload.workspaceContext }
      : {}),
    signal
  };
}

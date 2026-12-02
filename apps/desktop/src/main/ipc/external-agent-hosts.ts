import type {
  ExternalAgentRuntime,
  ExternalAgentSelection,
  LongAgentId,
  LongAgentProfile,
  PromptLocale,
  SessionPromptCommandPayload,
  ScriptWorkspaceAgentProfile,
  ShortWorkspaceAgentProfile
} from "@deepwrite/contracts";
import {
  prepareAntigravityLongWork,
  prepareAntigravityWork,
  resolveAntigravityProxy
} from "../antigravity";
import {
  AntigravitySetupError,
  type AntigravitySetup
} from "../antigravity-setup";
import {
  OfficialAgentConfigError,
  officialAgentWsUrl,
  type OfficialAgentStore
} from "../official-agent-store";
import { rejectedAntigravityCommand } from "./antigravity-commands";
import type { IpcCommandContext } from "./command-types";
import {
  prepareOfficialAgentMappingBundle,
  rejectedOfficialAgentCommand,
  type OfficialAgentActiveWork
} from "./official-agent-commands";

export type ExternalAgentHostContext = Pick<
  IpcCommandContext,
  "supervisor" | "requireAgentTeamConfigStore"
> &
  Partial<Pick<IpcCommandContext, "requireGeneralSettingsStore">> & {
    antigravity?: AntigravitySetup;
    antigravityBridgeEntry?: string;
    officialAgent?: OfficialAgentStore;
    onOfficialAgentWorkPrepared?: (work: OfficialAgentActiveWork) => void;
  };

async function resolveAntigravityTeamMembers(
  ctx: ExternalAgentHostContext,
  workspaceType: "long" | "short" | "script",
  parentAgentId: LongAgentId | "short" | "script",
  bookId: string
) {
  const members = await ctx
    .requireAgentTeamConfigStore()
    .resolve(workspaceType, parentAgentId, bookId);
  const dwPresetEnabled =
    (await ctx.requireGeneralSettingsStore?.().list())?.settings
      .experimentalDwPreset === true;
  return dwPresetEnabled
    ? members
    : members.filter((member) => !member.dwPreset);
}

async function prepareAntigravityRuntime(
  ctx: ExternalAgentHostContext,
  executable: string,
  payload: SessionPromptCommandPayload,
  locale: PromptLocale,
  shortProfile:
    ShortWorkspaceAgentProfile | ScriptWorkspaceAgentProfile | undefined,
  longProfile: LongAgentProfile | undefined
): Promise<ExternalAgentRuntime> {
  if (!ctx.antigravityBridgeEntry)
    throw new Error("Antigravity bridge entry is unavailable.");
  const request = ctx.supervisor.requestCommand.bind(ctx.supervisor);
  const team = payload.agentTeamMode === "team";
  const { longWorkspace, shortWorkspace, scriptWorkspace } =
    payload.workspaceContext ?? {};
  let mapping;
  if (longWorkspace && longProfile) {
    const { bookId } = longWorkspace;
    const members = team
      ? await resolveAntigravityTeamMembers(ctx, "long", longProfile.id, bookId)
      : undefined;
    mapping = await prepareAntigravityLongWork(
      request,
      bookId,
      longProfile,
      locale,
      members
    );
  } else if (shortWorkspace && shortProfile?.id === "short") {
    const { id } = shortWorkspace;
    const members = team
      ? await resolveAntigravityTeamMembers(ctx, "short", shortProfile.id, id)
      : undefined;
    mapping = await prepareAntigravityWork(
      request,
      id,
      shortProfile,
      locale,
      members,
      "short"
    );
  } else if (scriptWorkspace && shortProfile?.id === "script") {
    const { id } = scriptWorkspace;
    const members = team
      ? await resolveAntigravityTeamMembers(ctx, "script", shortProfile.id, id)
      : undefined;
    mapping = await prepareAntigravityWork(
      request,
      id,
      shortProfile,
      locale,
      members,
      "script"
    );
  } else {
    throw new Error(
      "Antigravity requires an active short, script, or long work."
    );
  }
  const proxyUrl = await resolveAntigravityProxy();
  return {
    ...mapping,
    provider: "antigravity",
    ...(proxyUrl ? { proxyUrl } : {}),
    executable,
    bridgeCommand: process.execPath,
    bridgeEntry: ctx.antigravityBridgeEntry
  };
}

export const externalAgentHosts = {
  antigravity(
    ctx: ExternalAgentHostContext,
    selection: ExternalAgentSelection
  ) {
    function requireSetup() {
      if (!ctx.antigravity) throw new AntigravitySetupError("disabled");
      ctx.antigravity.requireEnabled();
      return ctx.antigravity;
    }
    return {
      requireEnabled: requireSetup,
      async beginRun() {
        const { executable, release } =
          await requireSetup().beginRun(selection);
        return {
          release,
          prepareRuntime: prepareAntigravityRuntime.bind(null, ctx, executable)
        };
      },
      rejected: rejectedAntigravityCommand
    };
  },
  "official-agent"(
    ctx: ExternalAgentHostContext,
    selection: ExternalAgentSelection
  ) {
    function requireStore(): OfficialAgentStore {
      if (!ctx.officialAgent) {
        throw new OfficialAgentConfigError(
          "missing_api_key",
          "官方智能体尚未初始化，请重启应用后重试。"
        );
      }
      const state = ctx.officialAgent.getStateSync();
      if (!state.hasApiKey) {
        throw new OfficialAgentConfigError(
          "missing_api_key",
          state.lastError || "请先在设置中配置官方智能体 API Key。"
        );
      }
      if (state.disabledModelIds.includes(selection.model)) {
        throw new OfficialAgentConfigError(
          "model_disabled",
          "所选官方智能体模型已被禁用，请在设置中启用或改选其他模型。"
        );
      }
      return ctx.officialAgent;
    }
    return {
      requireEnabled: requireStore,
      async beginRun() {
        const store = requireStore();
        const apiKey = await store.resolveApiKey();
        if (!apiKey) {
          const state = await store.getState();
          throw new OfficialAgentConfigError(
            "missing_api_key",
            state.lastError || "请先在设置中配置官方智能体 API Key。"
          );
        }
        const state = await store.getState();
        const gatewayUrl = state.gatewayUrl;
        const wsUrl = officialAgentWsUrl(gatewayUrl);
        return {
          release: () => undefined,
          async prepareRuntime(
            payload: SessionPromptCommandPayload,
            locale: PromptLocale,
            shortProfile:
              | ShortWorkspaceAgentProfile
              | ScriptWorkspaceAgentProfile
              | undefined,
            longProfile: LongAgentProfile | undefined
          ): Promise<ExternalAgentRuntime> {
            const bundle = await prepareOfficialAgentMappingBundle(
              ctx,
              payload,
              locale,
              shortProfile,
              longProfile
            );
            return {
              provider: "official-agent",
              workId: bundle.workId,
              gatewayUrl,
              wsUrl,
              apiKey,
              treeHash: bundle.treeHash,
              sources: bundle.sources
            };
          }
        };
      },
      rejected: rejectedOfficialAgentCommand
    };
  }
};

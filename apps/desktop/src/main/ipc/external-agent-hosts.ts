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
  prepareAntigravityWork
} from "../antigravity";
import {
  AntigravitySetupError,
  type AntigravitySetup
} from "../antigravity-setup";
import type {
  OfficialAgentSessionTokenCache,
  SiteAgentFetcher
} from "../deepwrite-site-agent-api";
import {
  OfficialAgentConfigError,
  type OfficialAgentStore
} from "../official-agent-store";
import { rejectedAntigravityCommand } from "./antigravity-commands";
import type { IpcCommandContext } from "./command-types";
import {
  assertOfficialAgentScope,
  prepareOfficialAgentMappingBundle,
  rejectedOfficialAgentCommand,
  resolveOfficialAgentSessionTicket,
  type OfficialAgentActiveWork
} from "./official-agent-commands";

export type ExternalAgentHostContext = Pick<
  IpcCommandContext,
  "supervisor" | "requireAgentTeamConfigStore"
> &
  Partial<Pick<IpcCommandContext, "requireGeneralSettingsStore">> & {
    antigravity?: AntigravitySetup;
    antigravityBridgeEntry?: string;
    officialAgent?: OfficialAgentStore | undefined;
    officialAgentTokenCache?: OfficialAgentSessionTokenCache | undefined;
    resolveSiteOfficialApiKey?: (() => Promise<string | undefined>) | undefined;
    officialAgentFetch?: SiteAgentFetcher | undefined;
    officialAgentSiteApiBaseUrl?: string | undefined;
    onOfficialAgentWorkPrepared?:
      ((work: OfficialAgentActiveWork) => void) | undefined;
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
  setup: AntigravitySetup,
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
  const useSystemProxy = setup.useSystemProxy;
  const proxyUrl = await setup.resolveProxy();
  return {
    ...mapping,
    provider: "antigravity",
    useSystemProxy,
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
        const setup = requireSetup();
        const { executable, release } = await setup.beginRun(selection);
        return {
          release,
          prepareRuntime: prepareAntigravityRuntime.bind(
            null,
            ctx,
            setup,
            executable
          )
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
      if (
        !ctx.officialAgent ||
        !ctx.officialAgentTokenCache ||
        !ctx.resolveSiteOfficialApiKey
      ) {
        throw new OfficialAgentConfigError(
          "missing_site_api_key",
          "官方智能体尚未初始化，请重启应用后重试。"
        );
      }
      const state = ctx.officialAgent.getStateSync();
      if (!state.hasSiteApiKey) {
        throw new OfficialAgentConfigError(
          "missing_site_api_key",
          state.lastError || "请先在「官方小站」配置官方小站 API Key。"
        );
      }
      if (!state.selectedHostId) {
        throw new OfficialAgentConfigError(
          "no_host_selected",
          "请先在「官方小站 → 智能体」选择一个可用服务节点。"
        );
      }
      if (state.selectedHostUnavailableReason === "maintenance") {
        throw new OfficialAgentConfigError(
          "host_maintenance",
          "当前所选云端节点正在维护中，请在「官方小站 → 智能体」切换其他节点。"
        );
      }
      if (state.selectedHostUnavailableReason === "offline") {
        throw new OfficialAgentConfigError(
          "host_offline",
          "当前所选云端节点暂时离线，请在「官方小站 → 智能体」切换其他节点。"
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
        const ticketContext = {
          store,
          tokenCache: ctx.officialAgentTokenCache!,
          resolveSiteApiKey: ctx.resolveSiteOfficialApiKey!,
          fetch: ctx.officialAgentFetch,
          siteApiBaseUrl: ctx.officialAgentSiteApiBaseUrl
        };
        const ticket = await resolveOfficialAgentSessionTicket(ticketContext);
        const assertCurrent = () =>
          assertOfficialAgentScope(ticketContext, ticket.scope, ticket.hostId);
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
            const { bundle, target } = await prepareOfficialAgentMappingBundle(
              ctx,
              payload,
              locale,
              shortProfile,
              longProfile
            );
            await store.recordWorkHostBinding(
              bundle.workId,
              ticket.hostId,
              assertCurrent
            );
            assertCurrent();
            ctx.onOfficialAgentWorkPrepared?.({
              workId: bundle.workId,
              target,
              scope: ticket.scope,
              hostId: ticket.hostId
            });
            return {
              provider: "official-agent",
              workId: bundle.workId,
              hostId: ticket.hostId,
              scope: ticket.scope,
              hostName: ticket.hostName,
              wsUrl: ticket.wsUrl,
              token: ticket.token,
              tokenExpiresAt: ticket.expiresAt,
              queueTimeoutSeconds: ticket.queueTimeoutSeconds,
              treeHash: bundle.treeHash,
              sources: bundle.sources,
              ...(bundle.subagents?.length
                ? { subagents: bundle.subagents }
                : {})
            };
          }
        };
      },
      rejected: rejectedOfficialAgentCommand
    };
  }
};

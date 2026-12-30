import {
  resolveExternalAgentTeam,
  type ExternalAgentTeamContext
} from "./external-agent-team";
import {
  SiteModelRouteSchema,
  type AcademicAgentProfile,
  type LocalAgentProvider,
  type MysteryAgentProfile
} from "@deepwrite/contracts";
import type { LocalAgentSetup } from "../local-agent-setup";
import { nativeLocale } from "../native-i18n";
import { rejectedResult } from "./errors";
import type {
  ExternalAgentRuntime,
  ExternalAgentSelection,
  LongAgentProfile,
  PresetManagementRuntimeContext,
  PromptLocale,
  SessionPromptCommandPayload,
  ScriptWorkspaceAgentProfile,
  ShortWorkspaceAgentProfile,
  WeMediaAgentProfile
} from "@deepwrite/contracts";
import {
  appendExternalWorkHardConstraints,
  buildExternalAgentMappingPayload,
  requestAntigravityWork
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
import { mappedRole } from "../../utilities/work-mapping-layout";
import { rejectedAntigravityCommand } from "./antigravity-commands";
import type { IpcCommandContext } from "./command-types";
import {
  assertOfficialAgentScope,
  prepareOfficialAgentMappingBundle,
  rejectedOfficialAgentCommand,
  resolveOfficialAgentSessionTicket,
  resolveSiteModelSession,
  type OfficialAgentActiveWork
} from "./official-agent-commands";

export type ExternalAgentHostContext = Pick<IpcCommandContext, "supervisor"> &
  ExternalAgentTeamContext & {
    localAgent?: Record<LocalAgentProvider, LocalAgentSetup>;
    antigravity?: AntigravitySetup;
    antigravityBridgeEntry?: string;
    officialAgent?: OfficialAgentStore | undefined;
    officialAgentTokenCache?: OfficialAgentSessionTokenCache | undefined;
    resolveSiteOfficialApiKey?: (() => Promise<string | undefined>) | undefined;
    officialAgentFetch?: SiteAgentFetcher | undefined;
    officialAgentSiteApiBaseUrl?: string | undefined;
    onOfficialAgentWorkPrepared?:
      ((work: OfficialAgentActiveWork | undefined) => void) | undefined;
  };

type WorkArgs = [
  payload: SessionPromptCommandPayload,
  locale: PromptLocale,
  shortProfile:
    ShortWorkspaceAgentProfile | ScriptWorkspaceAgentProfile | undefined,
  longProfile: LongAgentProfile | undefined,
  wemediaProfile?: WeMediaAgentProfile | undefined,
  presetManagement?: PresetManagementRuntimeContext | undefined,
  academicProfile?: AcademicAgentProfile | undefined,
  mysteryProfile?: MysteryAgentProfile | undefined
];

async function prepareMappedWork(
  ctx: ExternalAgentHostContext,
  channel: "antigravity" | LocalAgentProvider,
  ...[
    payload,
    locale,
    shortProfile,
    longProfile,
    wemediaProfile,
    presetManagement,
    academicProfile,
    mysteryProfile
  ]: WorkArgs
) {
  const {
    longWorkspace,
    shortWorkspace,
    scriptWorkspace,
    wemediaWorkspace,
    academicWorkspace,
    mysteryWorkspace
  } = payload.workspaceContext ?? {};
  const work =
    longWorkspace && longProfile
      ? {
          workId: longWorkspace.bookId,
          workType: "long" as const,
          agent: longProfile
        }
      : shortWorkspace && shortProfile?.id === "short"
        ? {
            workId: shortWorkspace.id,
            workType: "short" as const,
            agent: shortProfile
          }
        : scriptWorkspace && shortProfile?.id === "script"
          ? {
              workId: scriptWorkspace.id,
              workType: "script" as const,
              agent: shortProfile
            }
          : wemediaWorkspace && wemediaProfile
            ? {
                workId: wemediaWorkspace.id,
                workType: "wemedia" as const,
                agent: wemediaProfile
              }
            : academicWorkspace && academicProfile
              ? {
                  workId: academicWorkspace.id,
                  workType: "academic" as const,
                  agent: academicProfile,
                  hardConstraints: {
                    citationStyle: academicWorkspace.citationStyle
                  }
                }
              : mysteryWorkspace && mysteryProfile
                ? {
                    workId: mysteryWorkspace.bookId,
                    workType: "mystery" as const,
                    agent: mysteryProfile,
                    hardConstraints: {
                      narrativePerson:
                        mysteryWorkspace.workspaceIndex.boardSpec
                          .narrativePerson
                    }
                  }
                : undefined;
  if (!work || !ctx.antigravityBridgeEntry)
    throw new Error("Missing local workspace or bridge.");
  const { workId, workType, agent } = work;
  const { profile, members } = await resolveExternalAgentTeam(
    ctx,
    payload.agentTeamMode,
    agent,
    workId,
    locale
  );
  const mainPrompt = appendExternalWorkHardConstraints(
    workType,
    profile.systemPrompt,
    locale,
    "hardConstraints" in work ? work.hardConstraints : undefined
  );
  const instructions = buildExternalAgentMappingPayload(
    { workId, workType },
    mainPrompt,
    locale,
    members,
    channel,
    workType === "academic" ? undefined : presetManagement
  );
  const mapping = await requestAntigravityWork(
    ctx.supervisor.requestCommand.bind(ctx.supervisor),
    { ...instructions, agent: channel }
  );
  if (mapping.workId !== workId)
    throw new Error("Unexpected mapping identity.");
  return {
    mapping,
    instructions,
    bridgeCommand: process.execPath,
    bridgeEntry: ctx.antigravityBridgeEntry
  };
}

async function prepareAntigravityRuntime(
  ctx: ExternalAgentHostContext,
  setup: AntigravitySetup,
  run: Awaited<ReturnType<AntigravitySetup["beginRun"]>>,
  ...args: WorkArgs
): Promise<ExternalAgentRuntime> {
  const { mapping, bridgeCommand, bridgeEntry } = await prepareMappedWork(
    ctx,
    "antigravity",
    ...args
  );
  const useSystemProxy = setup.useSystemProxy;
  const proxyUrl = await setup.resolveProxy();
  return {
    ...mapping,
    ...(await run.prepareAccount()),
    provider: "antigravity",
    useSystemProxy,
    ...(proxyUrl ? { proxyUrl } : {}),
    executable: run.executable,
    bridgeCommand,
    bridgeEntry
  };
}

class PiTeamUnavailable extends Error {}

function localHost(
  ctx: ExternalAgentHostContext,
  selection: ExternalAgentSelection
) {
  function localProvider(): LocalAgentProvider {
    if (
      selection.provider === "antigravity" ||
      selection.provider === "official-agent"
    )
      throw new Error("Unsupported local provider.");
    return selection.provider;
  }
  function requireEnabled() {
    const provider = localProvider();
    const setup = ctx.localAgent?.[provider];
    if (!setup) throw new Error("Missing local provider.");
    setup.requireEnabled(selection);
    return setup;
  }
  return {
    requireEnabled,
    async beginRun() {
      const provider = localProvider();
      const { release, launch, preparePiTeam } =
        await requireEnabled().beginRun(selection);
      return {
        release,
        async prepareRuntime(...args: WorkArgs): Promise<ExternalAgentRuntime> {
          const { mapping, instructions, bridgeEntry, bridgeCommand } =
            await prepareMappedWork(ctx, provider, ...args);
          if (!mapping.activePaths)
            throw new Error("Missing active binding list.");
          const piTeam = provider === "pi" && instructions.members.length > 0;
          const piSubagentsPath = piTeam ? await preparePiTeam() : undefined;
          if (piTeam && !piSubagentsPath) throw new PiTeamUnavailable();
          const members = instructions.members.map(
            ({ id, description, name, prompt, tools }) => {
              const mapped = mapping.subagents?.find((item) => item.id === id);
              if (!mapped) throw new Error("Missing mapped member.");
              return {
                nativeName: mapped.nativeName,
                description: name + " — " + description,
                prompt,
                tools
              };
            }
          );
          return {
            ...launch,
            ...(piSubagentsPath ? { piSubagentsPath } : {}),
            bridgeEntry,
            bridgeCommand,
            workId: mapping.workId,
            cwd: mapping.cwd,
            tmp: mapping.tmp,
            activePaths: mapping.activePaths,
            // The rest is in the agent's own folder. Claude Code gives its rule
            // file less weight, so the role stays in the system prompt.
            rules:
              provider === "claude-code"
                ? mappedRole(instructions.instructions, instructions.rules)
                : "",
            members
          };
        }
      };
    },
    rejected(id: string, error?: unknown) {
      if (error instanceof PiTeamUnavailable)
        return rejectedResult(
          id,
          "local_agent.install",
          nativeLocale() === "en-US"
            ? "Pi team mode requires pi-subagents. Retry setup under Settings → Pi."
            : "Pi 团队模式需要 pi-subagents，请到设置的 Pi 页面重试安装。"
        );
      return rejectedResult(
        id,
        "local_agent.unavailable",
        nativeLocale() === "en-US"
          ? "Check the local agent, model and work bindings in Settings."
          : "请在设置中重新检测本机智能体，并核对当前模型和作品绑定。"
      );
    }
  };
}

export const externalAgentHosts = {
  codex: localHost,
  "claude-code": localHost,
  pi: localHost,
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
        const run = await setup.beginRun(selection);
        return {
          release: run.release,
          prepareRuntime: prepareAntigravityRuntime.bind(null, ctx, setup, run)
        };
      },
      rejected: rejectedAntigravityCommand
    };
  },
  "official-agent"(
    ctx: ExternalAgentHostContext,
    selection: ExternalAgentSelection,
    siteAgent = false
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
      if (siteAgent) return ctx.officialAgent;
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
        const generation = ticketContext.tokenCache.credentialGeneration;
        const walletTicket = siteAgent
          ? undefined
          : await resolveOfficialAgentSessionTicket(ticketContext);
        return {
          release: () => undefined,
          async prepareRuntime(
            payload: SessionPromptCommandPayload,
            locale: PromptLocale,
            shortProfile:
              | ShortWorkspaceAgentProfile
              | ScriptWorkspaceAgentProfile
              | undefined,
            longProfile: LongAgentProfile | undefined,
            wemediaProfile?: WeMediaAgentProfile | undefined,
            presetManagement?: PresetManagementRuntimeContext | undefined,
            academicProfile?: AcademicAgentProfile | undefined,
            mysteryProfile?: MysteryAgentProfile | undefined
          ): Promise<ExternalAgentRuntime> {
            const { bundle, target } = await prepareOfficialAgentMappingBundle(
              ctx,
              payload,
              locale,
              shortProfile,
              longProfile,
              wemediaProfile,
              presetManagement,
              academicProfile,
              mysteryProfile
            );
            if (generation !== ticketContext.tokenCache.credentialGeneration)
              throw new OfficialAgentConfigError(
                "operation_failed",
                locale === "en-US"
                  ? "The Official Site key changed. Please retry."
                  : "官方小站密钥已更改，请重试。"
              );
            const ticket =
              walletTicket ??
              (await resolveSiteModelSession(ticketContext, {
                publicModelId: selection.model,
                dwSessionId: payload.sessionId,
                workId: bundle.workId
              }));
            if (walletTicket) {
              const assertCurrent = () =>
                assertOfficialAgentScope(
                  ticketContext,
                  ticket.scope,
                  ticket.hostId
                );
              await store.recordWorkHostBinding(
                bundle.workId,
                ticket.hostId,
                assertCurrent
              );
              assertCurrent();
            }
            // The debounced uploader is bound to the manually selected wallet node.
            ctx.onOfficialAgentWorkPrepared?.(
              walletTicket
                ? {
                    workId: bundle.workId,
                    target,
                    scope: ticket.scope,
                    hostId: ticket.hostId
                  }
                : undefined
            );
            return {
              provider: "official-agent",
              ...("publicModelId" in ticket
                ? { siteModel: SiteModelRouteSchema.parse(ticket) }
                : {}),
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

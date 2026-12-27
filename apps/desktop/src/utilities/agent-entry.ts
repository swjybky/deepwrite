import { createBookIdentityService } from "./agent-book-identity-service";
import {
  ModelCapacityResultSchema,
  ModelConnectionTestResultSchema,
  ModelTestCancelResultSchema,
  OfficialAgentPingResultSchema,
  OfficialAgentConnectionErrorCodeSchema,
  OfficialAgentProxyRoutesSchema,
  OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS,
  OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS,
  OfficialAgentSessionTokenSchema,
  SiteModelSessionTokenSchema,
  type OfficialAgentCredentialScope,
  OfficialAgentSyncWorkResultSchema,
  SessionPromptAcceptedPayloadSchema,
  createEnvelope,
  type CommandResult,
  type ExtrasAgentRunSpec
} from "@deepwrite/contracts";
import {
  ModelConnectionTestCancelledError,
  ModelConnectionTestTimeoutError,
  invalidateSiteWebSearch,
  PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import { createId, nowIso } from "@deepwrite/shared";
import {
  createAgentRunInput,
  createCoreCommandExecutor
} from "./agent-run-input";
import { handleAgentRunControl } from "./agent-run-control";
import {
  abortDwPresetTests,
  cancelDwPresetTestCommand,
  runDwPresetTestCommand
} from "./agent-dw-preset-test";
import { AgentModelTestRegistry } from "./agent-model-test-registry";
import { AgentRunRegistry } from "./agent-run-registry";
import { createDecompositionServices } from "./agent-decomposition-services";
import { RankRadarStore } from "../extras/rank-radar/store";
import { bootUtility } from "./runtime";
import {
  readAntigravityCatalog,
  verifyAntigravityAccount
} from "./antigravity-acp";
import {
  closeAntigravity,
  closeIdleAntigravityHosts
} from "./antigravity-host";
import { inspectLocalAgent, runLocalAgent } from "./local-agent-run";
import { runAntigravity } from "./antigravity-run";
import {
  runOfficialAgent,
  type SiteModelSessionIssuer
} from "./official-agent-run";
import {
  ackCloudWriteback,
  discardCloudPaths,
  syncWorkToGateway
} from "./official-agent-sync";
import {
  closeOfficialAgentConnections,
  OfficialAgentAuthError,
  OfficialAgentProtocolError,
  getOfficialAgentClient,
  pingOfficialAgent,
  type OfficialAgentTokenRefresher
} from "./official-agent-ws";
import type { UtilityCommandHandlerContext } from "./runtime";

function createOfficialAgentTokenRefresher(
  context: UtilityCommandHandlerContext | undefined,
  scope: OfficialAgentCredentialScope
): OfficialAgentTokenRefresher | undefined {
  if (!context) return undefined;
  return async (hostId: string) => {
    const result = await context.requestInternalCommand(
      "core",
      createEnvelope(
        "officialAgent.refreshSessionToken",
        { hostId, scope, forceRefresh: true },
        { id: createId("official_agent_ticket") }
      ),
      { timeoutMs: OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS }
    );
    if (result.status !== "accepted") {
      throw new Error(
        result.error.message ||
          "Failed to refresh Official Agent session token."
      );
    }
    const ticket = OfficialAgentSessionTokenSchema.parse(result.payload);
    return {
      wsUrl: ticket.wsUrl,
      token: ticket.token,
      expiresAt: ticket.expiresAt
    };
  };
}

function createSiteModelSessionIssuer(
  context: UtilityCommandHandlerContext | undefined,
  scope: OfficialAgentCredentialScope,
  runId: string
): SiteModelSessionIssuer | undefined {
  if (!context) return undefined;
  return async (input, renewal) => {
    const result = await context.requestInternalCommand(
      "core",
      createEnvelope(
        "officialAgent.issueSiteModelSession",
        { ...input, scope, renewal },
        {
          id: createId("site_agent_ticket"),
          context: { runId }
        }
      ),
      { timeoutMs: OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS }
    );
    if (result.status !== "accepted")
      throw new OfficialAgentProtocolError(
        result.error.message,
        result.error.code.replace(/^official_agent\./, "")
      );
    return SiteModelSessionTokenSchema.parse(result.payload);
  };
}

function createOfficialAgentProxyResolver(
  context: UtilityCommandHandlerContext | undefined
): (wsUrl: string) => Promise<string[]> {
  return async (wsUrl) => {
    if (!context) throw new Error("Proxy resolution bridge unavailable.");
    const result = await context.requestInternalCommand(
      "core",
      createEnvelope(
        "agent.official_agent_resolve_proxy",
        { wsUrl },
        { id: createId("official_agent_proxy") }
      ),
      { timeoutMs: OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS }
    );
    if (result.status !== "accepted") {
      throw new Error(result.error.message || "Proxy resolution failed.");
    }
    return OfficialAgentProxyRoutesSchema.parse(result.payload);
  };
}

const externalAgentAdapters = {
  antigravity: { run: runAntigravity, close: closeAntigravity },
  "official-agent": {
    run: runOfficialAgent,
    close: closeOfficialAgentConnections
  }
};

/** A long project chat reads the book through the Core query bridge. */
function readsLongProject({ task }: ExtrasAgentRunSpec): boolean {
  return (
    (task.agentId === "chat-project" &&
      task.input.project.projectType === "long") ||
    ((task.agentId === "book-title-design" ||
      task.agentId === "book-synopsis-design" ||
      task.agentId === "book-cover-design") &&
      task.input.book.projectType === "long")
  );
}

const runtime = new PiAgentRuntimeAdapter({
  evaluationMode: process.env.DEEPWRITE_APP_MODE === "evaluation"
});
const runs = new AgentRunRegistry();
const modelTests = new AgentModelTestRegistry();

bootUtility("agent", {
  onSiteKeyInvalidated: (generation) => invalidateSiteWebSearch(generation),
  mode: "pi-agent-provider",
  async commandHandler(command, emitEvent, context): Promise<CommandResult> {
    if (command.type === "agent.local_inspect")
      return {
        status: "accepted",
        requestId: command.id,
        payload: await inspectLocalAgent(command.payload)
      };
    if (command.type === "agent.antigravity_catalog") {
      return {
        status: "accepted",
        requestId: command.id,
        payload: await readAntigravityCatalog(command.payload)
      };
    }
    if (command.type === "agent.antigravity_release") {
      await closeIdleAntigravityHosts();
      return {
        status: "accepted",
        requestId: command.id,
        payload: { ok: true }
      };
    }
    if (command.type === "agent.antigravity_verify_account") {
      // The author may have signed in again outside DeepWrite.
      await closeIdleAntigravityHosts();
      return {
        status: "accepted",
        requestId: command.id,
        payload: await verifyAntigravityAccount(command.payload)
      };
    }
    if (command.type === "agent.official_agent_sync") {
      const client = getOfficialAgentClient({
        scope: command.payload.scope,
        hostId: command.payload.hostId,
        wsUrl: command.payload.wsUrl,
        token: command.payload.token,
        tokenExpiresAt: command.payload.tokenExpiresAt,
        resolveProxy: createOfficialAgentProxyResolver(context),
        refreshToken: createOfficialAgentTokenRefresher(
          context,
          command.payload.scope
        )
      });
      return {
        status: "accepted",
        requestId: command.id,
        payload: OfficialAgentSyncWorkResultSchema.parse(
          await syncWorkToGateway(client, {
            workId: command.payload.workId,
            treeHash: command.payload.treeHash,
            sources: command.payload.sources
          })
        )
      };
    }
    if (command.type === "agent.official_agent_writeback_ack") {
      const client = getOfficialAgentClient({
        ...command.payload,
        siteRunId: command.payload.siteModel ? command.id : undefined,
        resolveProxy: createOfficialAgentProxyResolver(context),
        refreshToken: command.payload.siteModel
          ? undefined
          : createOfficialAgentTokenRefresher(context, command.payload.scope)
      });
      try {
        if (command.payload.ackEntries.length > 0) {
          await ackCloudWriteback(
            client,
            command.payload.workId,
            command.payload.ackEntries
          );
        }
        if (command.payload.discardPaths.length > 0) {
          await discardCloudPaths(
            client,
            command.payload.workId,
            command.payload.discardPaths
          );
        }
      } finally {
        if (command.payload.siteModel) client.close();
      }
      return {
        status: "accepted",
        requestId: command.id,
        payload: { ok: true }
      };
    }
    if (command.type === "agent.official_agent_ping") {
      try {
        return {
          status: "accepted",
          requestId: command.id,
          payload: OfficialAgentPingResultSchema.parse(
            await pingOfficialAgent({
              scope: command.payload.scope,
              hostId: command.payload.hostId,
              wsUrl: command.payload.wsUrl,
              token: command.payload.token,
              tokenExpiresAt: command.payload.tokenExpiresAt,
              resolveProxy: createOfficialAgentProxyResolver(context),
              refreshToken: createOfficialAgentTokenRefresher(
                context,
                command.payload.scope
              )
            })
          )
        };
      } catch (error) {
        const parsed = OfficialAgentConnectionErrorCodeSchema.safeParse(
          error instanceof Error && "code" in error ? error.code : undefined
        );
        return {
          status: "rejected",
          requestId: command.id,
          error: {
            code: parsed.success
              ? parsed.data
              : error instanceof OfficialAgentAuthError
                ? "auth_error"
                : "connection_failed",
            message:
              error instanceof OfficialAgentAuthError && !parsed.success
                ? `[${error.code}] ${error.message}`
                : error instanceof Error
                  ? error.message
                  : "Connection failed."
          }
        };
      }
    }
    if (command.type === "agent.official_agent_disconnect") {
      await closeOfficialAgentConnections(command.payload.walletOnly);
      return {
        status: "accepted",
        requestId: command.id,
        payload: { ok: true }
      };
    }
    if (command.type === "agent.model_test") {
      const testRequestId = command.payload.requestId ?? command.id;
      const testRun = modelTests.begin(testRequestId);
      if (!testRun) {
        return {
          status: "rejected",
          requestId: command.id,
          error: {
            code: "models.test_duplicate_request",
            message: "该模型连接测试请求已在进行中。"
          }
        };
      }
      try {
        const result = ModelConnectionTestResultSchema.parse(
          await runtime.testConnection(command.payload.runtimeConfig, {
            signal: testRun.signal
          })
        );
        if (modelTests.wasCancelled(testRequestId)) {
          return {
            status: "rejected",
            requestId: command.id,
            error: {
              code: "models.test_cancelled",
              message: "模型连接测试已取消。"
            }
          };
        }
        return {
          status: "accepted",
          requestId: command.id,
          payload: result
        };
      } catch (error: unknown) {
        if (
          modelTests.wasCancelled(testRequestId) ||
          error instanceof ModelConnectionTestCancelledError
        ) {
          return {
            status: "rejected",
            requestId: command.id,
            error: {
              code: "models.test_cancelled",
              message: "模型连接测试已取消。"
            }
          };
        }
        if (error instanceof ModelConnectionTestTimeoutError) {
          return {
            status: "rejected",
            requestId: command.id,
            error: {
              code: "models.test_timeout",
              message: error.message
            }
          };
        }
        throw error;
      } finally {
        modelTests.finish(testRequestId);
      }
    }

    if (command.type === "agent.model_test_cancel") {
      return {
        status: "accepted",
        requestId: command.id,
        payload: ModelTestCancelResultSchema.parse({
          cancelled: modelTests.cancel(command.payload.requestId)
        })
      };
    }

    if (command.type === "agent.dw_preset_test_run")
      return runDwPresetTestCommand(command);
    if (command.type === "agent.dw_preset_test_cancel")
      return cancelDwPresetTestCommand(command);

    if (command.type === "agent.model_capacity") {
      return {
        status: "accepted",
        requestId: command.id,
        payload: ModelCapacityResultSchema.parse(
          runtime.resolveModelCapacity(command.payload.runtimeConfig)
        )
      };
    }

    const runControl = handleAgentRunControl(command, runs, runtime);
    if (runControl) return runControl;

    if (
      command.type !== "agent.prompt" &&
      command.type !== "agent.extras_run"
    ) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: "agent.unsupported_command",
          message: `Agent utility does not support ${command.type}.`
        }
      };
    }

    const extras = command.type === "agent.extras_run";
    const rejection = runs.admissionError(command.payload.sessionId, extras);
    if (rejection) {
      return { status: "rejected", requestId: command.id, error: rejection };
    }

    const externalAgent =
      command.type === "agent.prompt"
        ? command.payload.externalAgent
        : undefined;
    const externalAgentRuntime =
      command.type === "agent.prompt"
        ? command.payload.externalAgentRuntime
        : undefined;
    if (externalAgent && !externalAgentRuntime) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: `${externalAgent.provider}.runtime_missing`,
          message:
            externalAgent.provider === "antigravity"
              ? "Antigravity 运行上下文缺失，已阻止回退到基础默认模型，请重试。"
              : "外部智能体运行上下文缺失，已阻止回退到基础默认模型，请重试。"
        }
      };
    }
    if (
      externalAgent &&
      externalAgentRuntime &&
      externalAgentRuntime.provider !== externalAgent.provider
    ) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: `${externalAgent.provider}.runtime_mismatch`,
          message: "外部智能体通道与运行上下文不匹配，已阻止回退执行。"
        }
      };
    }
    const { runId, signal } = runs.begin(
      command.payload.sessionId,
      extras,
      externalAgent?.provider === "official-agent"
    );
    const runtimeRef = externalAgent
      ? {
          provider: externalAgent.provider,
          model: externalAgent.model,
          ...(command.type === "agent.prompt" &&
          externalAgentRuntime?.provider === "official-agent" &&
          externalAgentRuntime.siteModel &&
          command.payload.modelId
            ? { configId: command.payload.modelId }
            : {}),
          mode: "provider" as const
        }
      : runtime.describe(command.payload.runtimeConfig);
    const accepted = SessionPromptAcceptedPayloadSchema.parse({
      sessionId: command.payload.sessionId,
      runId,
      acceptedAt: nowIso(),
      runtime: runtimeRef
    });
    runs.stream(
      {
        runId,
        sessionId: command.payload.sessionId,
        runtime: runtimeRef,
        promptRequestId: command.id
      },
      command.type === "agent.extras_run"
        ? runtime.startExtras({
            runId,
            spec: command.payload,
            signal,
            ...([
              "book-title-design",
              "book-synopsis-design",
              "book-cover-design"
            ].includes(command.payload.task.agentId) && context
              ? createBookIdentityService(
                  context,
                  command.payload.sessionId,
                  runId
                )
              : {}),
            ...(command.payload.task.agentId === "long-book-decomposition" &&
            context
              ? createDecompositionServices(
                  context,
                  command.payload.sessionId,
                  runId
                )
              : {}),
            ...(readsLongProject(command.payload) && context
              ? { longCommandExecutor: createCoreCommandExecutor(context) }
              : {}),
            ...(command.payload.rankRadarRoot
              ? { rankRadar: new RankRadarStore(command.payload.rankRadarRoot) }
              : {})
          })
        : externalAgent && externalAgentRuntime
          ? externalAgentRuntime.provider === "official-agent"
            ? externalAgentAdapters["official-agent"].run(
                createAgentRunInput(command.payload, runId, signal, context),
                externalAgent,
                externalAgentRuntime,
                runtimeRef,
                runtime,
                (dirtyFiles) => {
                  emitEvent(
                    createEnvelope(
                      "officialAgent.dirtyFilesUpdated",
                      { workId: externalAgentRuntime.workId, dirtyFiles },
                      {
                        id: createId("evt"),
                        correlationId: command.context.correlationId
                      }
                    )
                  );
                },
                externalAgentRuntime.siteModel
                  ? undefined
                  : createOfficialAgentTokenRefresher(
                      context,
                      externalAgentRuntime.scope
                    ),
                createOfficialAgentProxyResolver(context),
                externalAgentRuntime.siteModel
                  ? createSiteModelSessionIssuer(
                      context,
                      externalAgentRuntime.scope,
                      runId
                    )
                  : undefined
              )
            : externalAgentRuntime.provider !== "antigravity"
              ? runLocalAgent(
                  createAgentRunInput(command.payload, runId, signal, context),
                  externalAgent,
                  externalAgentRuntime,
                  runtimeRef,
                  runtime,
                  context
                )
              : externalAgentAdapters.antigravity.run(
                  createAgentRunInput(command.payload, runId, signal, context),
                  externalAgent,
                  externalAgentRuntime,
                  runtimeRef,
                  runtime
                )
          : runtime.start(
              createAgentRunInput(command.payload, runId, signal, context)
            ),
      command.context.correlationId,
      emitEvent
    );

    return {
      status: "accepted",
      requestId: command.id,
      payload: accepted
    };
  },
  onStopping: () => {
    modelTests.abortAll();
    abortDwPresetTests();
    runs.abortAll();
  },
  onShutdown: async () => {
    await runs.shutdown();
    await Promise.all(
      Object.values(externalAgentAdapters).map((adapter) => adapter.close())
    );
  }
});

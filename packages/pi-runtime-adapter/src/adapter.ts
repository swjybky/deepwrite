import type { Agent } from "@earendil-works/pi-agent-core";
import type {
  Model,
  ThinkingLevel as ProviderThinkingLevel
} from "@earendil-works/pi-ai";
import type {
  AgentProviderRuntimeConfig,
  AgentRuntimeRef,
  ModelConnectionTestResult,
  SessionSteerAcceptedPayload,
  SessionSteerCommandPayload,
  SessionUserInputResponseAcceptedPayload,
  SessionUserInputResponsePayload
} from "@deepwrite/contracts";
import { isDeepWriteSiteOfficialModel, isJevModel } from "@deepwrite/contracts";
import {
  ModelConnectionTestCancelledError,
  ModelConnectionTestTimeoutError,
  awaitStreamResultWithAbortGrace,
  createConnectionTestAbortScope
} from "./connection-test-errors";
import { normalizeUsage } from "./event-mapping";
import { testJevConnection } from "./jev-systemone-client";
import { planExtrasRun, type ExtrasAgentRunInput } from "./extras/run-plan";
import { DEEPWRITE_FAUX_RUNTIME } from "./faux-local";
import { ConversationAgentCache } from "./kernel/run-agent";
import { AgentRunKernel } from "./kernel/run-kernel";
import { RunSteeringRegistry } from "./kernel/run-steering";
import {
  buildProviderRuntime,
  resolveProviderModelCapacity,
  toPiThinkingLevel
} from "./provider-runtime";
import type {
  AgentRunInput,
  AgentRuntime,
  AgentRuntimeEvent,
  PiRuntimeAdapterOptions
} from "./runtime-types";
import type { AgentToolExecutionHooks } from "./subagent-runtime";
import { AgentUserInputBroker } from "./user-input-broker";
import {
  planWorkspaceRun,
  type WorkspaceRunPlanOptions
} from "./workspace-run-plan";

export class PiAgentRuntimeAdapter implements AgentRuntime {
  private readonly conversationAgents = new Map<string, Agent>();
  private readonly userInputBroker = new AgentUserInputBroker();
  private readonly steering = new RunSteeringRegistry();
  private readonly kernel: AgentRunKernel;
  private readonly workspacePlanOptions: WorkspaceRunPlanOptions;

  constructor(options: PiRuntimeAdapterOptions = {}) {
    const toolExecutionHooks: AgentToolExecutionHooks = {
      ...(options.beforeToolCall
        ? { beforeToolCall: options.beforeToolCall }
        : {}),
      ...(options.afterToolCall ? { afterToolCall: options.afterToolCall } : {})
    };
    this.workspacePlanOptions = {
      ...(options.systemPrompt ? { basePrompt: options.systemPrompt } : {}),
      toolExecutionHooks,
      ...(options.retryPolicy ? { retryPolicy: options.retryPolicy } : {}),
      ...(options.subagentTimeoutMs === undefined
        ? {}
        : { subagentTimeoutMs: options.subagentTimeoutMs })
    };
    this.kernel = new AgentRunKernel({
      idleTimeoutMs: options.idleTimeoutMs ?? 5 * 60_000,
      tokensPerSecond: options.tokensPerSecond ?? 90,
      evaluationMode: options.evaluationMode === true,
      retryPolicy: options.retryPolicy,
      agents: new ConversationAgentCache(
        this.conversationAgents,
        toolExecutionHooks
      ),
      userInputBroker: this.userInputBroker,
      steering: this.steering,
      describe: (config) => this.describe(config)
    });
  }

  describe(config?: AgentProviderRuntimeConfig): AgentRuntimeRef {
    if (config) {
      return {
        provider: config.provider,
        model: config.modelId,
        mode: "provider",
        configId: config.id
      };
    }
    return { ...DEEPWRITE_FAUX_RUNTIME };
  }

  waitForUserInput(
    ...args: Parameters<AgentUserInputBroker["wait"]>
  ): ReturnType<AgentUserInputBroker["wait"]> {
    return this.userInputBroker.wait(...args);
  }

  resolveUserInput(
    response: SessionUserInputResponsePayload
  ): SessionUserInputResponseAcceptedPayload {
    return this.userInputBroker.resolve(response);
  }

  /** Queues a user message for the active run's next model call. */
  steer(payload: SessionSteerCommandPayload): SessionSteerAcceptedPayload {
    return this.steering.steer(payload);
  }

  resolveModelCapacity(config: AgentProviderRuntimeConfig): {
    modelId: string;
    contextWindow: number;
    maxTokens: number;
  } {
    return {
      modelId: config.id,
      ...resolveProviderModelCapacity(config)
    };
  }

  async testConnection(
    config: AgentProviderRuntimeConfig,
    options: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<ModelConnectionTestResult> {
    if (options.signal?.aborted) {
      throw new ModelConnectionTestCancelledError();
    }
    const timeoutMs = options.timeoutMs ?? 15_000;
    const abortScope = createConnectionTestAbortScope(
      options.signal,
      timeoutMs
    );
    try {
      // Jev is a judgment model with its own endpoint; a chat probe would only
      // test an unrelated completions route.
      if (isJevModel(config)) {
        return await testJevConnection(config, {
          signal: abortScope.signal,
          timeoutMs
        });
      }
      const configuredThinkingLevel = config.defaultThinkingLevel;
      const effectiveTemperature =
        configuredThinkingLevel === "off"
          ? config.temperatureOptions[1]
          : undefined;
      let developerRoleFallback = false;
      const { model, streamFn } = buildProviderRuntime(
        config,
        effectiveTemperature,
        configuredThinkingLevel,
        {
          onDeveloperRoleFallback: () => {
            developerRoleFallback = true;
          }
        }
      );
      const claude =
        model.api === "anthropic-messages" &&
        (config.provider.trim().toLowerCase() === "deepwrite-site" ||
          isDeepWriteSiteOfficialModel(config))
          ? (model as Model<"anthropic-messages">)
          : undefined;
      // Pi 1.7 uses a low top-level effort with per-message markers. Keep the gateway's probe high.
      const useHighProbe =
        claude?.compat?.supportsMidConvoEffort === true &&
        claude.compat.forceAdaptiveThinking === true;
      const probeModel = useHighProbe
        ? {
            ...claude,
            compat: { ...claude.compat, supportsMidConvoEffort: false }
          }
        : model;
      const probeThinkingLevel = useHighProbe
        ? "high"
        : configuredThinkingLevel;
      const stream = streamFn(
        probeModel,
        {
          systemPrompt: "You are a connection test. Reply with OK only.",
          messages: [{ role: "user", content: "OK", timestamp: Date.now() }]
        },
        {
          ...(config.apiKey ? { apiKey: config.apiKey } : {}),
          maxTokens: 8,
          maxRetries: 0,
          ...(probeThinkingLevel === "off"
            ? {}
            : {
                reasoning: toPiThinkingLevel(
                  probeThinkingLevel
                ) as ProviderThinkingLevel
              }),
          timeoutMs,
          signal: abortScope.signal
        }
      );
      const result = await awaitStreamResultWithAbortGrace(
        stream,
        abortScope.signal
      );
      if (abortScope.wasCancelled()) {
        throw new ModelConnectionTestCancelledError();
      }
      if (abortScope.didTimeout()) {
        throw new ModelConnectionTestTimeoutError();
      }
      if (result.stopReason === "error" || result.stopReason === "aborted") {
        throw new Error(result.errorMessage || "模型连接测试失败。");
      }
      const usage = normalizeUsage(result.usage);
      const supportsDeveloperRole = developerRoleFallback
        ? false
        : config.supportsDeveloperRole;
      return {
        modelId: config.id,
        ok: true,
        message: developerRoleFallback
          ? "连接成功，检测到接口不支持 developer 角色，已自动开启兼容配置。"
          : "连接成功，模型已返回有效响应。",
        testedAt: new Date().toISOString(),
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        ...(supportsDeveloperRole !== undefined
          ? { supportsDeveloperRole }
          : {}),
        ...(usage ? { usage } : {})
      };
    } catch (error: unknown) {
      if (abortScope.wasCancelled()) {
        throw new ModelConnectionTestCancelledError();
      }
      if (abortScope.didTimeout()) {
        throw new ModelConnectionTestTimeoutError();
      }
      throw error;
    } finally {
      abortScope.dispose();
    }
  }

  /** Runs a creation-space or library agent from a `session.prompt` request. */
  async *start(input: AgentRunInput): AsyncIterable<AgentRuntimeEvent> {
    yield* this.kernel.run(planWorkspaceRun(input, this.workspacePlanOptions));
  }

  /** Runs a "更多功能" agent from an `agent.extras_run` request. */
  async *startExtras(
    input: ExtrasAgentRunInput
  ): AsyncIterable<AgentRuntimeEvent> {
    yield* this.kernel.run(planExtrasRun(input));
  }
}

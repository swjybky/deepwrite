import type {
  DeepWriteApi,
  ModelCapacityResult,
  ModelConfigInput,
  ModelConnectionTestResult,
  ModelSettings,
  ModelSettingsInput,
  ModelTestCancelInput,
  ModelTestCancelResult,
  ModelUsageDashboard,
  ModelUsageQueryInput,
  RemoteModelListInput,
  RemoteModelListResult,
  SessionAbortAcceptedPayload,
  SessionAbortCommandPayload,
  SessionPromptAcceptedPayload,
  SessionPromptCommandPayload,
  SessionUserInputResponseAcceptedPayload,
  SessionUserInputResponsePayload
} from "@deepwrite/contracts";
import { callCommand } from "./command";
import { steer } from "./session-steer-api";
import { siteOfficialModelsApi } from "./site-official-models-api";

export async function prompt(
  payload: SessionPromptCommandPayload
): Promise<SessionPromptAcceptedPayload> {
  const resourceId = payload.workspaceContext?.activeResource?.id;
  const accepted = await callCommand<SessionPromptAcceptedPayload>(
    "session.prompt",
    payload,
    {
      sessionId: payload.sessionId,
      ...(resourceId ? { resourceId } : {})
    },
    "cmd_prompt"
  );
  if (accepted.sessionId !== payload.sessionId) {
    throw new Error(
      "Agent acceptance sessionId does not match the prompt request."
    );
  }
  return accepted;
}

export function abort(
  payload: SessionAbortCommandPayload
): Promise<SessionAbortAcceptedPayload> {
  return callCommand<SessionAbortAcceptedPayload>(
    "session.abort",
    payload,
    {
      sessionId: payload.sessionId,
      runId: payload.runId
    },
    "cmd_abort"
  );
}

export function submitUserInput(
  payload: SessionUserInputResponsePayload
): Promise<SessionUserInputResponseAcceptedPayload> {
  return callCommand<SessionUserInputResponseAcceptedPayload>(
    "session.user_input_response",
    payload,
    {
      sessionId: payload.sessionId,
      runId: payload.runId
    },
    "cmd_user_input"
  );
}

export function listModels(): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.list");
}

export function refreshFreeModels(): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.refreshFree");
}

export function setFreeModelEnabled(
  modelId: string,
  enabled: boolean
): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.setFreeModelEnabled", {
    modelId,
    enabled
  });
}

export function saveModels(
  settings: ModelSettingsInput
): Promise<ModelSettings> {
  return callCommand<ModelSettings>("models.save", settings);
}

export function testModel(
  model: ModelConfigInput,
  options?: { requestId?: string }
): Promise<ModelConnectionTestResult> {
  const requestId = options?.requestId;
  return callCommand<ModelConnectionTestResult>("models.test", {
    model,
    ...(requestId !== undefined ? { requestId } : {})
  });
}

export function cancelModelTest(
  input: ModelTestCancelInput
): Promise<ModelTestCancelResult> {
  return callCommand<ModelTestCancelResult>("models.cancelTest", input);
}

export function resolveModelCapacity(
  model: ModelConfigInput
): Promise<ModelCapacityResult> {
  return callCommand<ModelCapacityResult>("models.resolveCapacity", { model });
}

export function listRemoteModels(
  input: RemoteModelListInput
): Promise<RemoteModelListResult> {
  return callCommand<RemoteModelListResult>("models.listRemote", input);
}

export function queryModelUsage(
  rawInput: ModelUsageQueryInput = {}
): Promise<ModelUsageDashboard> {
  return callCommand<ModelUsageDashboard>("modelUsage.query", rawInput);
}

export const session: DeepWriteApi["session"] = {
  prompt,
  abort,
  submitUserInput,
  steer
};

export const models: DeepWriteApi["models"] = {
  list: listModels,
  refreshFree: refreshFreeModels,
  setFreeModelEnabled,
  ...siteOfficialModelsApi,
  save: saveModels,
  test: testModel,
  cancelTest: cancelModelTest,
  resolveCapacity: resolveModelCapacity,
  listRemote: listRemoteModels
};

export const modelUsage: DeepWriteApi["modelUsage"] = {
  query: queryModelUsage
};

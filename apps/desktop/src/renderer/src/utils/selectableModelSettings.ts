import type { ModelConfig, ModelSettings } from "@deepwrite/contracts";
import {
  isDeepWriteSiteOfficialModel,
  isNonChatExtrasModelAllowed,
  isTextGenerationModel
} from "@deepwrite/contracts/renderer";

export function selectableModels(
  models: readonly ModelConfig[]
): ModelConfig[] {
  return models.filter(
    (model) =>
      isTextGenerationModel(model) &&
      (!isDeepWriteSiteOfficialModel(model) || model.enabled !== false)
  );
}

export function selectableModelSettings(
  settings: ModelSettings
): ModelSettings {
  const models = selectableModels(settings.models);
  if (models.length === settings.models.length) return settings;
  return {
    ...settings,
    models,
    defaultModelId: models.some((model) => model.id === settings.defaultModelId)
      ? settings.defaultModelId
      : (models[0]?.id ?? "")
  };
}

/** More Features uses a separate picker from chat and the writing workspace. */
export function extrasModelChoices(
  models: readonly ModelConfig[],
  defaultModelId?: string | null
) {
  const available = models.filter(
    (model) =>
      model.enabled !== false &&
      model.executionMode !== "official_agent" &&
      isTextGenerationModel(model) &&
      isNonChatExtrasModelAllowed(model)
  );
  const blocked = models.filter((model) => !isNonChatExtrasModelAllowed(model));
  const defaultBlocked = blocked.some(({ id }) => id === defaultModelId);
  // A free default must not silently switch the user to a billable model.
  const preferred = defaultBlocked
    ? undefined
    : (available.find(({ id }) => id === defaultModelId) ?? available[0]);
  return {
    available,
    preferred,
    defaultBlocked,
    hasFreeModels: blocked.length > 0
  };
}

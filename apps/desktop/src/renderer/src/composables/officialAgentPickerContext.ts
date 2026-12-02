import { computed, ref, watch, type InjectionKey } from "vue";
import type { LongAgentId } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../i18n";
import type { PopupSelectOption } from "../types/popupSelect";
import { useOfficialAgentSetup } from "./useOfficialAgentSetup";
import type { AgentConversationController } from "./useAgentConversation";

import { officialAgentT as panelT } from "./officialAgentLabels";
const reasoning = createScopedTranslator("workspace.conversationModelOptions");

export const OFFICIAL_AGENT_MODEL_GROUP = {
  key: "official-agent",
  get label() {
    return panelT("pickerGroupLabel");
  }
};

export const officialAgentOptionId = (model: string) =>
  `official-agent:${model}`;

export function useOfficialAgentPicker(
  workId: () => string | undefined,
  conversation: () => AgentConversationController | null,
  target: () => LongAgentId | "short" | "script" | undefined = () => undefined
) {
  const hasContext = computed(() => Boolean(workId() && conversation()));
  const {
    api,
    state,
    refreshing,
    refresh: refreshSetup
  } = useOfficialAgentSetup(() => hasContext.value);

  const enabled = computed(() =>
    Boolean(hasContext.value && state.value?.hasApiKey)
  );
  const selection = computed(() => {
    if (!workId()) return undefined;
    const current = conversation()?.externalAgent.value;
    return current?.provider === "official-agent" ? current : undefined;
  });

  const disabledSet = computed(
    () => new Set(state.value?.disabledModelIds ?? [])
  );
  const availableModels = computed(() =>
    (state.value?.models ?? []).filter(
      (model) => !disabledSet.value.has(model.id)
    )
  );
  const hasAvailableModels = computed(() => availableModels.value.length > 0);
  const loading = computed(() => refreshing.value);
  const preparing = ref(false);

  let syncGeneration = 0;
  let lastSyncedKey: string | undefined;

  async function syncWorkInBackground(force = false): Promise<void> {
    const work = workId();
    const syncTarget = target();
    if (!enabled.value || !work || !api) return;
    const syncKey = JSON.stringify([work, syncTarget ?? null]);
    if (!force && lastSyncedKey === syncKey) return;
    const generationAtStart = ++syncGeneration;
    preparing.value = true;
    try {
      if (syncTarget) await api.syncWork(work, syncTarget);
      else await api.syncWork(work);
      if (syncGeneration === generationAtStart && workId() === work) {
        lastSyncedKey = syncKey;
      }
    } catch {
      // Optimistic pre-sync failure must not block model switching.
    } finally {
      if (syncGeneration === generationAtStart) preparing.value = false;
    }
  }

  const sessionId = () => conversation()?.sessionId.value;
  watch(
    [enabled, workId, sessionId, target, () => Boolean(selection.value)],
    ([isEnabled, work]) => {
      if (!isEnabled || !work) {
        lastSyncedKey = undefined;
        syncGeneration += 1;
        preparing.value = false;
        return;
      }
      void syncWorkInBackground(false);
    },
    { immediate: true }
  );

  const modelOptions = computed<PopupSelectOption[]>(() => {
    if (!enabled.value) return [];
    if (availableModels.value.length) {
      return availableModels.value.map(({ id, name }) => ({
        value: officialAgentOptionId(id),
        label: name,
        group: OFFICIAL_AGENT_MODEL_GROUP
      }));
    }
    return [
      {
        value: "official-agent:",
        label: panelT("noEnabledModelsPicker"),
        group: OFFICIAL_AGENT_MODEL_GROUP,
        disabled: true
      }
    ];
  });

  const selectedModel = computed(() =>
    availableModels.value.find(({ id }) => id === selection.value?.model)
  );

  const modelMissing = computed(() =>
    Boolean(
      selection.value &&
      state.value?.hasApiKey &&
      !selectedModel.value &&
      (state.value.modelsFetchedAt ||
        state.value.models.length > 0 ||
        disabledSet.value.has(selection.value.model))
    )
  );

  const thoughtOptions = computed(() =>
    (selectedModel.value?.thoughtLevels ?? []).map(({ id, name }) => ({
      value: id,
      label:
        id === "low"
          ? reasoning("low")
          : id === "medium"
            ? reasoning("medium")
            : id === "high"
              ? reasoning("high")
              : id === "xhigh"
                ? reasoning("extraHigh")
                : name
    }))
  );

  const thoughtLevel = computed(
    () =>
      selection.value?.thoughtLevel ?? selectedModel.value?.defaultThoughtLevel
  );

  function clear(): void {
    syncGeneration += 1;
    preparing.value = false;
    if (!workId()) return;
    const current = conversation()?.externalAgent.value;
    if (!current || current.provider === "official-agent") {
      conversation()?.selectExternalAgent(undefined);
    }
  }

  function select(value: string): void {
    const work = workId();
    const controller = conversation();
    const option = availableModels.value.find(
      ({ id }) => officialAgentOptionId(id) === value
    );
    if (!enabled.value || !work || !controller || !option) return;
    const level = selection.value?.thoughtLevel;
    controller.selectExternalAgent({
      provider: "official-agent",
      model: option.id,
      ...(level && option.thoughtLevels.some(({ id }) => id === level)
        ? { thoughtLevel: level }
        : {})
    });
    void syncWorkInBackground(true);
  }

  function selectThought(value: string): void {
    if (
      enabled.value &&
      selection.value &&
      thoughtOptions.value.some(({ value: option }) => option === value)
    ) {
      conversation()?.selectExternalAgent({
        ...selection.value,
        thoughtLevel: value
      });
    }
  }

  async function refresh(): Promise<void> {
    if (!enabled.value) return;
    await refreshSetup({ silent: false });
  }

  return {
    state,
    enabled,
    selection,
    preparing,
    loading,
    modelOptions,
    modelMissing,
    hasAvailableModels,
    thoughtOptions,
    thoughtLevel,
    clear,
    select,
    selectThought,
    refresh
  };
}

export const OFFICIAL_AGENT_PICKER_CONTEXT: InjectionKey<
  ReturnType<typeof useOfficialAgentPicker>
> = Symbol("OfficialAgentPicker");

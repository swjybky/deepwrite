import { useLocalAgentPicker, isLocalSdk } from "./useLocalAgentSetup";
import { computed, ref, watch, type InjectionKey } from "vue";
import { externalThoughtOption } from "./thinkingLabels";
import type { PopupSelectOption } from "../types/popupSelect";
import { antigravityCatalogEmptyKey, antigravityT } from "./antigravityLabels";
import { useAntigravitySetup } from "./useAntigravitySetup";
import type { AgentConversationController } from "./useAgentConversation";

export const ANTIGRAVITY_MODEL_GROUP = {
  key: "antigravity",
  label: "Antigravity"
};
export const antigravityOptionId = (model: string) => `antigravity:${model}`;

export function useAntigravityPicker(
  workId: () => string | undefined,
  conversation: () => AgentConversationController | null,
  featureEnabled: () => boolean,
  goLogin: () => void = () => undefined
) {
  const local = useLocalAgentPicker(workId, conversation);
  const enabled = computed(() =>
    Boolean(workId() && conversation() && featureEnabled())
  );
  const selection = computed(() => {
    if (!workId()) return undefined;
    const current = conversation()?.externalAgent.value;
    return current?.provider === "antigravity" ? current : undefined;
  });
  const { setup, loadCatalog } = useAntigravitySetup(() => enabled.value);
  const catalog = computed(() => setup.value?.catalog);
  const hasModels = computed(() => Boolean(catalog.value?.models.length));
  const refreshing = ref(false);
  const loading = computed(
    () => refreshing.value || Boolean(catalog.value?.fetching)
  );
  const refreshDisabled = computed(
    () => loading.value || Boolean(setup.value?.loginActive)
  );
  const notice = computed(() =>
    catalog.value?.notice ? antigravityT(catalog.value.notice) : ""
  );
  const emptyKey = computed(() => antigravityCatalogEmptyKey(setup.value));
  const showLogin = computed(() => emptyKey.value === "sign_in_required");
  async function load(mode: "auto" | "refresh") {
    if (!enabled.value) return;
    if (mode === "auto") return loadCatalog(mode);
    if (refreshDisabled.value) return;
    refreshing.value = true;
    try {
      await loadCatalog(mode);
    } finally {
      refreshing.value = false;
    }
  }
  const sessionId = () => conversation()?.sessionId.value;
  watch(
    [enabled, workId, sessionId],
    ([active]) => {
      if (active) void loadCatalog("read");
    },
    { immediate: true }
  );
  const modelOptions = computed<PopupSelectOption[]>(() => {
    if (!enabled.value) return [];
    if (catalog.value?.models.length)
      return catalog.value.models.map(({ id, name }) => ({
        value: antigravityOptionId(id),
        label: name,
        group: ANTIGRAVITY_MODEL_GROUP
      }));
    return [
      {
        value: "antigravity:",
        label: antigravityT(emptyKey.value),
        group: ANTIGRAVITY_MODEL_GROUP,
        disabled: true
      }
    ];
  });
  const selectedModel = computed(() =>
    catalog.value?.models.find(({ id }) => id === selection.value?.model)
  );
  const modelMissing = computed(() =>
    Boolean(selection.value && catalog.value?.fetchedAt && !selectedModel.value)
  );
  const thoughtOptions = computed(() =>
    (selectedModel.value?.thoughtLevels ?? []).map(externalThoughtOption)
  );
  const thoughtLevel = computed(
    () =>
      selection.value?.thoughtLevel ?? selectedModel.value?.defaultThoughtLevel
  );

  function clear() {
    if (!workId()) return;
    const current = conversation()?.externalAgent.value;
    if (
      !current ||
      current.provider === "antigravity" ||
      isLocalSdk(current.provider)
    ) {
      conversation()?.selectExternalAgent(undefined);
    }
  }

  function select(value: string) {
    const work = workId();
    const controller = conversation();
    const option = catalog.value?.models.find(
      ({ id }) => antigravityOptionId(id) === value
    );
    if (!enabled.value || !work || !controller || !option) return;
    const level = selection.value?.thoughtLevel;
    controller.selectExternalAgent({
      provider: "antigravity",
      model: option.id,
      ...(level && option.thoughtLevels.some(({ id }) => id === level)
        ? { thoughtLevel: level }
        : {})
    });
  }

  function selectThought(value: string) {
    if (
      enabled.value &&
      selection.value &&
      thoughtOptions.value.some(({ value: option }) => option === value)
    )
      conversation()?.selectExternalAgent({
        ...selection.value,
        thoughtLevel: value
      });
  }
  return {
    local,
    enabled,
    selection,
    hasModels,
    loading,
    refreshDisabled,
    notice,
    showLogin,
    goLogin,
    load,
    modelOptions,
    modelMissing,
    thoughtOptions,
    thoughtLevel,
    clear,
    select,
    selectThought
  };
}

export const ANTIGRAVITY_PICKER_CONTEXT: InjectionKey<
  ReturnType<typeof useAntigravityPicker>
> = Symbol("AntigravityPicker");

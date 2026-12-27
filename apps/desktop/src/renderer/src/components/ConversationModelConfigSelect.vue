<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useSlots,
  watch,
  type CSSProperties
} from "vue";
import type { ThinkingLevel } from "@deepwrite/contracts/renderer";
import { createId } from "@deepwrite/shared";
import AppIcon from "./AppIcon.vue";
import ModelPickerPanel from "./ModelPickerPanel.vue";
import ModelProviderIcon from "./ModelProviderIcon.vue";
import type { IconName } from "../types/workspace";
import type { PopupSelectOption } from "../types/popupSelect";
import type { ModelSelectOption } from "../utils/modelSelectOptions";
import { resolveModelPickerSize } from "../utils/modelSelectOptions";
import { isTargetInPanel } from "../utils/panelFocus";
import {
  ANTIGRAVITY_MODEL_GROUP,
  ANTIGRAVITY_PICKER_CONTEXT,
  antigravityOptionId
} from "../composables/antigravityPickerContext";
import {
  OFFICIAL_AGENT_MODEL_GROUP,
  OFFICIAL_AGENT_PICKER_CONTEXT,
  officialAgentOptionId
} from "../composables/officialAgentPickerContext";
import { localNames, localAgentT } from "../composables/useLocalAgentSetup";
import { antigravityT } from "../composables/antigravityLabels";
import { officialAgentT } from "../composables/officialAgentLabels";
import { modelPickerT as t } from "./modelPickerLabels";

const props = withDefaults(
  defineProps<{
    selectedModelId: string;
    enableAntigravity?: boolean;
    modelOptions: readonly (ModelSelectOption | PopupSelectOption)[];
    thinkingLevel?: ThinkingLevel;
    thinkingOptions?: ReadonlyArray<{ value: ThinkingLevel; label: string }>;
    temperature?: number;
    temperatureOptions?: ReadonlyArray<{ value: number; label: string }>;
    showsTemperature?: boolean;
    webSearchEnabled?: boolean;
    webSearchAvailable?: boolean;
    webSearchDisabledReason?: string;
    hidesWebSearch?: boolean;
    responding?: boolean;
    disabled?: boolean;
    variant?: "compact" | "field";
    align?: "start" | "end";
    menuZIndex?: number;
    placeholder?: string;
    accessibleLabel?: string;
    closeOnModelSelect?: boolean | null;
    teamModeActive?: boolean;
    teamModeLabel?: string;
    approvalModeIcon?: IconName | undefined;
    approvalModeLabel?: string;
  }>(),
  {
    enableAntigravity: false,
    thinkingLevel: "off",
    thinkingOptions: () => [],
    temperature: 0.7,
    temperatureOptions: () => [],
    showsTemperature: false,
    webSearchEnabled: false,
    webSearchAvailable: false,
    webSearchDisabledReason: "",
    hidesWebSearch: false,
    responding: false,
    disabled: false,
    variant: "compact",
    align: "start",
    menuZIndex: 1000,
    placeholder: "",
    accessibleLabel: "",
    closeOnModelSelect: null,
    teamModeActive: false,
    teamModeLabel: "",
    approvalModeLabel: ""
  }
);

const emit = defineEmits<{
  selectModel: [modelId: string];
  selectThinking: [level: ThinkingLevel];
  selectTemperature: [temperature: number];
  toggleWebSearch: [enabled: boolean];
}>();

const slots = useSlots();
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const open = ref(false);
const menuStyle = ref<CSSProperties>({});
const menuId = createId("conversation-model-config");

const pickerContext = inject(ANTIGRAVITY_PICKER_CONTEXT, undefined);
const officialAgentContext = inject(OFFICIAL_AGENT_PICKER_CONTEXT, undefined);
const picker = computed(() =>
  props.enableAntigravity ? pickerContext : undefined
);
const officialPicker = computed(() =>
  props.enableAntigravity ? officialAgentContext : undefined
);
const antigravity = computed(() =>
  picker.value?.enabled.value ? picker.value : undefined
);
const officialAgent = computed(() =>
  officialPicker.value?.enabled.value ? officialPicker.value : undefined
);
const local = computed(() => picker.value?.local);
const localSelection = computed(() => local.value?.selection.value);
const antigravitySelection = computed(() => picker.value?.selection.value);
const officialAgentSelection = computed(
  () => officialPicker.value?.selection.value
);
const external = computed(
  () =>
    localSelection.value ??
    officialAgentSelection.value ??
    antigravitySelection.value
);
const activeExternal = computed(() =>
  Boolean(
    localSelection.value ||
    (officialAgentSelection.value && officialAgent.value) ||
    (antigravitySelection.value && antigravity.value)
  )
);
const displayedOptions = computed(() => {
  const officialAgentOptions = officialPicker.value?.visibleInPicker.value
    ? officialPicker.value.modelOptions.value
    : [];
  const antigravityOptions = [
    ...(antigravity.value?.modelOptions.value ?? []),
    ...(local.value?.modelOptions.value ?? [])
  ];
  if (officialAgentOptions.length === 0) {
    return [...props.modelOptions, ...antigravityOptions];
  }
  let insertIndex = -1;
  for (let index = 0; index < props.modelOptions.length; index += 1) {
    if (props.modelOptions[index]?.group?.key === "official") {
      insertIndex = index + 1;
    }
  }
  if (insertIndex >= 0) {
    return [
      ...props.modelOptions.slice(0, insertIndex),
      ...officialAgentOptions,
      ...props.modelOptions.slice(insertIndex),
      ...antigravityOptions
    ];
  }
  return [
    ...officialAgentOptions,
    ...props.modelOptions,
    ...antigravityOptions
  ];
});
const displayedModelId = computed(() => {
  if (local.value?.option.value) return local.value.option.value;
  if (officialAgentSelection.value) {
    return officialAgentOptionId(officialAgentSelection.value.model);
  }
  if (antigravitySelection.value) {
    return antigravityOptionId(antigravitySelection.value.model);
  }
  return props.selectedModelId;
});
const selectedOption = computed(() =>
  displayedOptions.value.find(
    (option) => String(option.value) === displayedModelId.value
  )
);
const selectedSiteAgent = computed(() =>
  Boolean(
    selectedOption.value &&
    "siteAgentPrice" in selectedOption.value &&
    selectedOption.value.siteAgentPrice
  )
);
const selectedProvider = computed(() => {
  const option = selectedOption.value;
  return option && "provider" in option && typeof option.provider === "string"
    ? option.provider
    : undefined;
});

const selectedModelAttr = computed(() => {
  const option = selectedOption.value;
  return option && "modelId" in option && typeof option.modelId === "string"
    ? option.modelId
    : undefined;
});

const selectedModelLabel = computed(() => {
  if (localSelection.value)
    return (
      localNames[localSelection.value.provider] +
      " · " +
      (local.value?.loading.value
        ? antigravityT("fetching")
        : (local.value?.model.value?.name ?? localAgentT("modelUnavailable")))
    );
  if (officialAgentSelection.value) {
    if (!officialAgent.value) return officialAgentT("notConfiguredPicker");
    const name = officialAgent.value.modelMissing.value
      ? officialAgentT("modelUnavailablePicker")
      : (selectedOption.value?.label ?? officialAgentSelection.value.model);
    return `${OFFICIAL_AGENT_MODEL_GROUP.label} · ${name}`;
  }
  if (antigravitySelection.value) {
    if (!antigravity.value) return antigravityT("disabled");
    const name = antigravity.value.modelMissing.value
      ? antigravityT("modelMissing")
      : (selectedOption.value?.label ?? antigravitySelection.value.model);
    return `${ANTIGRAVITY_MODEL_GROUP.label} · ${name}`;
  }
  return selectedOption.value?.label ?? (props.placeholder || t("selectModel"));
});

const thinkingLabel = computed(
  () =>
    props.thinkingOptions.find((option) => option.value === props.thinkingLevel)
      ?.label ?? t("off")
);

const temperatureLabel = computed(
  () =>
    props.temperatureOptions.find(
      (option) => option.value === props.temperature
    )?.label ?? String(props.temperature)
);

const hasParameterOptions = computed(
  () =>
    props.thinkingOptions.length > 0 ||
    (props.showsTemperature && props.temperatureOptions.length > 0)
);

const hasRightPane = computed(
  () =>
    activeExternal.value || hasParameterOptions.value || !props.hidesWebSearch
);

const activeParameterLabel = computed(() => {
  if (localSelection.value)
    return (
      local.value?.thoughtOptions.value.find(
        (level) => level.value === local.value?.thoughtLevel.value
      )?.label ?? ""
    );
  if (officialAgentSelection.value && officialAgent.value) {
    const level = officialAgent.value.thoughtLevel.value;
    return (
      officialAgent.value.thoughtOptions.value.find(
        ({ value }) => value === level
      )?.label ??
      level ??
      ""
    );
  }
  if (antigravitySelection.value && antigravity.value) {
    const level = antigravity.value.thoughtLevel.value;
    return (
      antigravity.value.thoughtOptions.value.find(
        ({ value }) => value === level
      )?.label ??
      level ??
      ""
    );
  }
  if (external.value || !hasParameterOptions.value) return "";
  return props.showsTemperature
    ? t("temperatureValue", { arg0: temperatureLabel.value })
    : thinkingLabel.value;
});

const activeExternalThinking = computed(() => {
  if (localSelection.value && local.value)
    return {
      selected: local.value.thoughtLevel.value,
      options: local.value.thoughtOptions.value
    };
  if (officialAgentSelection.value && officialAgent.value) {
    return {
      selected: officialAgent.value.thoughtLevel.value,
      options: officialAgent.value.thoughtOptions.value
    };
  }
  if (antigravitySelection.value && antigravity.value) {
    return {
      selected: antigravity.value.thoughtLevel.value,
      options: antigravity.value.thoughtOptions.value
    };
  }
  return undefined;
});

const triggerTitle = computed(() =>
  [
    selectedModelLabel.value,
    activeParameterLabel.value,
    props.teamModeActive ? props.teamModeLabel : "",
    props.approvalModeLabel
  ]
    .filter(Boolean)
    .join(" · ")
);

const shouldCloseOnModelSelect = computed(
  () => props.closeOnModelSelect ?? !hasRightPane.value
);

function positionMenu(): void {
  if (!open.value || !trigger.value) return;
  const rect = trigger.value.getBoundingClientRect();
  const viewportMargin = 8;
  const gap = 6;
  const hasFooter = Boolean(slots.footer);
  const { width: preferredWidth, height: preferredHeight } =
    resolveModelPickerSize({
      hasRightPane: hasRightPane.value,
      hasFooter
    });
  const width = Math.min(
    preferredWidth,
    window.innerWidth - viewportMargin * 2
  );

  const spaceBelow = Math.max(
    0,
    window.innerHeight - rect.bottom - gap - viewportMargin
  );
  const spaceAbove = Math.max(0, rect.top - gap - viewportMargin);
  const opensUpward = spaceBelow < preferredHeight && spaceAbove > spaceBelow;
  const availableHeight = Math.max(180, opensUpward ? spaceAbove : spaceBelow);
  const renderedHeight = Math.min(preferredHeight, availableHeight);
  const preferredLeft = props.align === "end" ? rect.right - width : rect.left;
  const left = Math.min(
    Math.max(viewportMargin, preferredLeft),
    window.innerWidth - width - viewportMargin
  );
  const top = opensUpward ? rect.top - gap - renderedHeight : rect.bottom + gap;

  menuStyle.value = {
    top: `${Math.max(viewportMargin, top)}px`,
    left: `${left}px`,
    width: `${width}px`,
    height: `${renderedHeight}px`,
    maxHeight: `${availableHeight}px`,
    zIndex: props.menuZIndex,
    transformOrigin: opensUpward ? "bottom" : "top"
  };
}

async function openMenu(): Promise<void> {
  if (props.disabled || open.value || displayedOptions.value.length === 0)
    return;
  open.value = true;
  if (antigravity.value && !antigravity.value.hasModels.value) {
    void antigravity.value.load("auto");
  }
  await nextTick();
  positionMenu();
}

function closeMenu(returnFocus = false): void {
  if (!open.value) return;
  menu.value?.querySelectorAll('[aria-expanded="true"]').forEach((control) => {
    control.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
  });
  open.value = false;
  if (returnFocus) void nextTick(() => trigger.value?.focus());
}

function toggleMenu(): void {
  if (open.value) closeMenu();
  else void openMenu();
}

function handleSelectModel(modelId: string): void {
  if (
    local.value?.modelOptions.value.some((option) => option.value === modelId)
  ) {
    picker.value?.clear();
    officialPicker.value?.clear();
    local.value.select(modelId);
    return;
  }
  if (
    officialAgent.value?.modelOptions.value.some(
      ({ value }) => value === modelId
    )
  ) {
    picker.value?.clear();
    officialAgent.value.select(modelId);
    return;
  }
  if (
    antigravity.value?.modelOptions.value.some(({ value }) => value === modelId)
  ) {
    officialPicker.value?.clear();
    antigravity.value.select(modelId);
    return;
  }
  picker.value?.clear();
  officialPicker.value?.clear();
  emit("selectModel", modelId);
  if (shouldCloseOnModelSelect.value) {
    closeMenu(true);
  }
}

function handleSelectExternalThinking(level: string): void {
  if (localSelection.value) return local.value?.selectThought(level);
  if (officialAgentSelection.value && officialAgent.value) {
    officialAgent.value.selectThought(level);
    return;
  }
  antigravity.value?.selectThought(level);
}

function handleTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }
  if (["Enter", " ", "ArrowDown"].includes(event.key)) {
    event.preventDefault();
    if (!open.value) void openMenu();
  }
}

function handleMenuKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  event.stopPropagation();
  closeMenu(true);
}

function handleDocumentPointerdown(event: PointerEvent): void {
  const target = event.target;
  if (
    target instanceof Node &&
    !isTargetInPanel(target, trigger.value, menu.value)
  ) {
    closeMenu();
  }
}

function handleViewportChange(event: Event): void {
  if (
    event.target instanceof Node &&
    isTargetInPanel(event.target, trigger.value, menu.value)
  ) {
    return;
  }
  if (open.value) positionMenu();
}

watch(
  () =>
    [
      props.disabled,
      displayedOptions.value.length,
      props.showsTemperature,
      hasRightPane.value
    ] as const,
  ([disabled, modelCount]) => {
    if (disabled || modelCount === 0) closeMenu();
    else if (open.value) void nextTick(positionMenu);
  }
);

onMounted(() => {
  document.addEventListener("pointerdown", handleDocumentPointerdown);
  window.addEventListener("resize", handleViewportChange);
  document.addEventListener("scroll", handleViewportChange, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleDocumentPointerdown);
  window.removeEventListener("resize", handleViewportChange);
  document.removeEventListener("scroll", handleViewportChange, true);
});

defineExpose({ openMenu, closeMenu, trigger, open });
</script>

<template>
  <span
    class="conversation-model-config"
    :class="[`is-${variant}`, { 'is-open': open, 'is-disabled': disabled }]"
  >
    <button
      ref="trigger"
      class="conversation-model-config-trigger"
      type="button"
      aria-haspopup="dialog"
      :aria-label="accessibleLabel || t('modelSettings')"
      :title="triggerTitle"
      :aria-controls="open ? menuId : undefined"
      :aria-expanded="open"
      :disabled="disabled || displayedOptions.length === 0"
      @click="toggleMenu"
      @keydown="handleTriggerKeydown"
    >
      <span class="conversation-model-config-icons">
        <AppIcon v-if="external" name="sparkles" :size="14" />
        <ModelProviderIcon
          v-else
          :group-key="selectedOption?.group?.key"
          :provider="selectedProvider"
          :model-id="selectedModelAttr"
          :label="selectedOption?.label"
          :size="14"
        />
        <AppIcon
          v-if="!external && webSearchEnabled && !hidesWebSearch"
          class="conversation-model-config-network-indicator"
          name="globe"
          :size="11"
        />
        <AppIcon
          v-if="teamModeActive"
          class="conversation-model-config-status-indicator"
          name="brain"
          :size="11"
        />
        <AppIcon
          v-if="approvalModeIcon === 'user'"
          class="conversation-model-config-status-indicator"
          name="user"
          :size="11"
        />
      </span>
      <span
        class="conversation-model-config-label"
        :class="{ 'is-placeholder': !selectedOption && !external }"
        >{{ selectedModelLabel }}</span
      >
      <span
        v-if="activeParameterLabel"
        class="conversation-model-config-summary"
      >
        · {{ activeParameterLabel }}
      </span>
      <AppIcon
        class="conversation-model-config-chevron"
        name="chevron"
        :size="variant === 'field' ? 13 : 11"
      />
    </button>

    <Teleport to="body">
      <Transition name="conversation-model-config-menu">
        <section
          v-if="open"
          :id="menuId"
          ref="menu"
          class="conversation-model-config-menu"
          :style="menuStyle"
          role="dialog"
          :aria-label="accessibleLabel || t('modelSettings')"
          @keydown="handleMenuKeydown"
        >
          <ModelPickerPanel
            :active="open"
            :selected-model-id="displayedModelId"
            :model-options="displayedOptions"
            :thinking-level="thinkingLevel"
            :external-thinking="activeExternalThinking"
            :thinking-options="thinkingOptions"
            :temperature="temperature"
            :temperature-options="temperatureOptions"
            :shows-temperature="!activeExternal && showsTemperature"
            :web-search-enabled="webSearchEnabled"
            :web-search-available="webSearchAvailable"
            :web-search-disabled-reason="webSearchDisabledReason"
            :hides-web-search="
              activeExternal || selectedSiteAgent || hidesWebSearch
            "
            :responding="responding"
            :placeholder="placeholder"
            @select-model="handleSelectModel"
            @select-thinking="emit('selectThinking', $event)"
            @select-external-thinking="handleSelectExternalThinking"
            @select-temperature="emit('selectTemperature', $event)"
            @toggle-web-search="emit('toggleWebSearch', $event)"
          >
            <template v-if="slots.footer" #footer>
              <slot name="footer" />
            </template>
          </ModelPickerPanel>
        </section>
      </Transition>
    </Teleport>
  </span>
</template>

<style scoped src="../styles/conversation-model-config-select.css"></style>

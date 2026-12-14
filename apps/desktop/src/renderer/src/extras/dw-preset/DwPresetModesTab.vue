<script setup lang="ts">
import {
  DW_PRESET_FIXED_MAX_CHARACTERS,
  DW_PRESET_LIMITS,
  DW_PRESET_WORLD_INPUTS,
  type DwPreset,
  type DwPresetMode
} from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import { locale } from "../../i18n";
import { uiConfirm } from "../../ui-confirm";
import {
  addMode,
  canAddMode,
  countLabel,
  removeMode,
  setModeSelection,
  toggleRequiredInput,
  updateMode,
  eventValue
} from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";
import { modeFixedCount } from "./dwPresetTestRun";

const props = defineProps<{ preset: DwPreset }>();
const emit = defineEmits<{
  change: [preset: DwPreset];
  editVariant: [groupId: string, variantId: string | null];
}>();

/** More versions than this read better as a dropdown than as chips. */
const CHIP_LIMIT = 4;
const NONE = "";

const inputLabels = {
  rules: "inputRules",
  characters: "inputCharacters",
  entries: "inputEntries",
  state: "inputState",
  previous: "inputPrevious"
} as const;
const selectedModeId = ref(props.preset.modes[0]?.id ?? "");
const mode = computed(
  () =>
    props.preset.modes.find(({ id }) => id === selectedModeId.value) ??
    props.preset.modes[0] ??
    null
);
function chosenIn(target: DwPresetMode): number {
  return props.preset.groups.filter((group) => target.selection[group.id])
    .length;
}
const chosenCount = computed(() => (mode.value ? chosenIn(mode.value) : 0));

watch(
  () => props.preset.id,
  () => {
    selectedModeId.value = props.preset.modes[0]?.id ?? "";
  }
);

function createMode(): void {
  const created = addMode(props.preset, t("newModeName"));
  emit("change", created.preset);
  selectedModeId.value = created.id;
}

function versionOptions(groupId: string) {
  const group = props.preset.groups.find(({ id }) => id === groupId);
  return [
    { value: NONE, label: t("selectNone") },
    ...(group?.variants ?? []).map(({ id, name }) => ({
      value: id,
      label: name
    }))
  ];
}

function choose(groupId: string, variantId: string | null): void {
  if (!mode.value) return;
  emit(
    "change",
    setModeSelection(props.preset, mode.value.id, groupId, variantId || null)
  );
}

function chosenPreview(groupId: string): string {
  const id = mode.value?.selection[groupId];
  const variant = props.preset.groups
    .find((group) => group.id === groupId)
    ?.variants.find((entry) => entry.id === id);
  return variant?.content.split("\n").find((line) => line.trim()) ?? "";
}

const fixedLabels = computed(() =>
  Object.fromEntries(
    props.preset.modes.map((mode) => {
      const count = modeFixedCount(props.preset, mode.id, locale.value);
      return [
        mode.id,
        count.ok
          ? {
              over: false,
              text: t("fixedCount", {
                count: count.characters.toLocaleString("en-US"),
                max: DW_PRESET_FIXED_MAX_CHARACTERS.toLocaleString("en-US")
              }),
              short: t("modeListMeta", {
                count: count.characters.toLocaleString("en-US"),
                selected: chosenIn(mode),
                total: props.preset.groups.length
              })
            }
          : { over: true, text: count.message, short: count.message }
      ];
    })
  )
);

async function deleteMode(mode: DwPresetMode): Promise<void> {
  const confirmed = await uiConfirm({
    message: t("deleteModeConfirm", { name: mode.name }),
    confirmLabel: t("delete"),
    danger: true
  });
  if (confirmed) emit("change", removeMode(props.preset, mode.id));
}
</script>

<template>
  <div class="dw-split">
    <nav class="dw-split-nav" :aria-label="t('modesTitle')">
      <header class="dw-nav-head">
        <h3>{{ t("modesTitle") }}</h3>
        <span class="dw-count">{{
          t("modeCount", {
            count: preset.modes.length,
            max: DW_PRESET_LIMITS.modes
          })
        }}</span>
        <button
          type="button"
          class="dw-button"
          :disabled="!canAddMode(preset)"
          :title="t('addMode')"
          @click="createMode"
        >
          <AppIcon name="plus" :size="14" />{{ t("addModeShort") }}
        </button>
      </header>
      <p class="dw-nav-hint">{{ t("modesHint") }}</p>
      <ul class="dw-mode-list">
        <li v-for="item in preset.modes" :key="item.id">
          <button
            type="button"
            class="dw-mode-item"
            :class="{ 'is-selected': item.id === mode?.id }"
            :aria-current="item.id === mode?.id ? 'true' : undefined"
            :title="fixedLabels[item.id]?.text"
            @click="selectedModeId = item.id"
          >
            <strong>{{ item.name }}</strong>
            <span
              class="dw-fixed-count"
              :class="{ 'is-over': fixedLabels[item.id]?.over }"
              >{{ fixedLabels[item.id]?.short }}</span
            >
          </button>
        </li>
      </ul>
    </nav>

    <section v-if="mode" class="dw-split-main">
      <div class="dw-context-bar">
        <input
          class="dw-title-input"
          type="text"
          :value="mode.name"
          :aria-label="t('modeName')"
          :title="t('modeName')"
          @input="
            emit(
              'change',
              updateMode(preset, mode.id, { name: eventValue($event) })
            )
          "
        />
        <span
          v-if="fixedLabels[mode.id]"
          class="dw-count dw-fixed-count dw-nowrap"
          :class="{ 'is-over': fixedLabels[mode.id]!.over }"
          >{{ fixedLabels[mode.id]!.text }}</span
        >
        <span class="dw-row-actions">
          <button
            type="button"
            class="dw-icon-button is-danger"
            :disabled="preset.modes.length <= 1"
            :aria-label="t('deleteMode', { name: mode.name })"
            :title="t('deleteMode', { name: mode.name })"
            @click="deleteMode(mode)"
          >
            <AppIcon name="trash" :size="14" />
          </button>
        </span>
      </div>

      <label class="dw-field">
        <span class="dw-label">
          {{ t("modeInstruction") }}
          <span class="dw-count">{{ countLabel(mode.instruction) }}</span>
        </span>
        <textarea
          class="dw-textarea dw-autosize"
          :value="mode.instruction"
          :placeholder="t('modeInstructionHint')"
          @input="
            emit(
              'change',
              updateMode(preset, mode.id, { instruction: eventValue($event) })
            )
          "
        />
      </label>

      <div class="dw-field" role="group" :aria-label="t('requiredInputs')">
        <span class="dw-label dw-label-start">
          {{ t("requiredInputs") }}
          <span class="dw-count">{{ t("requiredInputsHint") }}</span>
        </span>
        <div class="dw-chips">
          <label
            v-for="input in DW_PRESET_WORLD_INPUTS"
            :key="input"
            class="dw-check-chip"
            :class="{ 'is-checked': mode.requiredInputs.includes(input) }"
          >
            <input
              type="checkbox"
              :checked="mode.requiredInputs.includes(input)"
              @change="
                emit('change', toggleRequiredInput(preset, mode.id, input))
              "
            />
            <span class="dw-checkbox" aria-hidden="true">
              <AppIcon name="check" :size="11" />
            </span>
            {{ t(inputLabels[input]) }}
          </label>
        </div>
      </div>

      <section class="dw-pick">
        <header class="dw-pick-head">
          <h4>{{ t("versionSelection") }}</h4>
          <span class="dw-count">{{
            t("selectionCount", {
              selected: chosenCount,
              total: preset.groups.length
            })
          }}</span>
        </header>
        <p v-if="!preset.groups.length" class="dw-pick-empty dw-muted">
          {{ t("noGroups") }}
        </p>
        <div
          v-for="(group, index) in preset.groups"
          :key="group.id"
          class="dw-pick-row"
          :class="{ 'is-empty': !group.variants.length }"
          :role="
            !group.variants.length
              ? undefined
              : group.variants.length <= CHIP_LIMIT
                ? 'radiogroup'
                : 'group'
          "
          :aria-label="t('groupVersionLabel', { group: group.name })"
        >
          <span class="dw-pick-name" :title="group.name">
            <span class="dw-tree-index">{{ index + 1 }}</span>
            <span class="dw-pick-name-text">{{ group.name }}</span>
          </span>
          <div class="dw-pick-body">
            <div
              v-if="
                group.variants.length && group.variants.length <= CHIP_LIMIT
              "
              class="dw-version-chips"
            >
              <label
                v-for="variant in group.variants"
                :key="variant.id"
                class="dw-version-chip"
                :class="{
                  'is-checked': mode.selection[group.id] === variant.id
                }"
                :title="variant.name"
              >
                <input
                  type="radio"
                  :name="`${mode.id}-${group.id}`"
                  :checked="mode.selection[group.id] === variant.id"
                  @change="choose(group.id, variant.id)"
                />
                <span class="dw-radio-dot" aria-hidden="true" />
                <span class="dw-chip-text">{{ variant.name }}</span>
              </label>
              <label
                class="dw-version-chip is-none"
                :class="{ 'is-checked': !mode.selection[group.id] }"
              >
                <input
                  type="radio"
                  :name="`${mode.id}-${group.id}`"
                  :checked="!mode.selection[group.id]"
                  @change="choose(group.id, null)"
                />
                {{ t("selectNone") }}
              </label>
            </div>
            <PopupSelect
              v-else-if="group.variants.length"
              class="dw-version-select"
              :model-value="mode.selection[group.id] ?? NONE"
              :options="versionOptions(group.id)"
              :accessible-label="t('groupVersionLabel', { group: group.name })"
              @update:model-value="choose(group.id, String($event))"
            />
            <p class="dw-pick-summary">
              <span v-if="!group.variants.length" class="dw-pick-preview">{{
                t("groupEmpty")
              }}</span>
              <span
                v-else-if="!mode.selection[group.id]"
                class="dw-pick-preview"
                >{{ t("noneSummary") }}</span
              >
              <span
                v-else
                class="dw-pick-preview"
                :title="chosenPreview(group.id)"
                >{{ chosenPreview(group.id) || t("previewEmpty") }}</span
              >
              <button
                v-if="!group.variants.length"
                type="button"
                class="dw-link-button"
                @click="emit('editVariant', group.id, null)"
              >
                {{ t("goAddVariant") }} ↗
              </button>
              <button
                v-else-if="mode.selection[group.id]"
                type="button"
                class="dw-link-button"
                @click="
                  emit('editVariant', group.id, mode.selection[group.id]!)
                "
              >
                {{ t("editVariant") }} ↗
              </button>
            </p>
          </div>
        </div>
      </section>
    </section>
  </div>
</template>

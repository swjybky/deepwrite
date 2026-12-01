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
const emit = defineEmits<{ change: [preset: DwPreset] }>();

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
const chosenCount = computed(() =>
  mode.value
    ? props.preset.groups.filter((group) => mode.value!.selection[group.id])
        .length
    : 0
);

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
              })
            }
          : { over: true, text: count.message }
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
          class="dw-small-button"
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
            @click="selectedModeId = item.id"
          >
            <strong>{{ item.name }}</strong>
            <span
              class="dw-fixed-count"
              :class="{ 'is-over': fixedLabels[item.id]?.over }"
              >{{ fixedLabels[item.id]?.text }}</span
            >
          </button>
        </li>
      </ul>
    </nav>

    <section v-if="mode" class="dw-split-main">
      <div class="dw-detail-head">
        <label class="dw-field dw-detail-name">
          <span class="dw-label">
            {{ t("modeName") }}
            <span
              v-if="fixedLabels[mode.id]"
              class="dw-count dw-fixed-count"
              :class="{ 'is-over': fixedLabels[mode.id]!.over }"
              >{{ fixedLabels[mode.id]!.text }}</span
            >
          </span>
          <input
            class="dw-input"
            type="text"
            :value="mode.name"
            @input="
              emit(
                'change',
                updateMode(preset, mode.id, {
                  name: eventValue($event)
                })
              )
            "
          />
        </label>
        <span class="dw-row-actions">
          <button
            type="button"
            class="dw-square-button is-danger"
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
          class="dw-textarea"
          :value="mode.instruction"
          :placeholder="t('modeInstructionHint')"
          @input="
            emit(
              'change',
              updateMode(preset, mode.id, {
                instruction: eventValue($event)
              })
            )
          "
        />
      </label>

      <fieldset class="dw-field dw-inputs">
        <legend class="dw-label">
          {{ t("requiredInputs") }}
          <span class="dw-count">{{ t("requiredInputsHint") }}</span>
        </legend>
        <label
          v-for="input in DW_PRESET_WORLD_INPUTS"
          :key="input"
          class="dw-check-pill"
          :class="{ 'is-checked': mode.requiredInputs.includes(input) }"
        >
          <input
            type="checkbox"
            :checked="mode.requiredInputs.includes(input)"
            @change="
              emit('change', toggleRequiredInput(preset, mode.id, input))
            "
          />
          {{ t(inputLabels[input]) }}
        </label>
      </fieldset>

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
        <fieldset
          v-for="(group, index) in preset.groups"
          :key="group.id"
          class="dw-pick-row"
        >
          <legend class="dw-pick-name">
            <span class="dw-tree-index">{{ index + 1 }}</span
            >{{ group.name }}
          </legend>
          <div class="dw-pick-body">
            <div class="dw-radio-pills">
              <label
                class="dw-radio-pill is-none"
                :class="{ 'is-checked': !mode.selection[group.id] }"
              >
                <input
                  type="radio"
                  :name="`${mode.id}-${group.id}`"
                  :checked="!mode.selection[group.id]"
                  @change="
                    emit(
                      'change',
                      setModeSelection(preset, mode.id, group.id, null)
                    )
                  "
                />
                {{ t("selectNone") }}
              </label>
              <label
                v-for="variant in group.variants"
                :key="variant.id"
                class="dw-radio-pill"
                :class="{
                  'is-checked': mode.selection[group.id] === variant.id
                }"
              >
                <input
                  type="radio"
                  :name="`${mode.id}-${group.id}`"
                  :checked="mode.selection[group.id] === variant.id"
                  @change="
                    emit(
                      'change',
                      setModeSelection(preset, mode.id, group.id, variant.id)
                    )
                  "
                />
                {{ variant.name }}
              </label>
            </div>
            <p
              v-if="chosenPreview(group.id)"
              class="dw-pick-preview"
              :title="chosenPreview(group.id)"
            >
              {{ chosenPreview(group.id) }}
            </p>
          </div>
        </fieldset>
      </section>
    </section>
  </div>
</template>

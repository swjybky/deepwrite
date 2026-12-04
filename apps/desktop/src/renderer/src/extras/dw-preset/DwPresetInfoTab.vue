<script setup lang="ts">
import { DW_PRESET_LIMITS, type DwPreset } from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import { eventValue } from "./dwPresetDraft";
import { copyText, dwPresetT as t } from "./dwPresetLabels";

const props = defineProps<{ preset: DwPreset; busy: boolean }>();
const emit = defineEmits<{
  change: [preset: DwPreset];
  duplicate: [];
  export: [];
  remove: [];
}>();
const limits = DW_PRESET_LIMITS;

const stats = computed(() => [
  { label: t("statGroups"), value: props.preset.groups.length },
  {
    label: t("statVariants"),
    value: props.preset.groups.reduce(
      (sum, group) => sum + group.variants.length,
      0
    )
  },
  { label: t("statModes"), value: props.preset.modes.length },
  { label: t("statSamples"), value: props.preset.samples.length }
]);
const fileName = computed(() => `presets/${props.preset.id}.json`);
</script>

<template>
  <div class="dw-info">
    <section class="dw-card">
      <h3 class="dw-card-title">{{ t("infoBasics") }}</h3>
      <label class="dw-field">
        <span class="dw-label">{{ t("presetName") }}</span>
        <input
          class="dw-input"
          type="text"
          :value="preset.name"
          :maxlength="limits.nameCharacters"
          @input="emit('change', { ...props.preset, name: eventValue($event) })"
        />
      </label>
      <label class="dw-field">
        <span class="dw-label">
          {{ t("presetDescription") }}
          <span class="dw-count">
            {{ preset.description.length }} / {{ limits.descriptionCharacters }}
          </span>
        </span>
        <textarea
          class="dw-textarea dw-autosize"
          :value="preset.description"
          :maxlength="limits.descriptionCharacters"
          :placeholder="t('newPresetDescriptionHint')"
          @input="
            emit('change', { ...props.preset, description: eventValue($event) })
          "
        />
      </label>
    </section>

    <section class="dw-card">
      <h3 class="dw-card-title">{{ t("infoOverview") }}</h3>
      <dl class="dw-facts">
        <dt>{{ t("presetId") }}</dt>
        <dd>
          <code>{{ preset.id }}</code>
          <button
            type="button"
            class="dw-icon-button"
            :aria-label="t('copyId')"
            :title="t('copyId')"
            @click="copyText(preset.id)"
          >
            <AppIcon name="copy" :size="14" />
          </button>
        </dd>
        <dt>{{ t("presetVersion") }}</dt>
        <dd>
          <code>v{{ preset.version }}</code>
          <small class="dw-muted">{{ t("presetVersionHint") }}</small>
        </dd>
        <dt>{{ t("infoFile") }}</dt>
        <dd>
          <code :title="fileName">{{ fileName }}</code>
          <small class="dw-muted">{{ t("infoFileHint") }}</small>
        </dd>
      </dl>
      <ul class="dw-stats">
        <li v-for="stat in stats" :key="stat.label">
          <strong>{{ stat.value }}</strong>
          <span>{{ stat.label }}</span>
        </li>
      </ul>
      <div class="dw-card-actions" :aria-label="t('infoActions')" role="group">
        <button
          type="button"
          class="dw-button"
          :disabled="busy"
          @click="emit('duplicate')"
        >
          <AppIcon name="copy" :size="14" />{{ t("duplicate") }}
        </button>
        <button
          type="button"
          class="dw-button"
          :disabled="busy"
          @click="emit('export')"
        >
          <AppIcon name="external" :size="14" />{{ t("export") }}
        </button>
        <button
          type="button"
          class="dw-button is-danger"
          :disabled="busy"
          @click="emit('remove')"
        >
          <AppIcon name="trash" :size="14" />{{ t("delete") }}
        </button>
      </div>
    </section>
  </div>
</template>

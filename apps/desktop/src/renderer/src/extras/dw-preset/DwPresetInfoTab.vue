<script setup lang="ts">
import { DW_PRESET_LIMITS, type DwPreset } from "@deepwrite/contracts/renderer";
import { eventValue } from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";

const props = defineProps<{ preset: DwPreset }>();
const emit = defineEmits<{ change: [preset: DwPreset] }>();
const limits = DW_PRESET_LIMITS;
</script>

<template>
  <div class="dw-stack">
    <label class="dw-field">
      <span class="dw-label">{{ t("presetName") }}</span>
      <input
        class="dw-input"
        type="text"
        :value="preset.name"
        :maxlength="limits.nameCharacters"
        @input="
          emit('change', {
            ...props.preset,
            name: eventValue($event)
          })
        "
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
        class="dw-textarea"
        :value="preset.description"
        :maxlength="limits.descriptionCharacters"
        @input="
          emit('change', {
            ...props.preset,
            description: eventValue($event)
          })
        "
      />
    </label>
    <div class="dw-field">
      <span class="dw-label">{{ t("presetId") }}</span>
      <code class="dw-readonly">{{ preset.id }}</code>
    </div>
    <div class="dw-field">
      <span class="dw-label">{{ t("presetVersion") }}</span>
      <code class="dw-readonly">v{{ preset.version }}</code>
      <small class="dw-muted">{{ t("presetVersionHint") }}</small>
    </div>
  </div>
</template>

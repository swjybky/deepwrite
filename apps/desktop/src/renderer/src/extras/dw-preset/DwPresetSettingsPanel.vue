<script setup lang="ts">
import { computed } from "vue";
import AgentTeamSwitch from "../../components/AgentTeamSwitch.vue";
import { useSettingsStore } from "../../stores/settingsStore";
import { dwPresetT as t } from "./dwPresetLabels";

const emit = defineEmits<{
  updateEnabled: [value: boolean];
  openWorkbench: [];
}>();
const settings = useSettingsStore();
const enabled = computed(() => settings.generalSettings.experimentalDwPreset);
</script>

<template>
  <div class="dw-preset-settings">
    <p class="dw-preset-settings-intro">{{ t("settingsIntro") }}</p>
    <section class="settings-group">
      <h2 class="settings-group-title">{{ t("enable") }}</h2>
      <div class="settings-card">
        <label class="settings-item">
          <span class="settings-item-text">
            <strong>{{ t("enableLabel") }}</strong>
            <small>{{ t("enableHint") }}</small>
          </span>
          <AgentTeamSwitch
            :model-value="enabled"
            :disabled="!settings.generalSettingsLoaded"
            :label="t('enableLabel')"
            @update:model-value="emit('updateEnabled', $event)"
          />
        </label>
        <div v-if="enabled" class="settings-item">
          <span class="settings-item-text">
            <strong>{{ t("title") }}</strong>
            <small>{{ t("description") }}</small>
          </span>
          <button
            type="button"
            class="dialog-secondary-button"
            @click="emit('openWorkbench')"
          >
            {{ t("openWorkbench") }}
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped src="../../components/settings-page.css"></style>
<style scoped>
.dw-preset-settings-intro {
  max-width: 760px;
  margin: 0 0 36px;
  color: var(--text-secondary);
}
</style>

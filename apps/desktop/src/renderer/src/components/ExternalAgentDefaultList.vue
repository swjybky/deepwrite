<script setup lang="ts">
import { computed } from "vue";
import type { ExternalAgentSelection } from "@deepwrite/contracts/renderer";
import { localAgentT } from "../composables/useLocalAgentSetup";
import { useSettingsStore } from "../stores/settingsStore";
import { antigravitySettingsT as t } from "./antigravitySettingsLabels";
import ModelSettingsPager from "./ModelSettingsPager.vue";

const props = defineProps<{
  provider: ExternalAgentSelection["provider"];
  models: readonly { id: string; name: string }[];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  update: [selection: ExternalAgentSelection | null];
}>();
const settings = useSettingsStore();
const defaultModel = computed(() => {
  const selection = settings.generalSettings.defaultExternalAgent;
  return selection?.provider === props.provider ? selection.model : undefined;
});
// A default the provider stopped listing stays visible so it can be removed.
const missingDefault = computed(() =>
  props.models.length &&
  defaultModel.value &&
  !props.models.some(({ id }) => id === defaultModel.value)
    ? defaultModel.value
    : undefined
);
</script>

<template>
  <div
    v-if="missingDefault"
    class="settings-item antigravity-row"
    role="group"
    :aria-label="missingDefault"
  >
    <div class="settings-item-text">
      <strong
        >{{ missingDefault }}
        <span class="account-badge">{{ t("newBookDefault") }}</span></strong
      >
      <small>{{ localAgentT("modelUnavailable") }}</small>
    </div>
    <button
      type="button"
      class="dialog-secondary-button"
      :disabled="disabled"
      @click="emit('update', null)"
    >
      {{ t("clearNewBookDefault") }}
    </button>
  </div>
  <ModelSettingsPager v-slot="{ visible }" :items="models">
    <div
      v-for="model in visible"
      :key="model.id"
      class="settings-item antigravity-row"
      role="group"
      :aria-label="model.name"
    >
      <div class="settings-item-text">
        <strong
          >{{ model.name }}
          <span v-if="model.id === defaultModel" class="account-badge">{{
            t("newBookDefault")
          }}</span></strong
        >
      </div>
      <button
        type="button"
        class="dialog-secondary-button"
        :disabled="disabled"
        @click="
          emit(
            'update',
            model.id === defaultModel ? null : { provider, model: model.id }
          )
        "
      >
        {{
          t(
            model.id === defaultModel
              ? "clearNewBookDefault"
              : "setNewBookDefault"
          )
        }}
      </button>
    </div>
  </ModelSettingsPager>
</template>

<style scoped src="./settings-page.css"></style>
<style scoped src="./local-agent-settings.css"></style>

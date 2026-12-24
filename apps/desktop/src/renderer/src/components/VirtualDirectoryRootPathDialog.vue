<script setup lang="ts">
import { ref, watch } from "vue";
import { formatError } from "../i18n/errors";
import { deepwriteApi } from "../api/deepwrite";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import { vdirT as t } from "./virtualDirectoryLabels";
import {
  overview,
  chooseRootPath,
  directoryBusy
} from "../stores/virtualDirectoryStore";
const props = defineProps<{
  initialError?: string;
  enableAfterSave?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const path = ref(overview.value?.rootPath ?? "");
const error = ref(props.initialError ?? "");
watch(path, () => {
  error.value = "";
});
async function browse() {
  path.value = (await chooseRootPath()) ?? path.value;
}
async function submit() {
  const value = path.value.trim();
  const bridge = deepwriteApi()?.virtualDirectory;
  if (!value || !bridge) return;
  error.value = "";
  directoryBusy.value = true;
  try {
    overview.value = await bridge.setRootPath(value);
    if (props.enableAfterSave && !overview.value.enabled) {
      overview.value = await bridge.setEnabled(true);
    }
    emit("close");
  } catch (cause) {
    error.value = formatError(cause, t("failed"));
  } finally {
    directoryBusy.value = false;
  }
}
</script>

<template>
  <VirtualDirectoryDialog :title="t('change')" @close="emit('close')">
    <div class="path">
      <input
        v-model="path"
        :aria-label="t('rootPath')"
        @keydown.enter.prevent="submit"
      />
      <button type="button" class="dialog-secondary-button" @click="browse">
        {{ t("browse") }}
      </button>
    </div>
    <small>{{ t("rootHint") }}</small>
    <div v-if="error" class="field-error" role="alert">{{ error }}</div>
    <template #actions>
      <button
        class="dialog-secondary-button"
        type="button"
        @click="emit('close')"
      >
        {{ t("cancel") }}
      </button>

      <button
        class="dialog-primary-button"
        type="button"
        :disabled="directoryBusy || !path.trim()"
        @click="submit"
      >
        {{ props.enableAfterSave ? t("saveAndEnable") : t("save") }}
      </button>
    </template>
  </VirtualDirectoryDialog>
</template>
<style scoped>
.path {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.path input {
  min-width: 0;
  flex: 1;
  padding: 8px;
  background: var(--surface-main);
  border: 1px solid var(--theme-line);
  border-radius: 7px;
  color: var(--text-primary);
}
small {
  color: var(--text-secondary);
}
.field-error {
  margin-top: 8px;
  color: var(--danger);
  font-size: 0.821429rem;
}
</style>

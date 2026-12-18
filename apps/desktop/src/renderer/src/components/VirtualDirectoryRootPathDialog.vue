<script setup lang="ts">
import { ref } from "vue";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import { vdirT as t } from "./virtualDirectoryLabels";
import {
  overview,
  setRootPath,
  chooseRootPath,
  directoryBusy
} from "../stores/virtualDirectoryStore";
const emit = defineEmits<{ close: [] }>();
const path = ref(overview.value?.rootPath ?? "");
async function browse() {
  path.value = (await chooseRootPath()) ?? path.value;
}
async function submit() {
  if (await setRootPath(path.value)) emit("close");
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
        {{ t("save") }}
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
</style>

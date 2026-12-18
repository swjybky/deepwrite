<script setup lang="ts">
import type { VirtualDirectoryConflict } from "@deepwrite/contracts";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import { vdirT as t } from "./virtualDirectoryLabels";
import {
  resolveConflict,
  directoryBusy
} from "../stores/virtualDirectoryStore";
const props = defineProps<{ conflict: VirtualDirectoryConflict }>();
const emit = defineEmits<{ close: [] }>();
async function resolve(choice: "use-local" | "keep-truth") {
  if (await resolveConflict(props.conflict, choice)) emit("close");
}
</script>

<template>
  <VirtualDirectoryDialog
    wide
    :title="t('resolve')"
    :path="conflict.relPath"
    @close="emit('close')"
  >
    <div class="conflict-grid">
      <div class="conflict-box">
        <div class="conflict-box-head">{{ t("local") }}</div>
        <pre>{{ conflict.localText }}</pre>
      </div>
      <div class="conflict-box">
        <div class="conflict-box-head">{{ t("truth") }}</div>
        <pre>{{ conflict.truthText }}</pre>
      </div>
    </div>
    <template #actions>
      <button
        type="button"
        class="dialog-secondary-button"
        @click="emit('close')"
      >
        {{ t("later") }}
      </button>

      <button
        type="button"
        class="dialog-secondary-button"
        :disabled="directoryBusy"
        @click="resolve('keep-truth')"
      >
        {{ t("keep") }}
      </button>

      <button
        v-if="!conflict.assetKey"
        type="button"
        class="dialog-primary-button"
        :disabled="directoryBusy"
        @click="resolve('use-local')"
      >
        {{ t("use") }}
      </button>
    </template>
  </VirtualDirectoryDialog>
</template>
<style scoped src="./virtual-directory.css"></style>

<script setup lang="ts">
import type {
  DwPresetInvalidFile,
  DwPresetTrashItem
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { locale } from "../../i18n";
import DwPresetDialog from "./DwPresetDialog.vue";
import { dwPresetT as t } from "./dwPresetLabels";

defineProps<{
  trash: readonly DwPresetTrashItem[];
  invalid: readonly DwPresetInvalidFile[];
  busy: boolean;
}>();
const emit = defineEmits<{ close: []; restore: [item: DwPresetTrashItem] }>();

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(locale.value, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}
</script>

<template>
  <DwPresetDialog :title="t('trashTitle')" :width="520" @close="emit('close')">
    <section class="dw-dialog-section">
      <h3>{{ t("recentlyDeleted", { count: trash.length }) }}</h3>
      <p v-if="!trash.length" class="dw-dialog-empty">
        {{ t("trashEmpty") }}
      </p>
      <ul v-else class="dw-dialog-list">
        <li v-for="item in trash" :key="item.fileName">
          <AppIcon name="file" :size="16" />
          <span class="dw-dialog-item-text">
            <strong :title="item.name">{{ item.name }}</strong>
            <small>{{
              t("deletedAt", { time: formatTime(item.deletedAt) })
            }}</small>
          </span>
          <button
            type="button"
            class="dialog-secondary-button"
            :disabled="busy"
            @click="emit('restore', item)"
          >
            {{ t("restore") }}
          </button>
        </li>
      </ul>
    </section>
    <section v-if="invalid.length" class="dw-dialog-section">
      <h3>{{ t("invalidTitle") }}</h3>
      <p class="dw-dialog-empty">{{ t("invalidHint") }}</p>
      <ul class="dw-dialog-list">
        <li v-for="file in invalid" :key="file.fileName">
          <AppIcon name="file" :size="16" />
          <span class="dw-dialog-item-text">
            <code :title="file.fileName">{{ file.fileName }}</code>
            <small>{{ file.reason }}</small>
          </span>
        </li>
      </ul>
    </section>
  </DwPresetDialog>
</template>

<script setup lang="ts">
import type { ManualRevisionStats } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../i18n";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
defineProps<{ stats: ManualRevisionStats; busy?: boolean }>();
const emit = defineEmits<{
  save: [];
  discard: [];
  openHistory: [options: { initialTab: "records" }];
}>();
</script>
<template>
  <div class="manual-edit-bar" role="region" :aria-label="t('recording')">
    <div class="manual-edit-bar-meta">
      <span class="manual-edit-bar-status"
        ><i class="manual-edit-pulse-dot" />{{ t("recording") }}</span
      >
      <button
        v-if="stats.changeCount"
        type="button"
        class="manual-edit-bar-stats"
        :disabled="busy"
        @click="emit('save')"
      >
        {{
          t("liveStats", {
            count: stats.changeCount,
            added: stats.addedChars,
            deleted: stats.deletedChars
          })
        }}
      </button>
      <span v-else class="manual-edit-bar-waiting">{{ t("waiting") }}</span>
    </div>
    <div class="manual-edit-bar-actions">
      <button
        type="button"
        class="manual-bar-btn"
        @click="emit('openHistory', { initialTab: 'records' })"
      >
        {{ t("history") }}
      </button>
      <button
        type="button"
        class="manual-bar-btn"
        :disabled="busy"
        @click="emit('discard')"
      >
        {{ t("discard") }}
      </button>
      <button
        type="button"
        class="manual-bar-btn is-primary"
        :disabled="busy || !stats.changeCount"
        :title="!stats.changeCount ? t('noChanges') : undefined"
        @click="emit('save')"
      >
        {{ t("saveRecord") }}
      </button>
    </div>
  </div>
</template>

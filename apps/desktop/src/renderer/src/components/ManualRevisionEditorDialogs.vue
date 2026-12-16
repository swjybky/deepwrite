<script setup lang="ts">
import type { useManualRevisionSession } from "../composables/useManualRevisionSession";
import ManualRevisionSaveDialog from "./ManualRevisionSaveDialog.vue";
import ManualRevisionConflictDialog from "./ManualRevisionConflictDialog.vue";
defineProps<{ session: ReturnType<typeof useManualRevisionSession> }>();
</script>
<template>
  <ManualRevisionConflictDialog
    :open="!!session.conflictKind.value"
    :kind="session.conflictKind.value"
    :can-save="!!session.liveStats.value.changeCount"
    @resolve="session.resolveConflict"
  />
  <ManualRevisionSaveDialog
    v-if="session.review.value"
    open
    :document-title="session.review.value.documentTitle"
    :changes="session.review.value.changes"
    :busy="session.busy.value"
    @close="session.cancelSaveReview"
    @confirm="session.confirmSave"
  />
</template>

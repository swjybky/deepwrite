<script setup lang="ts">
import { computed } from "vue";
import type { ManualRevisionUiBridge } from "../composables/manualRevisionUiBridge";
import { useManualRevisionSession } from "../composables/useManualRevisionSession";
import { deepwriteApi } from "../api/deepwrite";
import ManualRevisionHistoryDialog from "./ManualRevisionHistoryDialog.vue";
const props = defineProps<{ bridge: ManualRevisionUiBridge }>();
const history = props.bridge.history;
const editorSession = computed(
  () => history.value && props.bridge.sessionFor(history.value)
);
// Accepted cards remain usable with a collapsed editor or a read-only selection.
const fallback = useManualRevisionSession({
  bookOnly: true,
  workspace: () => (editorSession.value ? null : history.value?.workspace),
  bookId: () => history.value?.bookId,
  target: () => null,
  documentTitle: () => "",
  documentPath: () => [],
  currentText: () => "",
  isComposing: () => false,
  supported: () => false,
  api: deepwriteApi
});
const session = computed(() => editorSession.value ?? fallback);
</script>
<template>
  <ManualRevisionHistoryDialog
    v-if="history"
    open
    :initial-tab="history.initialTab"
    :initial-record-id="history.initialRecordId ?? null"
    :current-target-key="session.targetKey.value"
    :records="session.records.value"
    :experience="session.experienceDoc.value"
    :load-record="session.loadRecord"
    :update-record-meta="session.updateRecordMeta"
    :delete-record="session.deleteRecord"
    :save-experience="session.saveExperience"
    @close="history = null"
    @fill-chat="bridge.send($event, false)"
    @distill-experience="bridge.send($event, true)"
  />
</template>

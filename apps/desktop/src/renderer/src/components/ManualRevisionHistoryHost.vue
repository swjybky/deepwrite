<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import {
  useManualRevisionBookSession,
  type ManualRevisionUiBridge
} from "../composables/manualRevisionUiBridge";

const ManualRevisionHistoryDialog = defineAsyncComponent(
  () => import("./ManualRevisionHistoryDialog.vue")
);
const props = defineProps<{ bridge: ManualRevisionUiBridge }>();
const history = props.bridge.history;
// Accepted cards remain usable with a collapsed editor or a read-only selection.
const session = useManualRevisionBookSession(props.bridge, () => history.value);
</script>
<template>
  <ManualRevisionHistoryDialog
    v-if="history"
    open
    :book="{ workspace: history.workspace, bookId: history.bookId }"
    :initial-tab="history.initialTab"
    :initial-record-id="history.initialRecordId ?? null"
    :current-target-key="session.targetKey.value"
    :records="session.records.value"
    :experience="session.experienceDoc.value"
    :load-record="session.loadRecord"
    :update-record-meta="session.updateRecordMeta"
    :delete-record="session.deleteRecord"
    :clear-data="session.clearData"
    :refresh="session.refreshBookData"
    :save-experience="session.saveExperience"
    @close="history = null"
    @fill-chat="bridge.send(history, $event, false)"
    @distill-experience="bridge.send(history, $event, true)"
  />
</template>

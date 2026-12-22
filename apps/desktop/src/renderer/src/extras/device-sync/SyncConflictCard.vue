<script setup lang="ts">
import { computed } from "vue";
import { uiConfirm } from "../../ui-confirm";
import { deviceSyncT } from "./messages";
import { syncIssueText, syncIssueTitle } from "./displayText";
import type {
  SyncAdoptionSide,
  SyncIssue
} from "@deepwrite/contracts/renderer";
import SyncAdoptionButtons from "./SyncAdoptionButtons.vue";

const t = deviceSyncT;
const props = defineProps<{ issue: SyncIssue; pending: boolean }>();
const emit = defineEmits<{ resolve: [side: SyncAdoptionSide]; skip: [] }>();
/** A single item that could not be transferred; it must not leave the user without a way on. */
const failedItem = computed(
  () => props.issue.reason === "failed" && props.issue.key.includes(":")
);
async function replaceCloud() {
  const confirmed = await uiConfirm({
    message: t("replaceCloudConfirm", { title: syncIssueTitle(props.issue) }),
    confirmLabel: t("replaceCloudCopy"),
    danger: true
  });
  if (confirmed) emit("resolve", "local");
}
</script>
<template>
  <section class="sync-card">
    <h3>{{ syncIssueTitle(issue) }}</h3>
    <p>{{ syncIssueText(issue) }}</p>
    <p v-if="issue.paths.length">
      {{ t("affectedFiles", { files: issue.paths.join("、") }) }}
    </p>
    <template v-if="issue.reason === 'conflict' || issue.reason === 'delete'">
      <p
        v-if="
          issue.local &&
          issue.versions.length > 0 &&
          issue.versions.every((version) => version.item === null)
        "
      >
        {{ t("remoteDeletionHelp") }}
      </p>
      <div class="sync-actions">
        <SyncAdoptionButtons
          :title="syncIssueTitle(issue)"
          :pending="pending"
          @resolve="(side) => emit('resolve', side)"
        />
      </div>
    </template>
    <template v-else-if="failedItem">
      <p v-if="issue.remoteFault === 'damaged' && !issue.local">
        {{ t("repairFromSourceHelp") }}
      </p>
      <div class="sync-actions">
        <button
          v-if="issue.remoteFault === 'damaged' && issue.local"
          class="sync-button"
          :disabled="pending"
          @click="replaceCloud"
        >
          {{ t("replaceCloudCopy") }}
        </button>
        <button
          class="sync-button secondary"
          :disabled="pending"
          @click="emit('skip')"
        >
          {{ t("skipOnThisDevice") }}
        </button>
      </div>
    </template>
  </section>
</template>

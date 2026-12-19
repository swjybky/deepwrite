<script setup lang="ts">
import { computed, ref } from "vue";
import { emptyWorkGraphPayload } from "@deepwrite/contracts/renderer";
import { settleGraphApproval } from "../../composables/agent-conversation/graph-approval";
import { deepwriteApi } from "../../api/deepwrite";
import type { GraphApproval } from "../../types/conversation";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import {
  graphPatchAffectedIds,
  graphPatchChangeRows
} from "../../utils/workGraphView";
import AppIcon from "../AppIcon.vue";
import LongProposalChangeDetails from "../LongProposalChangeDetails.vue";
import { t } from "./messages";

const props = defineProps<{ approval: GraphApproval }>();
const store = useWorkGraphStore();
const busy = ref(false);
const failed = ref(false);

const stats = computed(() => props.approval.details.diffStats);
const additions = computed(
  () => stats.value.addedNodes + stats.value.addedEdges
);
const deletions = computed(
  () => stats.value.removedNodes + stats.value.removedEdges
);

const visualStatus = computed(() => {
  switch (props.approval.state) {
    case "saved":
      return "accepted";
    case "rejected":
      return "rejected";
    case "conflict":
      return "conflict";
    default:
      return failed.value ? "error" : "pending";
  }
});

const statusLabel = computed(() => {
  switch (props.approval.state) {
    case "saved":
      return t("accepted");
    case "rejected":
      return t("rejected");
    case "conflict":
      return t("conflict");
    default:
      return t("pendingReview");
  }
});

const footerMessage = computed(() => {
  if (props.approval.state === "saved") {
    return t("writtenToGraph", { title: props.approval.details.title });
  }
  if (props.approval.state === "rejected") {
    return t("rejectedHint");
  }
  if (props.approval.state === "conflict") {
    return t("conflictHint");
  }
  if (failed.value) {
    return t("failed");
  }
  return t("acceptHint");
});

const changeRows = computed(() => {
  const details = props.approval.details;
  const patch =
    details.kind === "work-graph-patch-proposal"
      ? details.patch
      : details.patch;
  if (!patch) return [];
  const before =
    details.beforePayload ??
    (store.activeDocument &&
    store.activeDocument.id === props.approval.graphId &&
    props.approval.state === "waiting"
      ? store.activeDocument.payload
      : emptyWorkGraphPayload(details.graphKind));
  return graphPatchChangeRows(patch, before, details.graphKind);
});

const affectedIds = computed(() => {
  const patch = props.approval.details.patch;
  return patch ? graphPatchAffectedIds(patch) : [];
});

async function decide(accept: boolean) {
  const card = props.approval;
  if (
    busy.value ||
    card.state !== "waiting" ||
    card.details.kind !== "work-graph-patch-proposal"
  )
    return;
  busy.value = true;
  failed.value = false;
  try {
    if (accept) await store.flushSave();
    const outcome = await settleGraphApproval(
      card,
      accept,
      deepwriteApi()!.workGraphs
    );
    if (outcome === "saved" && affectedIds.value.length > 0) {
      store.flashItems(affectedIds.value);
    }
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
}

function view() {
  const { details, graphId } = props.approval;
  if (!graphId) return;
  void store.openGraphWorkspace(details.book, {
    graphId,
    ...(affectedIds.value.length ? { flashIds: affectedIds.value } : {})
  });
}
</script>

<template>
  <article
    class="edit-proposal-card is-card-variant wg-proposal"
    :class="`is-${visualStatus}`"
    :aria-busy="busy"
    data-testid="graph-approval-card"
  >
    <header class="edit-proposal-header">
      <span class="edit-proposal-icon" aria-hidden="true">
        <AppIcon name="graph" :size="17" />
      </span>
      <div class="edit-proposal-heading">
        <div class="edit-proposal-title-row">
          <strong>{{ approval.details.title }}</strong>
          <span class="edit-proposal-status" :class="`is-${visualStatus}`">
            {{ statusLabel }}
          </span>
          <button
            v-if="approval.state === 'saved' && approval.graphId"
            class="approval-target-button"
            type="button"
            data-testid="graph-approval-locate"
            @click="view"
          >
            {{ t("viewInGraph") }}
          </button>
        </div>
        <p v-if="approval.details.summary" :title="approval.details.summary">
          {{ approval.details.summary }}
        </p>
      </div>
      <div
        v-if="additions + deletions > 0"
        class="edit-proposal-stats"
        :aria-label="
          t('proposalStatsAria', { added: additions, removed: deletions })
        "
      >
        <span class="is-addition">+{{ additions }}</span>
        <span class="is-deletion">−{{ deletions }}</span>
      </div>
    </header>

    <div
      v-if="changeRows.length > 0"
      class="long-change-details-wrap wg-details-wrap"
    >
      <LongProposalChangeDetails
        :rows="changeRows"
        :title="t('graphChanges')"
      />
    </div>

    <footer class="edit-proposal-footer">
      <span class="edit-proposal-message">{{ footerMessage }}</span>
      <div v-if="approval.state === 'waiting'" class="edit-proposal-actions">
        <button
          class="edit-review-button is-reject"
          type="button"
          :disabled="busy"
          data-testid="graph-approval-reject"
          @click="decide(false)"
        >
          {{ t("reject") }}
        </button>
        <button
          class="edit-review-button is-accept"
          type="button"
          :disabled="busy"
          data-testid="graph-approval-accept"
          @click="decide(true)"
        >
          {{ t(failed ? "retry" : "accept") }}
        </button>
      </div>
    </footer>
  </article>
</template>

<style scoped>
.wg-proposal {
  margin: 0 0 14px;
}

.wg-details-wrap {
  margin: 0 14px 0 52px;
}

.wg-proposal.is-rejected .wg-details-wrap {
  opacity: 0.6;
}
</style>

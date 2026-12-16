<script setup lang="ts">
import { settleGraphApproval } from "../../composables/agent-conversation/graph-approval";
import { deepwriteApi } from "../../api/deepwrite";
import { ref, computed } from "vue";
import type { GraphApproval } from "../../types/conversation";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { t } from "./messages";
const props = defineProps<{ approval: GraphApproval }>();
const store = useWorkGraphStore();
const busy = ref(false),
  failed = ref(false);
const stats = computed(() => props.approval.details.diffStats);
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
    await settleGraphApproval(card, accept, deepwriteApi()!.workGraphs);
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
}
function view() {
  const { details, graphId } = props.approval;
  if (graphId) void store.openGraphWorkspace(details.book, { graphId });
}
</script>
<template>
  <section class="graph-approval-card">
    <strong>{{ approval.details.title }}</strong> ·
    {{
      t(
        approval.state === "saved"
          ? "accepted"
          : approval.state === "waiting"
            ? "approval"
            : "rejected"
      )
    }}
    <p>{{ approval.details.summary }}</p>
    <span>{{
      t("stats", {
        nodes: stats.addedNodes,
        edges: stats.addedEdges,
        changes: stats.updatedNodes + stats.updatedEdges
      })
    }}</span>
    <span v-if="stats.removedNodes + stats.removedEdges">
      ·
      {{
        t("removeStats", { count: stats.removedNodes + stats.removedEdges })
      }}</span
    >
    <template v-if="approval.state === 'waiting'">
      <p v-for="(line, index) in approval.details.summaryLines" :key="index">
        {{ line }}
      </p>
      <p v-if="failed" role="alert">{{ t("failed") }}</p>
      <footer>
        <button
          class="dialog-secondary-button"
          :disabled="busy"
          @click="decide(false)"
        >
          {{ t("reject") }}</button
        ><button
          class="dialog-primary-button"
          :disabled="busy"
          @click="decide(true)"
        >
          {{ t(failed ? "retry" : "accept") }}
        </button>
      </footer>
    </template>
    <button
      v-if="approval.state === 'saved'"
      class="dialog-secondary-button"
      @click="view"
    >
      {{ t("view") }}
    </button>
  </section>
</template>
<style scoped>
.graph-approval-card {
  padding: 12px;
  margin: 8px 0;
  border-radius: 10px;
  border: 1px solid var(--theme-line);
  background: var(--surface-raised);
  font-size: 0.9rem;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
strong {
  color: var(--text-primary);
}
p {
  margin: 5px 0;
}
span {
  color: var(--accent);
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
</style>

<script setup lang="ts">
import { computed } from "vue";
import { createScopedTranslator } from "../i18n";
import type { WriteApprovalItem } from "../composables/agent-conversation/write-approval";

const t = createScopedTranslator("components.writeApprovalBar");

const props = defineProps<{
  items: WriteApprovalItem[] | null;
  submitting: boolean;
  submitFailed: boolean;
}>();

const emit = defineEmits<{
  reviewEdit: [
    payload: {
      runId: string;
      proposalId: string;
      decision: "accept" | "reject";
    }
  ];
  retry: [];
}>();

// A single change is decided on its own card; only a batch needs a shortcut.
const reviewable = computed(() =>
  (props.items ?? []).flatMap(({ state, review }) =>
    state === "waiting" && review?.reviewable ? [review] : []
  )
);

function reviewAll(decision: "accept" | "reject"): void {
  for (const { runId, proposalId } of reviewable.value) {
    emit("reviewEdit", { runId, proposalId, decision });
  }
}
</script>

<template>
  <section
    v-if="submitFailed || reviewable.length > 1"
    class="write-approval-bar"
    aria-live="polite"
  >
    <span class="write-approval-message">{{
      submitFailed
        ? t("submitFailed")
        : t("waiting", { count: reviewable.length })
    }}</span>
    <button
      v-if="submitFailed"
      class="edit-review-button is-accept"
      type="button"
      :disabled="submitting"
      @click="emit('retry')"
    >
      {{ t("retry") }}
    </button>
    <template v-else>
      <button
        class="edit-review-button"
        type="button"
        @click="reviewAll('reject')"
      >
        {{ t("rejectAll") }}
      </button>
      <button
        class="edit-review-button is-accept"
        type="button"
        @click="reviewAll('accept')"
      >
        {{ t("acceptAll") }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.write-approval-bar {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 8px;
  padding: 8px 10px 8px 14px;
  border: 1px solid var(--theme-line);
  border-radius: 12px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font-size: 0.857143rem;
}

.write-approval-message {
  min-width: 0;
  flex: 1 1 auto;
}
</style>

<script setup lang="ts">
import { computed } from "vue";
import type {
  AntigravityMappingChange,
  AntigravityWritebackEntry
} from "@deepwrite/contracts/renderer";
import { createScopedTranslator, t as translate } from "../i18n";

const t = createScopedTranslator("components.conversationFileChanges");
const props = defineProps<{
  changes: AntigravityMappingChange[];
  disabled: boolean;
}>();
const emit = defineEmits<{
  settle: [action: AntigravityWritebackEntry["action"], path?: string];
}>();
const canApply = computed(() =>
  props.changes.some((row) => !row.conflict && !row.readOnly)
);
</script>

<template>
  <section
    class="file-change-summary antigravity-writeback"
    :aria-label="t('copies')"
  >
    <header class="file-change-summary-header antigravity-writeback-header">
      <strong class="file-change-summary-title">{{ t("copies") }}</strong>
    </header>
    <div class="file-change-list">
      <section
        v-for="row in changes"
        :key="row.path"
        class="file-change-row antigravity-writeback-row"
      >
        <div class="file-change-row-name antigravity-writeback-name">
          <strong :title="row.title">{{ row.title }}</strong>
          <small :title="row.libraryTitle">{{ row.libraryTitle }}</small>
        </div>
        <span
          class="file-change-stats"
          :aria-label="
            translate(
              'components.agentEditProposalCard.valueLinesAddedValueLinesRemoved',
              { arg0: row.additions, arg1: row.deletions }
            )
          "
        >
          <span class="is-addition">+{{ row.additions }}</span>
          <span class="is-deletion">−{{ row.deletions }}</span>
        </span>
        <span
          v-if="row.source"
          class="file-change-tag"
          :title="
            row.source === 'legacy'
              ? t('legacyHint')
              : t('unsavedHint', { agent: t(`sources.${row.source}`) })
          "
          >{{ t(`sources.${row.source}`) }}</span
        >
        <span v-if="row.conflict" class="edit-proposal-status is-conflict">{{
          translate("components.agentEditProposalCard.changeConflict")
        }}</span>
        <span v-if="row.readOnly" class="file-change-tag">{{
          translate("components.editorDocumentMetadata.readOnlyContent")
        }}</span>
        <span
          v-if="row.sharedWorks.length"
          class="file-change-tag"
          :title="row.sharedWorks.join('\n')"
          >{{ t("shared", { count: row.sharedWorks.length }) }}</span
        >
        <div class="edit-proposal-actions">
          <button
            class="edit-review-button is-reject"
            type="button"
            :disabled="disabled"
            @click="emit('settle', 'discard', row.path)"
          >
            {{ t("discard") }}
          </button>
          <button
            v-if="row.conflict"
            class="edit-review-button is-accept"
            type="button"
            :title="t('overwriteHint')"
            :disabled="disabled || row.readOnly || row.removed"
            @click="emit('settle', 'overwrite', row.path)"
          >
            {{ t("overwrite") }}
          </button>
          <button
            v-else
            class="edit-review-button is-accept"
            type="button"
            :disabled="disabled || row.readOnly"
            @click="emit('settle', 'apply', row.path)"
          >
            {{ t("writeback") }}
          </button>
        </div>
      </section>
    </div>
    <footer
      v-if="changes.length > 1"
      class="edit-proposal-actions antigravity-writeback-batch"
    >
      <button
        class="edit-review-button is-reject"
        type="button"
        :disabled="disabled"
        @click="emit('settle', 'discard')"
      >
        {{ translate("components.writeApprovalBar.rejectAll") }}
      </button>
      <button
        class="edit-review-button is-accept"
        type="button"
        :disabled="disabled || !canApply"
        @click="emit('settle', 'apply')"
      >
        {{ translate("components.writeApprovalBar.acceptAll") }}
      </button>
    </footer>
  </section>
</template>

<style scoped>
.antigravity-writeback {
  width: min(760px, calc(100% - 48px));
  margin-inline: auto;
}

.antigravity-writeback-header {
  grid-template-columns: minmax(0, 1fr);
  cursor: auto;
}

.antigravity-writeback-header:hover {
  background: transparent;
}

.antigravity-writeback-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 13px;
}

.antigravity-writeback-name {
  flex: 1 1 10rem;
}

.antigravity-writeback-row .edit-proposal-actions {
  margin-inline-start: auto;
}

.antigravity-writeback-batch {
  padding: 8px 13px;
  border-top: 1px solid var(--theme-line-soft);
}
</style>

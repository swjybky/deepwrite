<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ExportDialogShell from "../../components/export/ExportDialogShell.vue";
import ExportScopeNotice from "../../components/export/ExportScopeNotice.vue";
import ExportOptionCards, {
  type ExportOption
} from "../../components/export/ExportOptionCards.vue";
import { createScopedTranslator } from "../../i18n";
import { mysteryT } from "./messages";
import BookShareExportPanel from "../../components/export/BookShareExportPanel.vue";
import { useBookShareExport } from "../../composables/useBookShareExport";

type ExportFormat = "docx" | "md";
type ExportLayout = "by-role" | "by-role-act";

const props = defineProps<{
  open: boolean;
  bookTitle: string;
  bookId?: string;
  submitting: boolean;
  nested: boolean;
}>();

const {
  shareT,
  exportCategory,
  shareScope,
  shareSubmitting,
  exportCategoryOptions,
  resetShareState,
  submitShareExport
} = useBookShareExport();
const effectiveSubmitting = computed(
  () => props.submitting || shareSubmitting.value
);

watch(
  () => props.open,
  (open) => {
    if (open) resetShareState();
  }
);
const emit = defineEmits<{
  close: [];
  exportBundle: [
    payload: { format: ExportFormat; playerScriptLayout: ExportLayout }
  ];
}>();

const format = ref<ExportFormat>("docx");
const layout = ref<ExportLayout>("by-role");
const formatT = createScopedTranslator(
  "components.exportShortManuscriptDialog"
);
const formats = computed<ExportOption<ExportFormat>[]>(() => [
  {
    id: "docx",
    label: mysteryT("exportFormatDocx"),
    description: formatT("forFurtherFormattingEditingAndPrinting")
  },
  {
    id: "md",
    label: mysteryT("exportFormatMd"),
    description: formatT("preservesMarkdownFormatting")
  }
]);
const layouts = computed<ExportOption<ExportLayout>[]>(() => [
  { id: "by-role", label: mysteryT("exportLayoutByRole") },
  { id: "by-role-act", label: mysteryT("exportLayoutByRoleAct") }
]);

async function submit(): Promise<void> {
  if (exportCategory.value === "share" && props.bookId) {
    const ok = await submitShareExport("mystery-book", props.bookId);
    if (ok) emit("close");
    return;
  }
  emit("exportBundle", {
    format: format.value,
    playerScriptLayout: layout.value
  });
}
</script>

<template>
  <ExportDialogShell
    :open="open"
    :eyebrow="bookTitle"
    :title="mysteryT('exportDialogTitle')"
    :action="
      exportCategory === 'share' ? shareT('selectArchiveLocation') : undefined
    "
    :submitting="effectiveSubmitting"
    :nested="nested"
    @close="emit('close')"
    @submit="submit"
  >
    <ExportOptionCards
      v-if="bookId"
      v-model="exportCategory"
      :title="shareT('exportType')"
      :options="exportCategoryOptions"
      :disabled="effectiveSubmitting"
    />
    <template v-if="exportCategory === 'publish' || !bookId">
      <ExportScopeNotice :description="mysteryT('exportSubtitle')" />
      <ExportOptionCards
        v-model="format"
        :options="formats"
        :disabled="effectiveSubmitting"
      />
      <ExportOptionCards
        v-model="layout"
        compact
        :title="mysteryT('exportLayoutLabel')"
        :options="layouts"
        :disabled="effectiveSubmitting"
      />
    </template>
    <BookShareExportPanel
      v-else
      v-model:scope="shareScope"
      kind="mystery-book"
      :book-id="bookId"
      :disabled="effectiveSubmitting"
    />
  </ExportDialogShell>
</template>

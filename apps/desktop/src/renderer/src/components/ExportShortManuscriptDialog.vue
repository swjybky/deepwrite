<script setup lang="ts">
import { wm } from "../i18n/weMedia";
import { createScopedTranslator, locale } from "../i18n";
import { computed, inject, ref, watch } from "vue";
import { SHORT_MANUSCRIPT_PREVIEW_KEY } from "../composables/shortManuscriptPreviewContext";
import { useShortManuscriptCharacterCount } from "../composables/useShortManuscriptCharacterCount";
import type { ShortManuscriptExportTarget } from "../utils/shortManuscriptExport";
import ExportDialogShell from "./export/ExportDialogShell.vue";
import ExportScopeNotice from "./export/ExportScopeNotice.vue";
import ExportOptionCards, {
  type ExportOption
} from "./export/ExportOptionCards.vue";
import BookShareExportPanel from "./export/BookShareExportPanel.vue";
import { useBookShareExport } from "../composables/useBookShareExport";

const t = createScopedTranslator("components.exportShortManuscriptDialog");

const props = defineProps<{
  open: boolean;
  bookTitle: string;
  bookId?: string;
  workspaceType?: "short" | "script" | "wemedia";
  submitting?: boolean;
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
  () => Boolean(props.submitting) || shareSubmitting.value
);

const emit = defineEmits<{
  close: [];
  export: [target: ShortManuscriptExportTarget];
}>();

const selectedTarget = ref<ShortManuscriptExportTarget>("docx");
const { characterCount, loading: characterCountLoading } =
  useShortManuscriptCharacterCount(
    inject(SHORT_MANUSCRIPT_PREVIEW_KEY, null),
    () => props.open
  );

const formats: readonly ExportOption<ShortManuscriptExportTarget>[] = [
  {
    id: "docx",
    get label() {
      return t("dOCXDocument");
    },
    get description() {
      return t("forFurtherFormattingEditingAndPrinting");
    },
    icon: "file"
  },
  {
    id: "txt",
    get label() {
      return t("tXTPlainText");
    },
    get description() {
      return t("widelyCompatibleForReadingAndBackups");
    },
    icon: "file"
  },
  {
    id: "epub",
    get label() {
      return t("ePUBEbook");
    },
    get description() {
      return t("forPhonesAndEbookReaders");
    },
    icon: "book"
  },
  {
    id: "md",
    get label() {
      return t("markdownDocument");
    },
    get description() {
      return t("preservesMarkdownFormatting");
    },
    icon: "file"
  },
  {
    id: "clipboard",
    get label() {
      return t("copyManuscript");
    },
    get description() {
      return t("copyTheFullManuscriptToPasteAnywhere");
    },
    icon: "copy",
    wide: true,
    get badge() {
      if (characterCount.value !== null) {
        return t("fullManuscriptValueCharacters", {
          arg0: characterCount.value.toLocaleString(locale.value)
        });
      }
      return t(
        characterCountLoading.value
          ? "countingFullManuscript"
          : "fullManuscriptCountUnavailable"
      );
    }
  }
];

watch(
  () => props.open,
  (open) => {
    if (open) {
      resetShareState();
      selectedTarget.value = "docx";
    }
  }
);

async function submit(): Promise<void> {
  if (exportCategory.value === "share" && props.bookId) {
    const ok = await submitShareExport("book", props.bookId);
    if (ok) emit("close");
    return;
  }
  emit("export", selectedTarget.value);
}
</script>

<template>
  <ExportDialogShell
    :open="open"
    :eyebrow="bookTitle"
    :title="
      t('exportMessage', {
        arg0: t(
          workspaceType === 'script' ? 'episodeManuscripts' : 'manuscript'
        )
      })
    "
    :action="
      exportCategory === 'share'
        ? shareT('selectArchiveLocation')
        : t(
            selectedTarget === 'clipboard'
              ? 'copyManuscript'
              : 'selectSaveLocation'
          )
    "
    :copy="exportCategory === 'publish' && selectedTarget === 'clipboard'"
    :submitting="effectiveSubmitting"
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
      <ExportScopeNotice
        :description="
          workspaceType === 'wemedia'
            ? wm('exportScope')
            : t(
                workspaceType === 'script'
                  ? 'exportsAllEpisodeManuscriptsOnlyExcludingCharacterStatePlot'
                  : 'exportsTheIntroductionAndAllManuscriptSectionsOnlyExcluding'
              )
        "
        :detail="t('imageExportDescription')"
      />
      <ExportOptionCards
        v-model="selectedTarget"
        :options="formats"
        :disabled="effectiveSubmitting"
      />
    </template>
    <BookShareExportPanel
      v-else
      v-model:scope="shareScope"
      kind="book"
      :book-id="bookId"
      :disabled="effectiveSubmitting"
    />
  </ExportDialogShell>
</template>

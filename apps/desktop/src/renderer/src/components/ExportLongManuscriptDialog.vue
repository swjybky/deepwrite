<script setup lang="ts">
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator, registerFeatureMessages } from "../i18n";
import exportLongManuscriptDialogZh from "../i18n/messages/components/exportLongManuscriptDialog/zh-CN";
import exportLongManuscriptDialogEn from "../i18n/messages/components/exportLongManuscriptDialog/en-US";
import { computed, ref, watch } from "vue";
import type {
  LongManuscriptExportFormat,
  LongManuscriptExportSection
} from "@deepwrite/contracts/renderer";
import type { LongManuscriptExportRequest } from "../utils/longManuscriptExport";
import {
  groupLongManuscriptExportChapters,
  listLongManuscriptExportChapters,
  type LongManuscriptExportChapterOption
} from "../utils/longManuscriptExportChapters";
import { uiMessage } from "../ui-feedback";
import ExportDialogShell from "./export/ExportDialogShell.vue";
import ExportScopeNotice from "./export/ExportScopeNotice.vue";
import ExportOptionCards, {
  type ExportOption
} from "./export/ExportOptionCards.vue";
import ExportChecklist from "./export/ExportChecklist.vue";
import BookShareExportPanel from "./export/BookShareExportPanel.vue";
import { useBookShareExport } from "../composables/useBookShareExport";

const t = registerFeatureMessages("components.exportLongManuscriptDialog", {
  "zh-CN": exportLongManuscriptDialogZh,
  "en-US": exportLongManuscriptDialogEn
});
const chapterT = createScopedTranslator(
  "components.exportLongManuscriptChapterList"
);
const formatT = createScopedTranslator(
  "components.exportShortManuscriptDialog"
);
const {
  shareT,
  exportCategory,
  shareScope,
  shareSubmitting,
  exportCategoryOptions,
  resetShareState,
  submitShareExport
} = useBookShareExport();

const props = defineProps<{
  open: boolean;
  bookTitle: string;
  bookId: string;
  submitting?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  export: [request: LongManuscriptExportRequest];
}>();

const options: readonly ExportOption<LongManuscriptExportSection>[] = [
  {
    id: "worldbuilding",
    get label() {
      return t("worldbuilding");
    },
    get description() {
      return t("categoryContentAndAllEntries");
    },
    icon: "globe"
  },
  {
    id: "characters",
    get label() {
      return t("characters");
    },
    get description() {
      return t("overviewProfilesRelationshipsAndState");
    },
    icon: "user"
  },
  {
    id: "plot",
    get label() {
      return t("plot");
    },
    get description() {
      return t("volumesPlotPointsChapterCardsAndForeshadowing");
    },
    icon: "book"
  },
  {
    id: "manuscript",
    get label() {
      return t("manuscript");
    },
    get description() {
      return t(
        mode.value === "folder"
          ? "selectedChaptersExportAsSeparateFiles"
          : "selectedChaptersMergeIntoOneFile"
      );
    },
    icon: "file"
  }
];

type ExportMode = "folder" | "single-file";
const mode = ref<ExportMode>("folder");
const format = ref<LongManuscriptExportFormat>("txt");
const mergedBook = computed(
  () =>
    mode.value === "single-file" &&
    (format.value === "docx" || format.value === "epub")
);
const selectedSections = ref<LongManuscriptExportSection[]>();
const selected = computed<LongManuscriptExportSection[]>({
  get: () =>
    selectedSections.value ??
    (mergedBook.value ? ["manuscript"] : options.map(({ id }) => id)),
  set: (ids) => {
    selectedSections.value = ids;
  }
});
const formats = computed<ExportOption<LongManuscriptExportFormat>[]>(() => [
  {
    id: "txt",
    label: formatT("tXTPlainText"),
    description: formatT("widelyCompatibleForReadingAndBackups")
  },
  {
    id: "md",
    label: formatT("markdownDocument"),
    description: formatT("preservesMarkdownFormatting")
  },
  {
    id: "docx",
    label: t("wordDocument"),
    description: t("wordChapterHeadings")
  },
  {
    id: "epub",
    label: formatT("ePUBEbook"),
    description: formatT("forPhonesAndEbookReaders"),
    icon: "book"
  }
]);
const modes = computed<ExportOption<ExportMode>[]>(() => [
  { id: "folder", label: t("folderMode") },
  { id: "single-file", label: t("singleFileMode") }
]);
const imageExportDescription = computed(() => {
  if (format.value === "docx" && mode.value === "single-file") {
    return t("wordSingleFileImages");
  }
  if (format.value === "docx" || format.value === "epub") {
    return t("embeddedImages");
  }
  if (format.value === "md") {
    return t(
      mode.value === "folder"
        ? "markdownFolderImages"
        : "markdownSingleFileImages"
    );
  }
  return t(mode.value === "folder" ? "txtFolderImages" : "txtSingleFileImages");
});
const chapters = ref<LongManuscriptExportChapterOption[]>([]);
const chapterGroups = computed(() =>
  groupLongManuscriptExportChapters(chapters.value).map((group) => ({
    id: group.volumeId,
    title: group.volumeTitle,
    items: group.chapters
  }))
);
const chaptersLoading = ref(false);
const chapterStatus = computed(() => {
  if (chaptersLoading.value) return chapterT("loadingChapters");
  return chapters.value.length
    ? ""
    : chapterT("thisBookHasNoManuscriptChaptersToExportYet");
});
const selectedChapterIds = ref<string[]>([]);
let chaptersLoadId = 0;
const manuscriptSelected = computed(() =>
  selected.value.includes("manuscript")
);
const effectiveSubmitting = computed(
  () => Boolean(props.submitting) || shareSubmitting.value
);
const canSubmit = computed(() => {
  if (effectiveSubmitting.value) return false;
  if (exportCategory.value === "share") return Boolean(props.bookId);
  if (selected.value.length === 0) return false;
  if (!manuscriptSelected.value) return true;
  return !chaptersLoading.value && selectedChapterIds.value.length > 0;
});

async function loadChapters(): Promise<void> {
  const loadId = ++chaptersLoadId;
  chaptersLoading.value = true;
  try {
    const snapshot = await deepwriteApi()?.long.getWorkspaceIndex({
      bookId: props.bookId
    });
    if (loadId !== chaptersLoadId) return;
    if (!snapshot) {
      chapters.value = [];
      selectedChapterIds.value = [];
      uiMessage.error(t("couldNotLoadManuscriptChapters"));
      return;
    }
    chapters.value = listLongManuscriptExportChapters(snapshot.workspaceIndex);
    selectedChapterIds.value = chapters.value.map(({ id }) => id);
  } catch {
    if (loadId !== chaptersLoadId) return;
    chapters.value = [];
    selectedChapterIds.value = [];
    uiMessage.error(t("couldNotLoadManuscriptChapters"));
  } finally {
    if (loadId === chaptersLoadId) chaptersLoading.value = false;
  }
}

watch(
  () => [props.open, props.bookId] as const,
  ([open]) => {
    if (!open) return;
    resetShareState();
    mode.value = "folder";
    format.value = "txt";
    selectedSections.value = undefined;
    selectedChapterIds.value = [];
    void loadChapters();
  },
  { immediate: true }
);

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  if (exportCategory.value === "share") {
    const ok = await submitShareExport("long-book", props.bookId);
    if (ok) emit("close");
    return;
  }
  emit("export", {
    mode: mode.value,
    format: format.value,
    sections: [...selected.value],
    manuscriptChapterCardIds: manuscriptSelected.value
      ? [...selectedChapterIds.value]
      : []
  });
}
</script>

<template>
  <ExportDialogShell
    :open="open"
    :eyebrow="bookTitle"
    :title="t('exportNovel')"
    :action="
      exportCategory === 'share'
        ? shareT('selectArchiveLocation')
        : mode === 'single-file'
          ? t('selectExportFile')
          : undefined
    "
    :submitting="effectiveSubmitting"
    :disabled="!canSubmit"
    @close="emit('close')"
    @submit="submit"
  >
    <ExportOptionCards
      v-model="exportCategory"
      :title="shareT('exportType')"
      :options="exportCategoryOptions"
      :disabled="effectiveSubmitting"
    />
    <template v-if="exportCategory === 'publish'">
      <ExportScopeNotice
        :description="t('scopeDescription')"
        :detail="imageExportDescription"
      />
      <ExportOptionCards
        v-model="format"
        :options="formats"
        :disabled="effectiveSubmitting"
      />
      <ExportOptionCards
        v-model="mode"
        compact
        :title="t('exportMode')"
        :options="modes"
        :disabled="effectiveSubmitting"
      />
      <ExportOptionCards
        v-model:selected="selected"
        :title="t('selectContentToExport')"
        :options="options"
        :disabled="effectiveSubmitting"
      />
      <ExportChecklist
        v-if="manuscriptSelected"
        v-model:selected-ids="selectedChapterIds"
        :title="chapterT('selectManuscriptChapters')"
        :entries="chapterGroups"
        :status="chapterStatus"
        :disabled="effectiveSubmitting || chaptersLoading"
      />
    </template>
    <BookShareExportPanel
      v-else
      v-model:scope="shareScope"
      kind="long-book"
      :book-id="bookId"
      :disabled="effectiveSubmitting"
    />
    <template #summary>
      <template
        v-if="
          exportCategory === 'publish' && manuscriptSelected && !chaptersLoading
        "
      >
        {{
          chapterT("chaptersMessage", {
            arg0: selectedChapterIds.length,
            arg1: chapters.length
          })
        }}
      </template>
    </template>
  </ExportDialogShell>
</template>

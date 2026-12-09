<script setup lang="ts">
import { formatError } from "../../i18n/errors";
import { createScopedTranslator, locale } from "../../i18n";
import { computed, nextTick, ref, watch } from "vue";
import type {
  LongBookAnalysisChapter,
  LongBookAnalysisSource
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { uiMessage } from "../../ui-feedback";
import {
  clearAnalysisChapterVolumeRange,
  deleteAnalysisChapter,
  groupAnalysisChaptersByVolume,
  mergeAnalysisChapter,
  mergeAnalysisVolumeGroup,
  moveAnalysisChapter,
  renameAnalysisChapter,
  resolveMergedChapterTargetId,
  setAnalysisChapterVolumeRange,
  shouldHandleChapterCorrectionUndoKeydown,
  splitAnalysisChapter,
  type AnalysisVolumeGroup
} from "./chapter-editing";
import type { ReplaceAnalysisChaptersOptions } from "./long-analysis-sources";

const t = createScopedTranslator("extras.longBookAnalysis");

const props = defineProps<{
  source: LongBookAnalysisSource;
  disabled: boolean;
  selectedChapterId?: string;
  canUndo?: boolean;
}>();

const emit = defineEmits<{
  select: [chapterId: string];
  update: [
    chapters: LongBookAnalysisChapter[],
    options?: ReplaceAnalysisChaptersOptions
  ];
  undo: [];
}>();

const PAGE_SIZE = 100;
const page = ref(1);
const selectedId = ref(
  props.selectedChapterId || props.source.chapters[0]?.id || ""
);
const editorRoot = ref<HTMLElement | null>(null);
const chapterList = ref<HTMLOListElement | null>(null);
const preview = ref<HTMLTextAreaElement | null>(null);
const draggedId = ref<string | null>(null);
const initialVolumeGroup = groupAnalysisChaptersByVolume(
  props.source.chapters
)[0];
const rangeStart = ref<number | string>(initialVolumeGroup?.startOrder ?? 1);
const rangeEnd = ref<number | string>(
  initialVolumeGroup?.endOrder ?? Math.max(1, props.source.chapters.length)
);
const rangeVolume = ref(initialVolumeGroup?.volume ?? "");
const volumeDatalistId = computed(() => `volume-options-${props.source.id}`);
const selected = computed(
  () =>
    props.source.chapters.find((chapter) => chapter.id === selectedId.value) ??
    null
);
const volumeGroups = computed(() =>
  groupAnalysisChaptersByVolume(props.source.chapters)
);
const existingVolumes = computed(() => {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const chapter of props.source.chapters) {
    const volume = chapter.volume?.trim();
    if (!volume || seen.has(volume)) continue;
    seen.add(volume);
    names.push(volume);
  }
  return names;
});
const hasAnyVolume = computed(() => existingVolumes.value.length > 0);
const pageCount = computed(() =>
  Math.max(1, Math.ceil(props.source.chapters.length / PAGE_SIZE))
);
const visibleChapters = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return props.source.chapters.slice(start, start + PAGE_SIZE);
});
const visibleChapterRows = computed(() =>
  visibleChapters.value.map((chapter, index) => {
    const previous = index > 0 ? visibleChapters.value[index - 1] : undefined;
    const volume = chapter.volume?.trim() || undefined;
    const previousVolume = previous?.volume?.trim() || undefined;
    const showVolumeHeader = index === 0 || volume !== previousVolume;
    return { chapter, volume, showVolumeHeader };
  })
);

function syncPageToSelected(): void {
  const index = props.source.chapters.findIndex(
    (chapter) => chapter.id === selectedId.value
  );
  if (index >= 0) {
    page.value = Math.floor(index / PAGE_SIZE) + 1;
  } else {
    page.value = Math.min(page.value, pageCount.value);
  }
}

function scrollSelectedIntoView(): void {
  const selectedRow = chapterList.value?.querySelector?.(".is-selected") as
    | { scrollIntoView?: (options?: { block?: "nearest" }) => void }
    | null
    | undefined;
  selectedRow?.scrollIntoView?.({ block: "nearest" });
}

function restoreEditorFocusAfterUpdate(hadFocusInside: boolean): void {
  if (!hadFocusInside) return;
  const root = editorRoot.value;
  const active =
    typeof document !== "undefined" ? document.activeElement : null;
  if (root && (!active || !root.contains(active))) {
    (preview.value ?? root).focus?.({ preventScroll: true });
  }
}

async function runWithFocusPreserved(action: () => void): Promise<void> {
  const hadFocusInside = Boolean(
    editorRoot.value &&
    typeof document !== "undefined" &&
    editorRoot.value.contains(document.activeElement)
  );
  action();
  await nextTick();
  scrollSelectedIntoView();
  restoreEditorFocusAfterUpdate(hadFocusInside);
}

watch(
  () => props.selectedChapterId,
  (next) => {
    if (next && props.source.chapters.some((chapter) => chapter.id === next)) {
      selectedId.value = next;
    }
  }
);

function resetRangeDraftToFirstGroup(): void {
  const firstGroup = volumeGroups.value[0];
  rangeStart.value = firstGroup?.startOrder ?? 1;
  rangeEnd.value =
    firstGroup?.endOrder ?? Math.max(1, props.source.chapters.length);
  rangeVolume.value = firstGroup?.volume ?? "";
}

watch(
  () => props.source.id,
  () => {
    const controlled = props.selectedChapterId;
    selectedId.value =
      controlled &&
      props.source.chapters.some((chapter) => chapter.id === controlled)
        ? controlled
        : (props.source.chapters[0]?.id ?? "");
    resetRangeDraftToFirstGroup();
    syncPageToSelected();
  }
);

watch(
  () => props.source.chapters,
  (chapters, previous) => {
    const controlled = props.selectedChapterId;
    if (controlled && chapters.some((chapter) => chapter.id === controlled)) {
      selectedId.value = controlled;
    } else if (!chapters.some((chapter) => chapter.id === selectedId.value)) {
      const index = Math.max(
        0,
        previous.findIndex((chapter) => chapter.id === selectedId.value)
      );
      selectedId.value =
        chapters[Math.min(index, chapters.length - 1)]?.id ?? "";
    }
    const maxOrder = Math.max(1, chapters.length);
    const startOrder = Math.max(
      1,
      Math.min(Number(rangeStart.value) || 1, maxOrder)
    );
    const endOrder = Math.max(
      startOrder,
      Math.min(Number(rangeEnd.value) || maxOrder, maxOrder)
    );
    if (rangeStart.value !== "") rangeStart.value = startOrder;
    if (rangeEnd.value !== "") rangeEnd.value = endOrder;
    syncPageToSelected();
  }
);

watch(selectedId, () => {
  syncPageToSelected();
});

function apply(
  operation: () => LongBookAnalysisChapter[],
  options?: ReplaceAnalysisChaptersOptions
): boolean {
  try {
    emit("update", operation(), options);
    return true;
  } catch (error: unknown) {
    uiMessage.warning(formatError(error, t("chapterCorrectionFailed")));
    return false;
  }
}

function selectChapter(chapter: LongBookAnalysisChapter): void {
  selectedId.value = chapter.id;
  emit("select", chapter.id);
}

function rename(chapter: LongBookAnalysisChapter, event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.value === chapter.title)
    return;
  const committed = apply(
    () => renameAnalysisChapter(props.source.chapters, chapter.id, input.value),
    {
      beforeSelectedChapterId: selectedId.value,
      afterSelectedChapterId: selectedId.value
    }
  );
  if (!committed) input.value = chapter.title;
}

async function move(chapterId: string, direction: -1 | 1): Promise<void> {
  if (props.disabled) return;
  const current = props.source.chapters.findIndex(
    (chapter) => chapter.id === chapterId
  );
  if (current < 0) return;
  await runWithFocusPreserved(() => {
    apply(
      () =>
        moveAnalysisChapter(
          props.source.chapters,
          chapterId,
          current + direction
        ),
      {
        beforeSelectedChapterId: selectedId.value,
        afterSelectedChapterId: selectedId.value
      }
    );
  });
}

async function remove(chapterId: string): Promise<void> {
  if (props.disabled) return;
  await runWithFocusPreserved(() => {
    apply(() => deleteAnalysisChapter(props.source.chapters, chapterId), {
      beforeSelectedChapterId: selectedId.value
    });
  });
}

function dropOn(targetId: string): void {
  const sourceId = draggedId.value;
  draggedId.value = null;
  if (!sourceId || sourceId === targetId) return;
  const targetIndex = props.source.chapters.findIndex(
    (chapter) => chapter.id === targetId
  );
  apply(
    () => moveAnalysisChapter(props.source.chapters, sourceId, targetIndex),
    {
      beforeSelectedChapterId: selectedId.value,
      afterSelectedChapterId: selectedId.value
    }
  );
}

async function splitSelected(): Promise<void> {
  const chapter = selected.value;
  const cursor = preview.value?.selectionStart;
  if (!chapter || cursor === undefined || props.disabled) return;
  await runWithFocusPreserved(() => {
    apply(
      () => splitAnalysisChapter(props.source.chapters, chapter.id, cursor),
      {
        beforeSelectedChapterId: chapter.id,
        afterSelectedChapterId: chapter.id
      }
    );
  });
}

async function merge(direction: "previous" | "next"): Promise<void> {
  const chapter = selected.value;
  if (!chapter || props.disabled) return;
  const targetId = resolveMergedChapterTargetId(
    props.source.chapters,
    chapter.id,
    direction
  );
  await runWithFocusPreserved(() => {
    if (
      apply(
        () =>
          mergeAnalysisChapter(props.source.chapters, chapter.id, direction),
        {
          beforeSelectedChapterId: chapter.id,
          ...(targetId ? { afterSelectedChapterId: targetId } : {})
        }
      ) &&
      targetId
    ) {
      selectedId.value = targetId;
    }
  });
}

async function undo(): Promise<void> {
  if (props.disabled || !props.canUndo) return;
  await runWithFocusPreserved(() => {
    emit("undo");
  });
}

function formatVolumeRangeLabel(group: AnalysisVolumeGroup): string {
  if (group.startOrder === group.endOrder) {
    return t("volumeSingleChapterRange", {
      order: group.startOrder.toLocaleString(locale.value)
    });
  }
  return t("volumeChapterRange", {
    start: group.startOrder.toLocaleString(locale.value),
    end: group.endOrder.toLocaleString(locale.value),
    count: group.chapterCount.toLocaleString(locale.value)
  });
}

function isGroupSelected(group: AnalysisVolumeGroup): boolean {
  const order = selected.value?.order;
  return (
    order !== undefined && order >= group.startOrder && order <= group.endOrder
  );
}

function selectVolumeGroup(group: AnalysisVolumeGroup): void {
  selectedId.value = group.firstChapterId;
  emit("select", group.firstChapterId);
  rangeStart.value = group.startOrder;
  rangeEnd.value = group.endOrder;
  rangeVolume.value = group.volume ?? "";
}

function updateRangeStart(event: Event): void {
  const input = event.target as { value?: string } | null;
  const raw = input?.value ?? "";
  if (raw === "") {
    rangeStart.value = "";
    return;
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed)) rangeStart.value = parsed;
}

function updateRangeEnd(event: Event): void {
  const input = event.target as { value?: string } | null;
  const raw = input?.value ?? "";
  if (raw === "") {
    rangeEnd.value = "";
    return;
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed)) rangeEnd.value = parsed;
}

function updateRangeVolume(event: Event): void {
  const input = event.target as { value?: string } | null;
  if (typeof input?.value === "string") rangeVolume.value = input.value;
}

async function applyVolumeRange(): Promise<void> {
  if (props.disabled) return;
  await runWithFocusPreserved(() => {
    apply(
      () =>
        setAnalysisChapterVolumeRange(
          props.source.chapters,
          Number(rangeStart.value),
          Number(rangeEnd.value),
          rangeVolume.value
        ),
      {
        beforeSelectedChapterId: selectedId.value,
        afterSelectedChapterId: selectedId.value
      }
    );
  });
}

async function clearVolumeRange(start: number, end: number): Promise<void> {
  if (props.disabled) return;
  await runWithFocusPreserved(() => {
    apply(
      () => clearAnalysisChapterVolumeRange(props.source.chapters, start, end),
      {
        beforeSelectedChapterId: selectedId.value,
        afterSelectedChapterId: selectedId.value
      }
    );
  });
}

async function mergeVolume(
  group: AnalysisVolumeGroup,
  direction: "previous" | "next"
): Promise<void> {
  if (props.disabled) return;
  await runWithFocusPreserved(() => {
    apply(
      () =>
        mergeAnalysisVolumeGroup(props.source.chapters, group.key, direction),
      {
        beforeSelectedChapterId: selectedId.value,
        afterSelectedChapterId: selectedId.value
      }
    );
  });
}

function handleKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  if (
    !shouldHandleChapterCorrectionUndoKeydown(event, Boolean(props.canUndo))
  ) {
    return;
  }
  event.preventDefault();
  void undo();
}
</script>

<template>
  <section
    ref="editorRoot"
    class="chapter-editor analysis-card"
    tabindex="-1"
    @keydown="handleKeydown"
  >
    <header class="analysis-card-heading">
      <div>
        <p class="analysis-eyebrow">
          {{ t("importAndCorrect") }}
        </p>
        <h2>{{ source.name }}</h2>
      </div>
      <span>{{
        t("chapterCount", {
          count: source.chapters.length.toLocaleString(locale)
        })
      }}</span>
    </header>

    <div v-if="source.diagnostics.length" class="analysis-diagnostics">
      <p
        v-for="diagnostic in source.diagnostics"
        :key="`${diagnostic.code}:${diagnostic.sourceName ?? ''}`"
      >
        {{ diagnostic.message }}
      </p>
    </div>

    <div class="volume-manager">
      <div class="volume-manager-header">
        <div class="volume-manager-title">
          <strong>{{ t("volumeStructure") }}</strong>
          <span class="volume-count-pill">{{
            t("volumeGroupCount", {
              count: volumeGroups.length.toLocaleString(locale)
            })
          }}</span>
        </div>
        <button
          type="button"
          class="volume-secondary-button"
          :disabled="disabled || !hasAnyVolume"
          @click="clearVolumeRange(1, source.chapters.length)"
        >
          {{ t("clearAllVolumes") }}
        </button>
      </div>

      <ul class="volume-group-list" :aria-label="t('volumeGroupsList')">
        <li
          v-for="(group, groupIndex) in volumeGroups"
          :key="group.key"
          class="volume-group-item"
          :class="{
            'is-active': isGroupSelected(group),
            'is-unassigned': !group.volume
          }"
        >
          <button
            type="button"
            class="volume-group-select"
            @click="selectVolumeGroup(group)"
          >
            <span class="volume-group-name">{{
              group.volume || t("unassignedVolume")
            }}</span>
            <small class="volume-group-range">{{
              formatVolumeRangeLabel(group)
            }}</small>
          </button>
          <div class="volume-group-actions">
            <button
              type="button"
              :disabled="disabled || groupIndex <= 0"
              @click="mergeVolume(group, 'previous')"
            >
              {{ t("mergeVolumeIntoPrevious") }}
            </button>
            <button
              type="button"
              :disabled="disabled || groupIndex >= volumeGroups.length - 1"
              @click="mergeVolume(group, 'next')"
            >
              {{ t("mergeVolumeIntoNext") }}
            </button>
            <button
              type="button"
              :disabled="disabled || !group.volume"
              @click="clearVolumeRange(group.startOrder, group.endOrder)"
            >
              {{ t("clearVolumeGroup") }}
            </button>
          </div>
        </li>
      </ul>

      <div class="volume-range-form">
        <input
          :value="rangeStart"
          type="number"
          class="volume-range-number"
          :min="1"
          :max="source.chapters.length"
          :disabled="disabled"
          :aria-label="t('volumeRangeStart')"
          @input="updateRangeStart"
        />
        <span class="volume-range-separator">{{ t("to") }}</span>
        <input
          :value="rangeEnd"
          type="number"
          class="volume-range-number"
          :min="1"
          :max="source.chapters.length"
          :disabled="disabled"
          :aria-label="t('volumeRangeEnd')"
          @input="updateRangeEnd"
        />
        <input
          :value="rangeVolume"
          type="text"
          class="volume-name-input"
          :disabled="disabled"
          :list="volumeDatalistId"
          :aria-label="t('volumeName')"
          :placeholder="t('volumeNamePlaceholder')"
          @input="updateRangeVolume"
          @keydown.enter.prevent="applyVolumeRange"
        />
        <datalist :id="volumeDatalistId">
          <option
            v-for="volumeName in existingVolumes"
            :key="volumeName"
            :value="volumeName"
          />
        </datalist>
        <button
          type="button"
          class="analysis-primary-button volume-apply-button"
          :disabled="disabled"
          @click="applyVolumeRange"
        >
          {{ t("applyVolumeRange") }}
        </button>
        <button
          type="button"
          class="volume-secondary-button"
          :disabled="disabled"
          @click="clearVolumeRange(Number(rangeStart), Number(rangeEnd))"
        >
          {{ t("clearRangeVolume") }}
        </button>
      </div>
    </div>

    <div class="chapter-editor-grid">
      <div class="chapter-list-pane">
        <div class="chapter-page-bar">
          <button type="button" :disabled="page <= 1" @click="page -= 1">
            {{ t("previousPage") }}
          </button>
          <span>{{ page }} / {{ pageCount }}</span>
          <button
            type="button"
            :disabled="page >= pageCount"
            @click="page += 1"
          >
            {{ t("nextPage") }}
          </button>
        </div>
        <ol ref="chapterList" class="chapter-list">
          <template v-for="row in visibleChapterRows" :key="row.chapter.id">
            <li
              v-if="row.showVolumeHeader"
              class="chapter-volume-heading"
              :class="{ 'is-unassigned': !row.volume }"
            >
              <span>{{ row.volume || t("unassignedVolume") }}</span>
            </li>
            <li
              class="chapter-item"
              :class="{ 'is-selected': row.chapter.id === selectedId }"
              :draggable="!disabled"
              @dragstart="draggedId = row.chapter.id"
              @dragover.prevent
              @drop="dropOn(row.chapter.id)"
            >
              <button
                class="chapter-select"
                type="button"
                @click="selectChapter(row.chapter)"
              >
                <AppIcon name="more" :size="13" />
                <span>{{ row.chapter.order }}</span>
              </button>
              <input
                :value="row.chapter.title"
                :disabled="disabled"
                :aria-label="t('chapterTitle')"
                @change="rename(row.chapter, $event)"
              />
              <small>{{
                t("characterCount", {
                  count: row.chapter.charCount.toLocaleString(locale)
                })
              }}</small>
              <button
                type="button"
                :disabled="disabled || row.chapter.order <= 1"
                :aria-label="t('moveChapterUp')"
                @click="move(row.chapter.id, -1)"
              >
                ↑
              </button>
              <button
                type="button"
                :disabled="
                  disabled || row.chapter.order >= source.chapters.length
                "
                :aria-label="t('moveChapterDown')"
                @click="move(row.chapter.id, 1)"
              >
                ↓
              </button>
              <button
                class="chapter-delete-button"
                type="button"
                :disabled="disabled || source.chapters.length <= 1"
                :aria-label="t('deleteChapter')"
                :title="
                  source.chapters.length <= 1
                    ? t('keepOneChapter')
                    : t('deleteChapter')
                "
                @click="remove(row.chapter.id)"
              >
                <AppIcon name="trash" :size="16" />
              </button>
            </li>
          </template>
        </ol>
      </div>

      <div v-if="selected" class="chapter-preview-pane">
        <div class="chapter-preview-meta">
          <div>
            <strong>{{ selected.title }}</strong>
            <small
              >{{ selected.volume || t("unassignedVolume") }} ·
              {{ selected.sourceName }}</small
            >
          </div>
          <div class="chapter-edit-actions">
            <button
              class="chapter-undo-button"
              type="button"
              :disabled="disabled || !canUndo"
              :title="t('undoChapterCorrectionHint')"
              @click="undo"
            >
              <AppIcon name="undo" :size="15" />
              {{ t("undoChapterCorrection") }}
            </button>
            <button
              type="button"
              :disabled="disabled || selected.order <= 1"
              @click="merge('previous')"
            >
              {{ t("mergeIntoPrevious") }}
            </button>
            <button
              type="button"
              :disabled="disabled || selected.order >= source.chapters.length"
              @click="merge('next')"
            >
              {{ t("mergeNextChapter") }}
            </button>
            <button
              class="analysis-primary-button"
              type="button"
              :disabled="disabled"
              @click="splitSelected"
            >
              {{ t("splitAtCursor") }}
            </button>
          </div>
        </div>
        <textarea
          ref="preview"
          :value="selected.text"
          readonly
          :aria-label="t('chapterPreview')"
        />
        <p class="analysis-help">
          {{ t("chapterCorrectionHelp") }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.chapter-editor {
  min-height: 460px;
}
.chapter-editor:focus {
  outline: none;
}
.volume-manager {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 14px;
  padding: 12px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 12px;
  background: var(--surface-main);
}
.volume-manager-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.volume-manager-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.volume-count-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 12px;
}
.volume-group-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 170px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.volume-group-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-muted);
}
.volume-group-item.is-active {
  border-color: var(--theme-accent, var(--text-secondary));
  background: var(--surface-selected);
}
.volume-group-select {
  display: flex;
  align-items: baseline;
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
  flex: 1 1 200px;
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}
.volume-group-name {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.volume-group-item.is-unassigned .volume-group-name {
  color: var(--text-secondary);
  font-style: italic;
}
.volume-group-range {
  color: var(--text-tertiary);
  white-space: nowrap;
}
.volume-group-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.volume-group-actions button,
.volume-secondary-button {
  padding: 4px 8px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 7px;
  background: var(--surface-main);
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.volume-group-actions button:disabled,
.volume-secondary-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.volume-range-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.volume-range-number,
.volume-name-input {
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--text-primary);
  font: inherit;
  font-size: 13px;
}
.volume-range-number {
  width: 72px;
}
.volume-range-separator {
  color: var(--text-tertiary);
  font-size: 13px;
}
.volume-name-input {
  flex: 1 1 200px;
  min-width: 160px;
}
.volume-apply-button {
  height: 32px;
  padding: 0 11px;
  border: 0;
  border-radius: 8px;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.chapter-editor-grid {
  display: grid;
  grid-template-columns: minmax(290px, 0.8fr) minmax(360px, 1.2fr);
  gap: 14px;
  min-height: 390px;
}
.chapter-list-pane,
.chapter-preview-pane {
  min-width: 0;
  border: 1px solid var(--theme-line-soft);
  border-radius: 12px;
  background: var(--surface-main);
}
.chapter-page-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 10px;
  border-bottom: 1px solid var(--theme-line-soft);
  color: var(--text-secondary);
}
.chapter-page-bar button,
.chapter-edit-actions button,
.chapter-list li > button {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.chapter-list {
  max-height: 420px;
  overflow: auto;
  margin: 0;
  padding: 6px;
  list-style: none;
}
.chapter-list li.chapter-volume-heading {
  display: flex;
  align-items: center;
  margin: 6px 2px 2px;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}
.chapter-list li.chapter-volume-heading:first-child {
  margin-top: 2px;
}
.chapter-list li.chapter-volume-heading.is-unassigned {
  color: var(--text-tertiary);
  font-weight: 500;
}
.chapter-list li.chapter-item {
  display: grid;
  grid-template-columns: 46px minmax(120px, 1fr) auto repeat(3, 28px);
  gap: 5px;
  align-items: center;
  margin: 2px 0;
  padding: 5px;
  border-radius: 8px;
}
.chapter-list li.chapter-item.is-selected {
  background: var(--surface-selected);
}
.chapter-list .chapter-delete-button {
  padding: 0;
}
.chapter-list input {
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
}
.chapter-list small {
  color: var(--text-tertiary);
  white-space: nowrap;
}
.chapter-select {
  display: flex;
  align-items: center;
  gap: 5px;
}
.chapter-preview-pane {
  display: flex;
  flex-direction: column;
  padding: 12px;
}
.chapter-preview-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.chapter-preview-meta > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.chapter-preview-meta small {
  overflow: hidden;
  color: var(--text-tertiary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chapter-edit-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.chapter-edit-actions button {
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--surface-muted);
  white-space: nowrap;
}
.chapter-preview-pane textarea {
  flex: 1;
  min-height: 300px;
  resize: none;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  padding: 12px;
  background: var(--surface-muted);
  color: var(--text-primary);
  font: inherit;
  line-height: 1.7;
}
.analysis-help {
  margin: 8px 0 0;
  color: var(--text-tertiary);
  font-size: 12px;
}
@media (max-width: 980px) {
  .chapter-editor-grid {
    grid-template-columns: 1fr;
  }
  .chapter-list {
    max-height: 260px;
  }
}
</style>

<script lang="ts">
import type { ManualRevisionShareFile } from "../utils/manualRevisionTransfer";

export interface ManualRevisionTransferRequest {
  mode: "load" | "share";
  /** What the user was looking at, ticked to begin with. */
  from: "experience" | "records";
  /** Pre-loaded files from drag-and-drop. */
  files?: readonly ManualRevisionShareFile[];
}
</script>
<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch
} from "vue";
import {
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  type ManualRevisionResult
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import {
  manualRevisionUiKey,
  type ManualRevisionBook
} from "../composables/manualRevisionUiBridge";
import { createScopedTranslator, locale } from "../i18n";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import { getErrorCode } from "../i18n/errors";
import type { ManualRevisionExperienceSource } from "../utils/manualRevisionPrompt";
import {
  buildManualRevisionShareFile,
  parseManualRevisionShareText,
  readManualRevisionShareFile,
  shareManualRevisions
} from "../utils/manualRevisionTransfer";
import BookManagementChildDialog from "./book-management/BookManagementChildDialog.vue";
import BookBindingsPicker from "./BookBindingsPicker.vue";

type Book = Pick<ManualRevisionBook, "workspace" | "bookId">;
type Row = {
  id: string;
  title: string;
  tag: string;
  characters: number;
  recordCount: number;
  book?: ManualRevisionBook;
  file?: ManualRevisionShareFile;
};

const props = defineProps<{
  request: ManualRevisionTransferRequest;
  book: Book;
  /** This book's experience, including unsaved text. */
  experience: string;
  experienceDirty?: boolean;
  recordIds: readonly string[];
  existingRecordCount?: number;
  saveExperience(): Promise<boolean>;
  appendExperience(sources: readonly ManualRevisionExperienceSource[]): number;
  replaceExperience?(
    sources: readonly ManualRevisionExperienceSource[]
  ): boolean;
}>();
const emit = defineEmits<{ close: []; loadedExperience: [] }>();
const t = createScopedTranslator("components.manualRevisions");
const bridge = inject(manualRevisionUiKey, null);
const loading = props.request.mode === "load";
const busy = ref(false);
const search = ref("");
const replaceRecords = ref(false);
const replaceExperienceOption = ref(false);
const dragDepth = ref(0);
const selected = reactive(new Set<string>());
const files = shallowRef<Row[]>([]);
const body = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const summaries = shallowRef<ManualRevisionResult<"summarizeBooks">>([]);

const key = ({ workspace, bookId }: Book) => `${workspace}:${bookId}`;
const books = (bridge?.books() ?? []).filter(
  (book) => key(book) !== key(props.book)
);
const sourceTitle =
  bridge?.books().find((book) => key(book) === key(props.book))?.title ?? "";
const hasExperience = loading || Boolean(props.experience.trim());
const hasRecords = loading || props.recordIds.length > 0;
const wantsRecords = props.request.from === "records";
const kinds = reactive({
  experience: hasExperience && (!wantsRecords || !hasRecords),
  records: hasRecords && (wantsRecords || !hasExperience)
});
watch(
  () => kinds.records,
  (enabled) => {
    if (!enabled) replaceRecords.value = false;
  }
);
watch(
  () => kinds.experience,
  (enabled) => {
    if (!enabled) replaceExperienceOption.value = false;
  }
);
const hasKind = computed(() => kinds.experience || kinds.records);

const rows = computed<Row[]>(() => {
  const byBook = new Map(summaries.value.map((item) => [key(item), item]));
  return [
    ...files.value,
    ...books.map((book) => {
      const summary = byBook.get(key(book));
      return {
        id: key(book),
        title: book.title,
        tag: book.tag,
        characters: summary?.experienceCharacters ?? 0,
        recordCount: summary?.recordCount ?? 0,
        book
      };
    })
  ];
});
const offers = (row: Row) =>
  (kinds.experience && row.characters > 0) ||
  (kinds.records && row.recordCount > 0);
const available = computed(() =>
  loading ? rows.value.filter(offers) : rows.value
);
const chosen = computed(() =>
  available.value.filter((row) => selected.has(row.id))
);
const items = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return available.value
    .filter((row) => row.title.toLocaleLowerCase().includes(query))
    .map((row) => ({
      id: row.id,
      title: row.title,
      tag: row.tag,
      meta:
        [
          row.characters ? t("characters", { count: row.characters }) : "",
          row.recordCount ? t("recordCount", { count: row.recordCount }) : ""
        ]
          .filter(Boolean)
          .join(" · ") || t("nothing")
    }));
});
const emptyText = computed(() =>
  search.value.trim()
    ? t("noMatch")
    : loading
      ? t(hasKind.value ? "noSources" : "chooseContent")
      : t("noMatch")
);
const canMerge = computed(
  () => kinds.experience && chosen.value.some((row) => row.characters > 0)
);

function api() {
  const current = deepwriteApi()?.manualRevisions;
  if (!current) throw new Error(t("unavailable"));
  return current;
}
async function run(task: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  try {
    await task();
  } catch {
    uiMessage.error(t("writeFailed"));
  } finally {
    busy.value = false;
  }
}
function addShareFiles(parsed: readonly ManualRevisionShareFile[]) {
  if (!parsed.length) return;
  const appended: Row[] = [];
  for (const file of parsed) {
    const row: Row = {
      id: `file:${crypto.randomUUID()}`,
      title: file.title,
      tag: t("file"),
      characters: file.experience.trim().length,
      recordCount: file.records.length,
      file
    };
    if (row.characters) kinds.experience = true;
    if (row.recordCount) kinds.records = true;
    appended.push(row);
    selected.add(row.id);
  }
  files.value = [...files.value, ...appended];
}

onMounted(() => {
  if (props.request.files?.length) {
    addShareFiles(props.request.files);
  }
  void nextTick(() =>
    body.value?.querySelector<HTMLElement>("input:not(:disabled)")?.focus()
  );
  void run(async () => {
    if (!books.length) return;
    summaries.value = await api().summarizeBooks({
      books: books.map(({ workspace, bookId }) => ({ workspace, bookId }))
    });
  });
});

function toggle(id: string) {
  if (!selected.delete(id)) selected.add(id);
}
async function ingestFileList(picked: readonly File[]) {
  const valid: ManualRevisionShareFile[] = [];
  for (const source of picked) {
    const file = await readManualRevisionShareFile(source);
    if (!file) {
      uiMessage.error(t("fileInvalid", { name: source.name }));
      continue;
    }
    valid.push(file);
  }
  addShareFiles(valid);
}
function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const picked = [...(input.files ?? [])];
  input.value = "";
  void run(() => ingestFileList(picked));
}
function triggerImportFile() {
  const picker = deepwriteApi()?.manualRevisions?.pickShareFiles;
  if (!picker) {
    fileInput.value?.click();
    return;
  }
  void run(async () => {
    const result = await picker();
    if (result.canceled || !result.files.length) return;
    const valid: ManualRevisionShareFile[] = [];
    for (const item of result.files) {
      const parsed =
        item.invalid || item.content === undefined
          ? null
          : parseManualRevisionShareText(item.name, item.content);
      if (!parsed) {
        uiMessage.error(t("fileInvalid", { name: item.name }));
        continue;
      }
      valid.push(parsed);
    }
    addShareFiles(valid);
  });
}
function hasDraggedFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}
function onDragEnter(event: DragEvent) {
  if (!loading || !hasDraggedFiles(event)) return;
  dragDepth.value += 1;
}
function onDragOver(event: DragEvent) {
  if (!loading || !hasDraggedFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
}
function onDragLeave(event: DragEvent) {
  if (!loading || !hasDraggedFiles(event)) return;
  dragDepth.value = Math.max(0, dragDepth.value - 1);
}
function onDrop(event: DragEvent) {
  if (!loading || !hasDraggedFiles(event)) return;
  event.preventDefault();
  dragDepth.value = 0;
  const dropped = [...(event.dataTransfer?.files ?? [])];
  if (dropped.length) void run(() => ingestFileList(dropped));
}

async function readExperiences(): Promise<ManualRevisionExperienceSource[]> {
  if (!kinds.experience) return [];
  return Promise.all(
    chosen.value
      .filter((row) => row.characters > 0)
      .map(async (row) => ({
        title: row.title,
        content: row.file
          ? row.file.experience
          : (
              await api().readExperience({
                workspace: row.book!.workspace,
                bookId: row.book!.bookId
              })
            ).content
      }))
  );
}
/** Returns null when import was rejected and the dialog should remain open. */
async function importRecords(
  replace: boolean
): Promise<{ added: number; replaced: boolean } | null> {
  const recordRows = chosen.value.filter((item) => item.recordCount > 0);
  if (!recordRows.length) return { added: 0, replaced: false };
  const toSingleSource = (row: Row) =>
    row.file
      ? { kind: "texts" as const, texts: [...row.file.records] }
      : {
          kind: "book" as const,
          workspace: row.book!.workspace,
          bookId: row.book!.bookId
        };
  let result: ManualRevisionResult<"importRecords">;
  try {
    result = await api().importRecords({
      ...props.book,
      sourceTitle: recordRows[0]!.title,
      ...(replace ? { replace: true } : {}),
      source:
        recordRows.length === 1
          ? toSingleSource(recordRows[0]!)
          : {
              kind: "batch",
              sources: recordRows.map((row) => ({
                sourceTitle: row.title,
                source: toSingleSource(row)
              }))
            }
    });
  } catch (error) {
    const code = getErrorCode(error);
    if (code === "manual_revisions.limit_reached") {
      uiMessage.error(t("limitReached"));
      return null;
    }
    if (code === "manual_revisions.replace_invalid") {
      uiMessage.error(t("replaceInvalid"));
      return null;
    }
    if (code === "manual_revisions.replace_empty") {
      uiMessage.error(t("replaceEmpty"));
      return null;
    }
    throw error;
  }
  if (result.added || replace) {
    await bridge?.refreshBookData(props.book);
    uiMessage.success(
      t(replace ? "recordsReplaced" : "recordsLoaded", { count: result.added })
    );
  }
  if (result.invalid)
    uiMessage.warning(t("recordsInvalid", { count: result.invalid }));
  return result.invalid ? null : { added: result.added, replaced: replace };
}
const load = () =>
  run(async () => {
    const recordRows = kinds.records
      ? chosen.value.filter((item) => item.recordCount > 0)
      : [];
    const experienceRows = kinds.experience
      ? chosen.value.filter((item) => item.characters > 0)
      : [];
    const shouldReplaceRecords = replaceRecords.value && recordRows.length > 0;
    const shouldReplaceExperience =
      replaceExperienceOption.value &&
      Boolean(props.replaceExperience) &&
      experienceRows.length > 0;
    if (
      shouldReplaceRecords &&
      (props.existingRecordCount ?? 0) > 0 &&
      !(await uiConfirm({
        message: t("confirmReplaceRecords", {
          count: props.existingRecordCount ?? 0
        }),
        confirmLabel: t("confirmReplaceAction"),
        danger: true
      }))
    )
      return;
    if (
      shouldReplaceExperience &&
      (props.experienceDirty || Boolean(props.experience.trim())) &&
      !(await uiConfirm({
        message: t(
          props.experienceDirty
            ? "confirmReplaceUnsavedExperience"
            : "confirmReplaceExperience"
        ),
        confirmLabel: t("confirmReplaceExperienceAction"),
        danger: true
      }))
    )
      return;
    const experiences = await readExperiences();
    const records = kinds.records
      ? await importRecords(shouldReplaceRecords)
      : { added: 0, replaced: false };
    if (records === null) return;
    const experienceChanged =
      shouldReplaceExperience && props.replaceExperience && experiences.length
        ? props.replaceExperience(experiences)
        : props.appendExperience(experiences) > 0;
    if (experienceChanged) {
      uiMessage.success(t("experienceLoaded"));
      emit("loadedExperience");
    } else if (!records.added && !records.replaced)
      uiMessage.info(t("nothingNew"));
    emit("close");
  });
const merge = () =>
  run(async () => {
    const experiences = await readExperiences();
    // The agent reads the saved file, so unsaved text has to be there first.
    if (!(await props.saveExperience())) return;
    if (kinds.records) await importRecords(false);
    await bridge?.mergeExperience(props.book, experiences);
    emit("close");
  });

const shareContent = () => ({
  sourceTitle,
  heading: t("from", { title: sourceTitle }),
  experience: kinds.experience ? props.experience : null,
  recordIds: kinds.records ? props.recordIds : null
});
const quoted = (rows: readonly Row[]) =>
  rows.map(({ title }) => t("quotedTitle", { title })).join("");
const share = () =>
  run(async () => {
    if (kinds.experience && !(await props.saveExperience())) return;
    const content = shareContent();
    const failed: Row[] = [];
    const full: Row[] = [];
    let changed = 0;
    for (const row of chosen.value) {
      const { workspace, bookId } = row.book!;
      const target = { workspace, bookId };
      try {
        const result = await shareManualRevisions(
          api(),
          props.book,
          target,
          content
        );
        if (result.changed) {
          changed += 1;
          await bridge?.refreshBookData(target);
        }
      } catch (error) {
        (getErrorCode(error) === "manual_revisions.limit_reached"
          ? full
          : failed
        ).push(row);
      }
    }
    if (changed) uiMessage.success(t("shared", { count: changed }));
    if (full.length)
      uiMessage.error(
        t("shareLimit", {
          titles: quoted(full),
          limit: MANUAL_REVISION_MAX_RECORDS_PER_BOOK
        })
      );
    if (failed.length)
      uiMessage.error(t("shareFailed", { titles: quoted(failed) }));
    if (!changed && !full.length && !failed.length)
      uiMessage.info(t("sharedAlready"));
    if (!full.length && !failed.length) emit("close");
  });
const exportFile = () =>
  run(async () => {
    if (kinds.experience && !(await props.saveExperience())) return;
    const file = await buildManualRevisionShareFile(
      api(),
      props.book,
      shareContent(),
      locale.value
    );
    if (file.invalid)
      uiMessage.warning(t("recordsInvalid", { count: file.invalid }));
    if (!file.text) return;
    const url = URL.createObjectURL(
      new Blob([file.text], { type: "text/markdown;charset=utf-8" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
</script>
<template>
  <BookManagementChildDialog
    :title="t(loading ? 'loadTitle' : 'shareTitle')"
    :pending="busy"
    @close="emit('close')"
    @submit="loading ? load() : share()"
  >
    <div
      ref="body"
      class="revision-transfer-body"
      :class="{ 'is-drag-over': dragDepth > 0 }"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <div class="revision-transfer-kinds">
        <label>
          <input
            v-model="kinds.experience"
            type="checkbox"
            :disabled="!hasExperience"
          />{{ t("section") }}
        </label>
        <label>
          <input
            v-model="kinds.records"
            type="checkbox"
            :disabled="!hasRecords"
          />{{
            loading
              ? t("kindRecords")
              : t("kindRecordsShared", { count: recordIds.length })
          }}
        </label>
      </div>
      <div
        v-if="loading"
        class="revision-transfer-kinds revision-transfer-replace-row"
      >
        <label>
          <input
            v-model="replaceExperienceOption"
            type="checkbox"
            :disabled="!kinds.experience || !props.replaceExperience"
          />{{ t("replaceExperience") }}
        </label>
        <label>
          <input
            v-model="replaceRecords"
            type="checkbox"
            :disabled="!kinds.records"
          />{{ t("replaceRecords") }}
        </label>
      </div>
      <BookBindingsPicker
        v-model:search="search"
        :label="t(loading ? 'loadTitle' : 'shareTitle')"
        :items="items"
        :selected="selected"
        :search-placeholder="t('searchBooks')"
        :empty-text="emptyText"
        @toggle="toggle"
      />
      <input
        ref="fileInput"
        type="file"
        accept=".md,.markdown,.txt,*/*"
        multiple
        hidden
        :aria-label="t('importFile')"
        @change="pickFiles"
      />
    </div>
    <template #actions>
      <button
        v-if="loading"
        type="button"
        class="dialog-secondary-button revision-transfer-file"
        :disabled="busy"
        @click="triggerImportFile"
      >
        {{ t("importFile") }}
      </button>
      <button
        v-else
        type="button"
        class="dialog-secondary-button revision-transfer-file"
        :disabled="busy || !hasKind"
        @click="exportFile"
      >
        {{ t("exportFile") }}
      </button>
      <button
        type="button"
        class="dialog-secondary-button"
        :disabled="busy"
        @click="emit('close')"
      >
        {{ t("cancel") }}
      </button>
      <button
        v-if="loading"
        type="button"
        class="dialog-secondary-button"
        :disabled="busy || !canMerge"
        @click="merge"
      >
        {{ t("merge") }}
      </button>
      <button
        type="submit"
        class="dialog-primary-button"
        :disabled="busy || !hasKind || !chosen.length"
      >
        {{ t(loading ? "load" : "share") }}
      </button>
    </template>
  </BookManagementChildDialog>
</template>
<style scoped>
.revision-transfer-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: min(340px, 50vh);
  border-radius: 8px;
  transition: outline-color 120ms ease;
}
.revision-transfer-body.is-drag-over {
  outline: 2px dashed var(--accent);
  outline-offset: 4px;
}
.revision-transfer-replace-row {
  padding-top: 2px;
}
.revision-transfer-kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
}
.revision-transfer-kinds label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--text-primary);
  font-size: 0.857143rem;
  cursor: pointer;
}
.revision-transfer-kinds label:has(:disabled) {
  opacity: 0.48;
  cursor: not-allowed;
}
.revision-transfer-kinds input {
  margin: 0;
  accent-color: var(--accent);
  cursor: inherit;
}
.revision-transfer-file {
  margin-inline-end: auto;
}
</style>

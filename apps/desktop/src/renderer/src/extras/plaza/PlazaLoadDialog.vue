<script setup lang="ts">
import { computed, inject, onMounted, reactive, ref, shallowRef } from "vue";
import {
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  type PlazaExperienceDetail
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../api/deepwrite";
import BookBindingsPicker from "../../components/BookBindingsPicker.vue";
import BookManagementChildDialog from "../../components/book-management/BookManagementChildDialog.vue";
import {
  manualRevisionUiKey,
  type ManualRevisionBook
} from "../../composables/manualRevisionUiBridge";
import { getErrorCode } from "../../i18n/errors";
import { uiMessage } from "../../ui-feedback";
import { loadPublishedExperience } from "../../utils/manualRevisionTransfer";
import { plazaT as t, sharedT } from "./plazaLabels";
import { recordsT } from "./records/recordLabels";

const props = defineProps<{ item: PlazaExperienceDetail }>();
const emit = defineEmits<{ close: []; loaded: [] }>();

const bridge = inject(manualRevisionUiKey, null);
const books = bridge?.books() ?? [];
const search = ref("");
const selected = reactive(new Set<string>());
const busy = ref(false);
const records = props.item.records;
const take = reactive({ experience: true, records: records.length > 0 });
const ready = computed(
  () => selected.size > 0 && (take.experience || take.records)
);
const body = ref<HTMLElement>();
const counts = shallowRef<ReadonlyMap<string, number>>(new Map());
onMounted(async () => {
  body.value?.querySelector("input")?.focus();
  const summaries = await deepwriteApi()
    ?.manualRevisions.summarizeBooks({
      books: books.map(({ workspace, bookId }) => ({ workspace, bookId }))
    })
    .catch(() => []);
  counts.value = new Map(
    summaries?.map((item) => [
      `${item.workspace}:${item.bookId}`,
      item.recordCount
    ])
  );
});

const key = ({ workspace, bookId }: ManualRevisionBook) =>
  `${workspace}:${bookId}`;
const items = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return books
    .filter(({ title }) => title.toLocaleLowerCase().includes(query))
    .map((book) => ({
      id: key(book),
      title: book.title,
      tag: book.tag,
      meta: counts.value.get(key(book))
        ? recordsT("recordCount", { count: counts.value.get(key(book))! })
        : undefined
    }));
});

function toggle(id: string): void {
  if (!selected.delete(id)) selected.add(id);
}

const quoted = (items: readonly ManualRevisionBook[]) =>
  items.map(({ title }) => t("quotedTitle", { title })).join("");

async function load(): Promise<void> {
  const api = deepwriteApi()?.manualRevisions;
  if (!api || busy.value || !ready.value) return;
  busy.value = true;
  let changed = 0;
  const failed: ManualRevisionBook[] = [];
  const full: ManualRevisionBook[] = [];
  for (const book of books.filter((item) => selected.has(key(item)))) {
    const target = { workspace: book.workspace, bookId: book.bookId };
    try {
      if (
        await loadPublishedExperience(api, target, {
          title: props.item.title,
          heading: t("from", { title: props.item.title }),
          experience: take.experience ? props.item.content : null,
          records: take.records ? records : null
        })
      ) {
        changed += 1;
        await bridge?.refreshBookData(target);
      }
      selected.delete(key(book));
    } catch (error) {
      (getErrorCode(error) === "manual_revisions.limit_reached"
        ? full
        : failed
      ).push(book);
    }
  }
  busy.value = false;
  if (changed) {
    uiMessage.success(t("loaded", { count: changed }));
    emit("loaded");
  }
  if (full.length)
    uiMessage.error(
      recordsT("bookFull", {
        titles: quoted(full),
        limit: MANUAL_REVISION_MAX_RECORDS_PER_BOOK
      })
    );
  if (failed.length)
    uiMessage.error(t("loadIntoFailed", { titles: quoted(failed) }));
  if (full.length || failed.length) return;
  if (!changed) uiMessage.info(recordsT("loadedAlready"));
  emit("close");
}
</script>

<template>
  <BookManagementChildDialog
    :title="t('loadTitle')"
    :pending="busy"
    @close="emit('close')"
    @submit="load"
  >
    <div ref="body" class="plaza-load-body">
      <div v-if="records.length" class="plaza-load-kinds">
        <label>
          <input v-model="take.experience" type="checkbox" :disabled="busy" />
          {{ recordsT("experienceTab") }}
        </label>
        <label>
          <input v-model="take.records" type="checkbox" :disabled="busy" />
          {{ recordsT("recordsTab", { count: records.length }) }}
        </label>
      </div>
      <BookBindingsPicker
        v-model:search="search"
        :label="t('loadTitle')"
        :items="items"
        :selected="selected"
        :search-placeholder="t('searchBooks')"
        :empty-text="t('noBooks')"
        @toggle="toggle"
      />
    </div>
    <template #actions>
      <button
        type="button"
        class="dialog-secondary-button"
        :disabled="busy"
        @click="emit('close')"
      >
        {{ sharedT("cancel") }}
      </button>
      <button
        type="submit"
        class="dialog-primary-button"
        :disabled="busy || !ready"
      >
        {{ ready ? recordsT("loadInto", { count: selected.size }) : t("load") }}
      </button>
    </template>
  </BookManagementChildDialog>
</template>

<style scoped>
.plaza-load-body {
  display: flex;
  flex-direction: column;
  height: min(380px, 50vh);
}
.plaza-load-kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  margin-bottom: 14px;
}
.plaza-load-kinds label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
</style>

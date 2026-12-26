<script setup lang="ts">
import { computed, inject, onMounted, reactive, ref } from "vue";
import type { PlazaExperienceDetail } from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../api/deepwrite";
import BookBindingsPicker from "../../components/BookBindingsPicker.vue";
import BookManagementChildDialog from "../../components/book-management/BookManagementChildDialog.vue";
import {
  manualRevisionUiKey,
  type ManualRevisionBook
} from "../../composables/manualRevisionUiBridge";
import { uiMessage } from "../../ui-feedback";
import { appendExperienceToBook } from "../../utils/manualRevisionTransfer";
import { plazaT as t, sharedT } from "./plazaLabels";

const props = defineProps<{ item: PlazaExperienceDetail }>();
const emit = defineEmits<{ close: []; loaded: [] }>();

const bridge = inject(manualRevisionUiKey, null);
const books = bridge?.books() ?? [];
const search = ref("");
const selected = reactive(new Set<string>());
const busy = ref(false);
const body = ref<HTMLElement>();
onMounted(() => body.value?.querySelector("input")?.focus());

const key = ({ workspace, bookId }: ManualRevisionBook) =>
  `${workspace}:${bookId}`;
const items = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return books
    .filter(({ title }) => title.toLocaleLowerCase().includes(query))
    .map((book) => ({ id: key(book), title: book.title, tag: book.tag }));
});

function toggle(id: string): void {
  if (!selected.delete(id)) selected.add(id);
}

async function load(): Promise<void> {
  const api = deepwriteApi()?.manualRevisions;
  if (!api || busy.value || selected.size === 0) return;
  busy.value = true;
  let changed = 0;
  const failed: ManualRevisionBook[] = [];
  for (const book of books.filter((item) => selected.has(key(item)))) {
    const target = { workspace: book.workspace, bookId: book.bookId };
    try {
      if (
        await appendExperienceToBook(
          api,
          target,
          props.item.content,
          t("from", { title: props.item.title })
        )
      ) {
        changed += 1;
        await bridge?.refreshBookData(target);
      }
      selected.delete(key(book));
    } catch {
      failed.push(book);
    }
  }
  busy.value = false;
  if (changed) {
    uiMessage.success(t("loaded", { count: changed }));
    emit("loaded");
  }
  if (failed.length) {
    uiMessage.error(
      t("loadIntoFailed", {
        titles: failed.map(({ title }) => t("quotedTitle", { title })).join("")
      })
    );
    return;
  }
  if (!changed) uiMessage.info(t("loadedAlready"));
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
        :disabled="busy || selected.size === 0"
      >
        {{ t("load") }}
      </button>
    </template>
  </BookManagementChildDialog>
</template>

<style scoped>
.plaza-load-body {
  display: flex;
  flex-direction: column;
  height: min(340px, 50vh);
}
</style>

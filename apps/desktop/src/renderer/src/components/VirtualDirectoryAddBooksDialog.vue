<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import { vdirT as t } from "./virtualDirectoryLabels";
import {
  overview,
  addBooks,
  refresh,
  directoryBusy
} from "../stores/virtualDirectoryStore";
const emit = defineEmits<{ close: [] }>();
const chosen = ref<string[]>([]);
const books = computed(() =>
  overview.value?.availableBooks.filter((b) => !b.alreadyMapped)
);
onMounted(() => {
  void refresh();
});
async function submit() {
  if (await addBooks(chosen.value)) emit("close");
}
</script>

<template>
  <VirtualDirectoryDialog :title="t('add')" @close="emit('close')">
    <div v-if="!books?.length" class="vdir-empty-books">
      {{ t("noAvailable") }}
    </div>
    <div class="picker-list">
      <label v-for="book in books" :key="book.bookId" class="picker-row">
        <input v-model="chosen" type="checkbox" :value="book.bookId" />
        <span class="settings-item-text">
          <strong
            >{{ book.title }}
            <span class="vdir-genre-tag">{{ t(book.bookType) }}</span>
          </strong>
          <small
            >{{ overview?.rootPath }}/{{ book.suggestedFolderName }}/</small
          >
        </span>
      </label>
    </div>
    <template #actions>
      <button
        type="button"
        class="dialog-secondary-button"
        @click="emit('close')"
      >
        {{ t("cancel") }}
      </button>

      <button
        class="dialog-primary-button"
        type="button"
        :disabled="directoryBusy || !chosen.length"
        @click="submit"
      >
        {{ t("add") }}
      </button>
    </template>
  </VirtualDirectoryDialog>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./virtual-directory.css"></style>

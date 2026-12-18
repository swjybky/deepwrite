<script setup lang="ts">
import { shallowRef } from "vue";
import type { VirtualDirectoryBookPreview } from "@deepwrite/contracts";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import { vdirT as t } from "./virtualDirectoryLabels";
import { openBookFolder, copyPrompt } from "../stores/virtualDirectoryStore";
const props = defineProps<{ preview: VirtualDirectoryBookPreview }>();
const emit = defineEmits<{ close: [] }>();
const selected = shallowRef(props.preview.groups[0]?.files[0]);
</script>

<template>
  <VirtualDirectoryDialog
    wide
    :title="`${t('preview')} · ${preview.title}`"
    :path="preview.folderPath"
    @close="emit('close')"
  >
    <div class="vdir-preview-split">
      <div class="vdir-tree-pane">
        <template v-for="group in preview.groups" :key="group.title">
          <div class="vdir-tree-group-title">
            {{ group.title === "root" ? t("root") : group.title }}
          </div>
          <button
            v-for="file in group.files"
            :key="file.path"
            type="button"
            class="vdir-tree-item"
            :class="{ 'is-selected': selected?.path === file.path }"
            @click="selected = file"
          >
            <span class="vdir-tree-path">{{ file.path }}</span
            ><span
              class="vdir-tree-badge"
              :class="
                file.badge === 'editable'
                  ? 'is-rw'
                  : file.badge === 'readonly'
                    ? 'is-ro'
                    : 'is-active'
              "
              >{{ t(file.badge) }}</span
            >
          </button>
        </template>
      </div>
      <div v-if="selected" class="vdir-file-pane">
        <div class="vdir-file-header">
          <code>{{ selected.path }}</code>
          <span class="vdir-file-meta">{{ t(selected.badge) }}</span>
        </div>
        <pre class="vdir-file-content">{{ selected.content }}</pre>
      </div>
    </div>
    <template #actions>
      <button
        type="button"
        class="dialog-secondary-button"
        @click="openBookFolder(preview.bookId)"
      >
        {{ t("open") }}
      </button>
      <button
        type="button"
        class="dialog-primary-button"
        @click="copyPrompt(preview.bookId)"
      >
        {{ t("copy") }}
      </button>
    </template>
  </VirtualDirectoryDialog>
</template>
<style scoped src="./virtual-directory.css"></style>

<script setup lang="ts">
import { computed, ref } from "vue";
import {
  WEMEDIA_STAGE_MAX_COUNT,
  type WeMediaBook,
  type WeMediaStage,
  type WeMediaStageMutation
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { wm, stageLabel } from "../i18n/weMedia";
import { createScopedTranslator } from "../i18n";
import { countDocumentCharacters } from "../utils/bookImageText";
import { uiMessage } from "../ui-feedback";
import { formatError } from "../i18n/errors";
import { useRowOrderDrag } from "../composables/useRowOrderDrag";
import BookManagementRowActions from "./book-management/BookManagementRowActions.vue";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import BookManagementChildDialog from "./book-management/BookManagementChildDialog.vue";
import BookManagementDialog, {
  type BookManagementSection
} from "./book-management/BookManagementDialog.vue";
import WritingContextPanel, {
  type WritingContextSaveCompletion
} from "./WritingContextPanel.vue";
import type { DialogMutationCompletion } from "./WorkspaceDialogLayer.types";
const t = createScopedTranslator("components.plotStructureDialog");
const contextT = createScopedTranslator("components.writingContextPanel");
const props = defineProps<{
  book: WeMediaBook;
  pending: boolean;
  childOpen: boolean;
  writingContext: string | null;
  writingContextLoading: boolean;
  writingContextPending: boolean;
}>();
const emit = defineEmits<{
  close: [];
  openRename: [bookId: string];
  mutation: [
    mutation: WeMediaStageMutation,
    completion: DialogMutationCompletion
  ];
  saveWritingContext: [
    content: string,
    completion: WritingContextSaveCompletion
  ];
}>();
const rows = computed(() => props.book.stages);
const active = ref<"stages" | "context">("stages");
const mode = ref<"create" | "edit" | "delete">();
const selected = ref<WeMediaStage>();
const title = ref("");
const description = ref("");
const count = ref(0);
const reading = ref(false);
const writingContextPanel = ref<InstanceType<typeof WritingContextPanel>>();
const locked = computed(
  () => props.pending || props.writingContextPending || reading.value
);
const sections = computed<BookManagementSection<typeof active.value>[]>(() => [
  {
    id: "stages",
    group: "structure",
    icon: "outline",
    badge: rows.value.filter((s) => s.enabled).length + "/" + rows.value.length,
    label: wm("structure"),
    description: wm("summary")
  },
  {
    id: "context",
    group: "context",
    icon: "file",
    label: wm("context"),
    description: contextT(
      "storeLastingCreativeMethodsAndConstraintsForThisWork"
    )
  }
]);
async function navigate(to: "close" | "rename" | "stages" | "context") {
  if (locked.value || mode.value || props.childOpen) return;
  if (
    writingContextPanel.value &&
    !(await writingContextPanel.value.flushIfNeeded())
  )
    return;
  if (to === "close") emit("close");
  else if (to === "rename") emit("openRename", props.book.id);
  else active.value = to;
}
function edit(stage?: WeMediaStage) {
  if (locked.value || (!stage && rows.value.length >= WEMEDIA_STAGE_MAX_COUNT))
    return;
  selected.value = stage;
  title.value = stage?.title ?? "";
  description.value = stage?.description ?? "";
  mode.value = stage ? "edit" : "create";
}
async function remove(stage: WeMediaStage) {
  if (locked.value || stage.builtin) return;
  reading.value = true;
  try {
    const source = props.book.documents.find((doc) => doc.id === stage.id)!;
    const content =
      "contentBytes" in source
        ? (
            await deepwriteApi()!.catalog.readDocument({
              projectId: props.book.id,
              target: "document",
              documentId: stage.id
            })
          ).content
        : source.content;
    count.value = countDocumentCharacters(content);
    selected.value = stage;
    mode.value = "delete";
  } catch (error) {
    uiMessage.error(formatError(error, wm("failed")));
  } finally {
    reading.value = false;
  }
}
function mutate(mutation: WeMediaStageMutation) {
  if (locked.value) return;
  emit("mutation", mutation, {
    succeed() {
      mode.value = undefined;
    },
    fail() {}
  });
}
function submit() {
  const stage = selected.value;
  if (mode.value === "delete") {
    if (stage && !stage.builtin)
      mutate({ action: "delete", stageId: stage.id });
    return;
  }
  const fields = {
    title: title.value.trim(),
    description: description.value.trim()
  };
  if (!fields.title || !fields.description) return;
  if (
    rows.value.some(
      (row) => row.id !== stage?.id && row.title.trim() === fields.title
    )
  ) {
    uiMessage.warning(wm("duplicate"));
    return;
  }
  mutate(
    stage
      ? { action: "update", stageId: stage.id, ...fields }
      : { action: "create", ...fields }
  );
}
const canReorderStages = computed(
  () =>
    !locked.value && !props.childOpen && !mode.value && rows.value.length > 1
);
const stageOrderDrag = useRowOrderDrag<string>(
  "data-plot-stage-id",
  "button, input",
  (stageId) => {
    if (!canReorderStages.value) return;
    const currentRows = rows.value;
    const sourceIndex = currentRows.findIndex((stage) => stage.id === stageId);
    if (sourceIndex < 0) return;
    return {
      findTarget: (id) =>
        canReorderStages.value &&
        rows.value === currentRows &&
        id !== stageId &&
        currentRows.some((stage) => stage.id === id)
          ? id
          : undefined,
      canDrop: (anchorId, position) => {
        const targetIndex = currentRows.findIndex(
          (stage) => stage.id === anchorId
        );
        return !(
          targetIndex < 0 ||
          (position === "before" && sourceIndex + 1 === targetIndex) ||
          (position === "after" && targetIndex + 1 === sourceIndex)
        );
      },
      drop: (anchorId, position) => {
        mutate({ action: "reorder", stageId, anchorId, position });
      }
    };
  }
);
</script>
<template>
  <BookManagementDialog
    open
    :book-title="book.title"
    :revision-book="{ workspace: 'wemedia', bookId: book.id }"
    :book-type="wm('label')"
    :sections="sections"
    :active="active"
    :pending="locked"
    :child-open="childOpen || Boolean(mode)"
    @close="navigate('close')"
    @rename="navigate('rename')"
    @select="navigate"
  >
    <template #actions
      ><button
        v-if="active === 'stages'"
        class="dialog-primary-button"
        type="button"
        :disabled="locked || rows.length >= WEMEDIA_STAGE_MAX_COUNT"
        @click="edit()"
      >
        {{ wm("newStage") }}
      </button></template
    >
    <template v-if="active === 'stages'">
      <ol
        class="book-management-list"
        :class="{ 'plot-stages-reorderable': canReorderStages }"
        @pointerdown="stageOrderDrag.start"
        @click.capture="stageOrderDrag.click"
      >
        <li
          v-for="(stage, index) in rows"
          :key="stage.id"
          class="book-management-row plot-structure-stage"
          :class="{ 'is-disabled-structure': !stage.enabled }"
          :data-plot-stage-id="stage.id"
        >
          <AgentTeamSwitch
            :model-value="stage.enabled"
            :disabled="locked || stage.id === 'body'"
            :label="
              t('stageToggleLabel', {
                action: stage.enabled ? t('disableStage') : t('enable'),
                name: stageLabel(stage)
              })
            "
            @update:model-value="
              stage.id !== 'body' &&
              mutate({ action: 'toggle', stageId: stage.id, enabled: $event })
            "
          />
          <div class="book-management-copy">
            <div class="book-management-title-row">
              <strong :title="stageLabel(stage)">{{
                stageLabel(stage)
              }}</strong>
              <span v-if="stage.builtin" class="book-management-label">
                {{ t("default") }}
              </span>
              <span
                v-if="!stage.enabled"
                class="book-management-label is-disabled-pill"
              >
                {{ t("disabledTag") }}
              </span>
            </div>
            <span>{{ stageLabel(stage, "description") }}</span>
          </div>
          <BookManagementRowActions
            :title="stageLabel(stage)"
            :pending="locked"
            :up-disabled="index === 0"
            :down-disabled="index === rows.length - 1"
            :delete-disabled="stage.builtin"
            @move="
              mutate({ action: 'move', stageId: stage.id, direction: $event })
            "
            @edit="edit(stage)"
            @delete="remove(stage)"
          />
        </li>
      </ol>

      <p class="book-management-note">
        {{ wm("local") }}
      </p>
    </template>
    <WritingContextPanel
      v-else
      :key="book.id"
      ref="writingContextPanel"
      :content="writingContext"
      :loading="writingContextLoading"
      :pending="writingContextPending"
      :workspace-type="book.bookType"
      @save="
        (content, completion) => emit('saveWritingContext', content, completion)
      "
    />

    <BookManagementChildDialog
      v-if="mode"
      :title="
        mode === 'delete'
          ? wm('deleteStage')
          : mode === 'edit'
            ? wm('editStage')
            : wm('newStage')
      "
      :pending="locked"
      :confirm="mode === 'delete'"
      @close="mode = undefined"
      @submit="submit"
    >
      <template v-if="mode === 'delete' && selected && !selected.builtin">
        <p class="dialog-description">
          {{ wm("remove", { name: selected.title }) }}
        </p>
        <p v-if="count" class="book-management-note">
          {{ wm("nonempty", { count }) }}
        </p>
      </template>
      <template v-else>
        <label class="book-management-field"
          ><span>{{ wm("stageName") }}</span
          ><input
            v-model="title"
            maxlength="60"
            autocomplete="off"
            autofocus
            required
        /></label>
        <label class="book-management-field"
          ><span>{{ wm("description") }}</span
          ><textarea v-model="description" maxlength="2000" rows="7" required />
        </label>
      </template>
      <template #actions>
        <button
          class="dialog-secondary-button"
          type="button"
          :disabled="locked"
          @click="mode = undefined"
        >
          {{ t("cancel") }}
        </button>
        <button
          class="dialog-primary-button"
          :class="{ 'is-danger': mode === 'delete' }"
          type="submit"
          :disabled="
            locked ||
            (mode !== 'delete' && (!title.trim() || !description.trim()))
          "
        >
          {{
            mode === "delete"
              ? wm("deleteStage")
              : mode === "edit"
                ? t("saveChanges")
                : t("create")
          }}
        </button>
      </template>
    </BookManagementChildDialog>
    <slot name="child" />
  </BookManagementDialog>
</template>
<style scoped>
.plot-stages-reorderable .plot-structure-stage {
  cursor: grab;
  user-select: none;
}
</style>

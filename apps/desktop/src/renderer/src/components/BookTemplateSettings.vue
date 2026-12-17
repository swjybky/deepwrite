<script setup lang="ts">
import { wm } from "../i18n/weMedia";
import { genreLabel } from "./catalogLabels";
import { useWorkspaceAgentEditor } from "../composables/useWorkspaceAgentEditor";
import { uiMessage } from "../ui-feedback";
import { formatError } from "../i18n/errors";
import { registerFeatureMessages } from "../i18n";
import bookTemplateSettingsZh from "../i18n/messages/components/bookTemplateSettings/zh-CN";
import bookTemplateSettingsEn from "../i18n/messages/components/bookTemplateSettings/en-US";
import { computed, ref, watch } from "vue";
import type { BookTemplate, SaveBookTemplateInput } from "@deepwrite/contracts";
import BookTemplateEditor from "./BookTemplateEditor.vue";
import type { useBookTemplates } from "../composables/useBookTemplates";

const t = registerFeatureMessages("components.bookTemplateSettings", {
  "zh-CN": bookTemplateSettingsZh,
  "en-US": bookTemplateSettingsEn
});
type TemplateType = "short" | "script" | "wemedia";
const props = defineProps<{
  source: ReturnType<typeof useBookTemplates>;
  initialType?: BookTemplate["configuration"]["workspaceType"] | undefined;
}>();
const emit = defineEmits<{
  back: [];
  saved: [id: string];
  deleted: [id: string];
}>();
const { templates, catalog, saving, save, remove } = props.source;
const workspaceType = ref<TemplateType>(
  props.initialType === "script" || props.initialType === "wemedia"
    ? props.initialType
    : "short"
);
const tabs = computed(
  () =>
    [
      { type: "short", label: t("shortStory") },
      { type: "script", label: t("screenplay") },
      { type: "wemedia", label: wm("type") }
    ] as const
);
const items = computed(() =>
  templates.value.filter(
    (item) => item.configuration.workspaceType === workspaceType.value
  )
);
const editor = useWorkspaceAgentEditor();
const defaultStageIds = ref<string[]>([]);
const loading = ref(false);
const editing = ref<BookTemplate | null | undefined>(undefined);
const deleting = ref<BookTemplate | null>(null);
const newButton = ref<HTMLButtonElement>();
const cancelDelete = ref<HTMLButtonElement>();

watch(
  [editing, deleting],
  () => {
    if (deleting.value) cancelDelete.value?.focus();
    else if (editing.value === undefined) newButton.value?.focus();
  },
  { flush: "post" }
);

async function createTemplate() {
  if (workspaceType.value === "short") {
    loading.value = true;
    try {
      const settings = await editor.load("short");
      if (settings?.workspaceType !== "short")
        throw new Error(t("loadDefaultsFailed"));
      defaultStageIds.value = settings.defaultPlotStageIds;
    } catch (error) {
      uiMessage.error(formatError(error, t("loadDefaultsFailed")));
      return;
    } finally {
      loading.value = false;
    }
  }
  editing.value = null;
}
async function saveTemplate(input: SaveBookTemplateInput) {
  const saved = await save(input);
  if (saved) {
    emit("saved", saved.id);
    editing.value = undefined;
  }
}
async function deleteTemplate() {
  if (deleting.value && (await remove(deleting.value.id))) {
    emit("deleted", deleting.value.id);
    deleting.value = null;
  }
}
</script>
<template>
  <section
    class="dialog-content book-template-settings"
    :aria-label="t('manageTemplates')"
  >
    <div class="template-settings-heading">
      <div class="template-tabs" role="tablist" :aria-label="t('templateType')">
        <button
          v-for="tab in tabs"
          :key="tab.type"
          type="button"
          role="tab"
          :disabled="loading || saving"
          :aria-selected="workspaceType === tab.type"
          @click="workspaceType = tab.type"
        >
          {{ tab.label }}
        </button>
      </div>
      <button
        ref="newButton"
        type="button"
        class="dialog-primary-button"
        :disabled="loading || saving || !catalog"
        @click="createTemplate"
      >
        {{ t("newTemplate") }}
      </button>
    </div>
    <p>
      {{
        workspaceType === "wemedia"
          ? wm("templateDescription")
          : t("saveGenreCharacterStylePlotStagesAndLibraryLinks")
      }}
    </p>
    <p v-if="!items.length">
      {{ t("noTemplatesConfiguredYet") }}
    </p>
    <ul v-else class="book-template-list">
      <li v-for="item in items" :key="item.id">
        <div>
          <strong>{{ item.configuration.name }}</strong>
          <small v-if="item.configuration.workspaceType === 'wemedia'">{{
            genreLabel(item.configuration.genre)
          }}</small
          ><small v-else-if="item.configuration.workspaceType !== 'academic'"
            >{{ genreLabel(item.configuration.genre) }} ·
            {{
              item.configuration.characterFormat === "text"
                ? t("textStyle")
                : t("entryStyle")
            }}</small
          >
        </div>
        <button
          class="dialog-secondary-button"
          :disabled="loading || saving"
          @click="editing = item"
        >
          {{ t("edit") }}</button
        ><button
          class="dialog-secondary-button"
          :disabled="loading || saving"
          @click="deleting = item"
        >
          {{ t("delete") }}
        </button>
      </li>
    </ul>
    <div class="dialog-actions">
      <button
        type="button"
        class="dialog-secondary-button"
        :disabled="saving"
        @click="emit('back')"
      >
        {{ t("back") }}
      </button>
    </div>
    <BookTemplateEditor
      v-if="editing !== undefined && catalog"
      :workspace-type="workspaceType"
      :template="editing ?? undefined"
      :catalog="catalog"
      :default-stage-ids="defaultStageIds"
      :saving="saving"
      @close="editing = undefined"
      @save="saveTemplate"
    />
    <Teleport to="body"
      ><div
        v-if="deleting"
        class="dialog-backdrop"
        @keydown.esc.stop="!saving && (deleting = null)"
      >
        <section
          class="workspace-dialog book-template-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-template-title"
        >
          <header>
            <h2 id="delete-template-title">
              {{ t("deleteTemplate") }}
            </h2>
          </header>
          <div class="dialog-content book-template-form">
            <p>
              {{
                t("deleteTemplateExistingWorksWillNotBeMessage", {
                  arg0: deleting.configuration.name ?? ""
                })
              }}
            </p>
            <div class="dialog-actions">
              <button
                ref="cancelDelete"
                class="dialog-secondary-button"
                :disabled="saving"
                @click="deleting = null"
              >
                {{ t("cancel") }}</button
              ><button
                class="template-danger-button"
                :disabled="saving"
                @click="deleteTemplate"
              >
                {{ saving ? t("deleting") : t("deleteTemplate") }}
              </button>
            </div>
          </div>
        </section>
      </div></Teleport
    >
  </section>
</template>
<style src="./book-template.css"></style>

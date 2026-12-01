<script setup lang="ts">
import type { ModelConfig } from "@deepwrite/contracts/renderer";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import { locale } from "../../i18n";
import AnalysisPageShell from "../analysis-ui/AnalysisPageShell.vue";
import DwPresetInfoTab from "./DwPresetInfoTab.vue";
import DwPresetModesTab from "./DwPresetModesTab.vue";
import DwPresetPartsTab from "./DwPresetPartsTab.vue";
import DwPresetPersonaTab from "./DwPresetPersonaTab.vue";
import DwPresetTestTab from "./DwPresetTestTab.vue";
import type { DwPresetTab } from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";
import { useDwPresetTest } from "./useDwPresetTest";
import { useDwPresetWorkbench } from "./useDwPresetWorkbench";
import "./dw-preset.css";

withDefaults(defineProps<{ models?: readonly ModelConfig[] }>(), {
  models: () => []
});

const workbench = useDwPresetWorkbench();
const {
  summaries,
  invalid,
  trash,
  loaded,
  selectedId,
  draft,
  dirty,
  saving,
  busy,
  conflict
} = workbench;

const test = useDwPresetTest(() => draft.value);
const tab = ref<DwPresetTab>("persona");
const creating = ref(false);
const newName = ref("");
const nameInput = ref<HTMLInputElement | null>(null);

const tabs = computed(() => [
  { id: "persona" as const, label: t("tabPersona"), count: null },
  {
    id: "parts" as const,
    label: t("tabParts"),
    count: draft.value?.groups.length ?? null
  },
  {
    id: "modes" as const,
    label: t("tabModes"),
    count: draft.value?.modes.length ?? null
  },
  { id: "test" as const, label: t("tabTest"), count: null },
  { id: "info" as const, label: t("tabInfo"), count: null }
]);
const splitTab = computed(() => ["parts", "modes", "test"].includes(tab.value));
const menuOpen = ref(false);
const menuAnchor = ref<HTMLElement | null>(null);

function closeOnOutside(event: PointerEvent): void {
  if (!menuAnchor.value?.contains(event.target as Node)) menuOpen.value = false;
}
watch(menuOpen, (open) => {
  if (open) document.addEventListener("pointerdown", closeOnOutside);
  else document.removeEventListener("pointerdown", closeOnOutside);
});
onBeforeUnmount(() =>
  document.removeEventListener("pointerdown", closeOnOutside)
);

function runMenu(action: () => unknown): void {
  menuOpen.value = false;
  void action();
}
const others = computed(() =>
  summaries.value.filter(({ id }) => id !== selectedId.value)
);

watch(selectedId, () => {
  tab.value = "persona";
  test.reset();
});

async function startCreate(): Promise<void> {
  creating.value = true;
  await nextTick();
  nameInput.value?.focus();
}

function cancelCreate(): void {
  creating.value = false;
  newName.value = "";
}

async function submitCreate(): Promise<void> {
  const name = newName.value.trim();
  if (!name) return;
  if (await workbench.createPreset(name)) cancelCreate();
}

async function save(): Promise<void> {
  const issue = await workbench.save();
  if (issue) tab.value = issue.tab;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(locale.value, {
    dateStyle: "short",
    timeStyle: "short"
  });
}
</script>

<template>
  <AnalysisPageShell
    class="dw-preset-page"
    :title="t('title')"
    :description="t('description')"
  >
    <div class="dw-layout">
      <aside class="dw-library" :aria-label="t('library')">
        <header class="dw-library-head">
          <h2>{{ t("library") }}</h2>
          <span class="dw-count">{{ summaries.length }}</span>
          <button
            type="button"
            class="dw-icon-button"
            :disabled="busy"
            :aria-label="t('importJson')"
            :title="t('importJson')"
            @click="workbench.importFile"
          >
            <AppIcon name="download" :size="15" />
          </button>
          <button
            type="button"
            class="dw-small-button"
            :disabled="busy || creating"
            :title="t('newPreset')"
            @click="startCreate"
          >
            <AppIcon name="plus" :size="14" />{{ t("newShort") }}
          </button>
        </header>
        <form v-if="creating" class="dw-create" @submit.prevent="submitCreate">
          <input
            ref="nameInput"
            v-model="newName"
            class="dw-input"
            type="text"
            maxlength="80"
            :placeholder="t('newPresetName')"
            :aria-label="t('newPresetName')"
            @keydown.esc="cancelCreate"
          />
          <button
            type="submit"
            class="dw-primary-button"
            :disabled="busy || !newName.trim()"
          >
            {{ t("create") }}
          </button>
          <button type="button" @click="cancelCreate">{{ t("cancel") }}</button>
        </form>

        <p v-if="loaded && !summaries.length" class="dw-empty">
          {{ t("libraryEmpty") }}
        </p>
        <ul class="dw-library-list">
          <li v-for="item in summaries" :key="item.id">
            <button
              type="button"
              class="dw-library-item"
              :class="{ 'is-selected': item.id === selectedId }"
              :aria-current="item.id === selectedId ? 'true' : undefined"
              :title="item.description || item.name"
              @click="workbench.select(item.id)"
            >
              <span class="dw-library-name">
                <strong>{{ item.name }}</strong>
                <i
                  v-if="item.id === selectedId && dirty"
                  class="dw-dirty-dot"
                  :title="t('unsaved')"
                />
              </span>
              <span class="dw-library-meta">{{
                t("libraryItemMeta", {
                  persona: item.personaName,
                  version: item.version,
                  modes: item.modeCount
                })
              }}</span>
            </button>
          </li>
        </ul>

        <details v-if="invalid.length" class="dw-fold">
          <summary>{{ t("invalidFiles", { count: invalid.length }) }}</summary>
          <ul class="dw-fold-list">
            <li v-for="file in invalid" :key="file.fileName">
              <code>{{ file.fileName }}</code>
              <small>{{ file.reason }}</small>
            </li>
          </ul>
        </details>

        <details class="dw-fold dw-library-trash">
          <summary>
            <AppIcon name="trash" :size="14" />
            {{ t("recentlyDeleted", { count: trash.length }) }}
          </summary>
          <p v-if="!trash.length" class="dw-muted">{{ t("trashEmpty") }}</p>
          <ul class="dw-fold-list">
            <li
              v-for="item in trash"
              :key="item.fileName"
              class="dw-trash-item"
            >
              <span>
                <strong :title="item.name">{{ item.name }}</strong>
                <small>{{ formatTime(item.deletedAt) }}</small>
              </span>
              <button
                type="button"
                class="dw-small-button"
                :disabled="busy"
                @click="workbench.restore(item)"
              >
                {{ t("restore") }}
              </button>
            </li>
          </ul>
        </details>
      </aside>

      <section class="dw-editor" :aria-label="t('editor')">
        <p v-if="!draft" class="dw-empty dw-editor-empty">
          {{ t("selectPrompt") }}
        </p>
        <template v-else>
          <header class="dw-editor-head">
            <div class="dw-editor-title">
              <h2>
                <span>{{ draft.name }}</span>
                <code class="dw-version">v{{ draft.version }}</code>
              </h2>
              <p>
                {{
                  t("presetMeta", {
                    persona: draft.persona.name,
                    groups: draft.groups.length,
                    modes: draft.modes.length
                  })
                }}
              </p>
            </div>
            <div class="dw-editor-actions">
              <span
                class="dw-save-status"
                :class="{ 'is-dirty': dirty }"
                role="status"
              >
                <i aria-hidden="true" />
                {{ dirty ? t("unsaved") : t("allSaved") }}
              </span>
              <button
                v-if="dirty"
                type="button"
                class="dw-link-button"
                @click="workbench.discard"
              >
                {{ t("discardChanges") }}
              </button>
              <button
                type="button"
                class="dw-primary-button"
                :disabled="!dirty || saving"
                @click="save"
              >
                <AppIcon name="save" :size="15" />
                {{ saving ? t("saving") : t("save") }}
              </button>
              <div ref="menuAnchor" class="dw-menu-anchor">
                <button
                  type="button"
                  class="dw-square-button"
                  aria-haspopup="menu"
                  :aria-expanded="menuOpen"
                  :aria-label="t('moreActions')"
                  :title="t('moreActions')"
                  @click="menuOpen = !menuOpen"
                >
                  <AppIcon name="more" :size="16" />
                </button>
                <div
                  v-if="menuOpen"
                  class="tree-node-action-menu"
                  role="menu"
                  @keydown.esc="menuOpen = false"
                >
                  <button
                    type="button"
                    class="tree-node-action-menu-item"
                    role="menuitem"
                    :disabled="busy"
                    @click="runMenu(workbench.duplicate)"
                  >
                    <AppIcon name="copy" :size="16" />
                    <span>{{ t("duplicate") }}</span>
                  </button>
                  <button
                    type="button"
                    class="tree-node-action-menu-item"
                    role="menuitem"
                    :disabled="busy"
                    @click="runMenu(workbench.exportCurrent)"
                  >
                    <AppIcon name="external" :size="16" />
                    <span>{{ t("export") }}</span>
                  </button>
                  <div class="tree-node-action-menu-divider" />
                  <button
                    type="button"
                    class="tree-node-action-menu-item is-danger"
                    role="menuitem"
                    :disabled="busy"
                    @click="runMenu(workbench.remove)"
                  >
                    <AppIcon name="trash" :size="16" />
                    <span>{{ t("delete") }}</span>
                  </button>
                </div>
              </div>
            </div>
          </header>
          <div v-if="conflict" class="dw-conflict" role="alert">
            <span>{{ t("conflictBanner") }}</span>
            <button type="button" @click="workbench.reload">
              {{ t("reload") }}
            </button>
          </div>
          <div class="dw-tabbar">
            <div class="dw-tabs" role="tablist" :aria-label="t('editor')">
              <button
                v-for="item in tabs"
                :key="item.id"
                type="button"
                role="tab"
                class="dw-tab"
                :class="{ 'is-selected': tab === item.id }"
                :aria-selected="tab === item.id"
                @click="tab = item.id"
              >
                {{ item.label }}
                <span v-if="item.count !== null" class="dw-tab-count">{{
                  item.count
                }}</span>
              </button>
            </div>
          </div>

          <div class="dw-editor-body" :class="{ 'is-split': splitTab }">
            <DwPresetPersonaTab
              v-if="tab === 'persona'"
              :preset="draft"
              @change="workbench.setDraft"
            />
            <DwPresetPartsTab
              v-else-if="tab === 'parts'"
              :preset="draft"
              :others="others"
              :load-preset="workbench.loadPreset"
              @change="workbench.setDraft"
            />
            <DwPresetModesTab
              v-else-if="tab === 'modes'"
              :preset="draft"
              @change="workbench.setDraft"
            />
            <DwPresetTestTab
              v-else-if="tab === 'test'"
              :preset="draft"
              :test="test"
              :models="models"
              @change="workbench.setDraft"
            />
            <DwPresetInfoTab
              v-else
              :preset="draft"
              @change="workbench.setDraft"
            />
          </div>
        </template>
      </section>
    </div>
  </AnalysisPageShell>
</template>

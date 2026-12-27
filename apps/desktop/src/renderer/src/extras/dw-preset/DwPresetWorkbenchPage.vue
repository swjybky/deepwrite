<script setup lang="ts">
import type {
  DwPresetTrashItem,
  ModelConfig
} from "@deepwrite/contracts/renderer";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import { optionalUiStorage } from "../../utils/uiStorage";
import PopupSelect from "../../components/PopupSelect.vue";
import DwPresetCreateDialog from "./DwPresetCreateDialog.vue";
import DwPresetInfoTab from "./DwPresetInfoTab.vue";
import DwPresetModesTab from "./DwPresetModesTab.vue";
import DwPresetPartsTab from "./DwPresetPartsTab.vue";
import DwPresetPersonaTab from "./DwPresetPersonaTab.vue";
import DwPresetTestTab from "./DwPresetTestTab.vue";
import DwPresetTrashDialog from "./DwPresetTrashDialog.vue";
import type { DwPresetPartFocus, DwPresetTab } from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";
import { useDwPresetTest } from "./useDwPresetTest";
import { useDwPresetWorkbench } from "./useDwPresetWorkbench";
import "./dw-preset.css";

withDefaults(
  defineProps<{
    models?: readonly ModelConfig[];
    defaultModelId?: string | null;
  }>(),
  {
    models: () => [],
    defaultModelId: null
  }
);

/** Below this the library and the editor's own split cannot both fit. */
const DOCK_MIN_WIDTH = 876;
const LIBRARY_PREF_KEY = "deepwrite.dwPreset.libraryPinned";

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
const partsFocus = ref<DwPresetPartFocus | null>(null);
const creating = ref(false);
const trashOpen = ref(false);
const menuOpen = ref(false);
const menuAnchor = ref<HTMLElement | null>(null);
const root = ref<HTMLElement | null>(null);

function readPinned(): boolean {
  try {
    return optionalUiStorage()?.getItem(LIBRARY_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}
const pinned = ref(readPinned());
const narrow = ref(false);
const drawerOpen = ref(false);
const docked = computed(() => pinned.value && !narrow.value);
const libraryShown = computed(() =>
  narrow.value ? drawerOpen.value : pinned.value
);

function toggleLibrary(): void {
  if (narrow.value) {
    drawerOpen.value = !drawerOpen.value;
    return;
  }
  pinned.value = !pinned.value;
  try {
    optionalUiStorage()?.setItem(LIBRARY_PREF_KEY, pinned.value ? "1" : "0");
  } catch {
    // The preference is a convenience; the toggle still works this session.
  }
}

let observer: ResizeObserver | undefined;
onMounted(() => {
  if (!root.value || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(([entry]) => {
    narrow.value = (entry?.contentRect.width ?? Infinity) < DOCK_MIN_WIDTH;
  });
  observer.observe(root.value);
});
watch(narrow, () => (drawerOpen.value = false));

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
const presetOptions = computed(() =>
  summaries.value.map((item) => ({
    value: item.id,
    label: item.name,
    description: t("libraryItemMeta", {
      persona: item.personaName,
      version: item.version,
      modes: item.modeCount
    })
  }))
);
const others = computed(() =>
  summaries.value.filter(({ id }) => id !== selectedId.value)
);
const saveKey = globalThis.navigator?.userAgent.includes("Mac")
  ? "⌘S"
  : "Ctrl+S";

function closeOnOutside(event: PointerEvent): void {
  if (!menuAnchor.value?.contains(event.target as Node)) menuOpen.value = false;
}
watch(menuOpen, (open) => {
  if (open) document.addEventListener("pointerdown", closeOnOutside);
  else document.removeEventListener("pointerdown", closeOnOutside);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", closeOnOutside);
  observer?.disconnect();
});

function runMenu(action: () => unknown): void {
  menuOpen.value = false;
  void action();
}

// Switching presets keeps the tab: comparing the same page across presets is
// the common reason to switch.
watch(selectedId, () => {
  partsFocus.value = null;
  test.reset();
});

async function choose(id: string): Promise<void> {
  drawerOpen.value = false;
  await workbench.select(id);
}

async function create(name: string, description: string): Promise<void> {
  if (await workbench.createPreset(name, description)) creating.value = false;
}

async function save(): Promise<void> {
  const issue = await workbench.save();
  if (issue) tab.value = issue.tab;
}

function restore(item: DwPresetTrashItem): void {
  trashOpen.value = false;
  void workbench.restore(item);
}

function onKeydown(event: KeyboardEvent): void {
  if (
    !(event.metaKey || event.ctrlKey) ||
    event.altKey ||
    event.key.toLowerCase() !== "s"
  )
    return;
  event.preventDefault();
  if (dirty.value && !saving.value) void save();
}

function editVariant(groupId: string, variantId: string | null): void {
  partsFocus.value = { groupId, variantId, nonce: Date.now() };
  tab.value = "parts";
}
</script>

<template>
  <section
    ref="root"
    class="dw-preset-page"
    :class="{ 'is-narrow': narrow, 'is-docked': docked }"
    :aria-label="t('title')"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <header class="dw-page-head">
      <h1>{{ t("pageTitle") }}</h1>
      <button
        type="button"
        class="dw-button"
        :disabled="busy"
        @click="workbench.importFile"
      >
        <AppIcon name="download" :size="15" />{{ t("importJson") }}
      </button>
      <button
        type="button"
        class="dw-primary-button"
        :disabled="busy"
        @click="creating = true"
      >
        <AppIcon name="plus" :size="15" />{{ t("newPreset") }}
      </button>
    </header>

    <div class="dw-workbench">
      <header class="dw-topbar">
        <button
          type="button"
          class="dw-icon-button dw-library-toggle"
          :aria-label="libraryShown ? t('hideLibrary') : t('showLibrary')"
          :title="libraryShown ? t('hideLibrary') : t('showLibrary')"
          :aria-expanded="libraryShown"
          @click="toggleLibrary"
        >
          <AppIcon name="list" :size="17" />
        </button>
        <div class="dw-topbar-title">
          <PopupSelect
            v-if="!docked && draft"
            class="dw-switcher"
            variant="compact"
            :model-value="selectedId ?? ''"
            :options="presetOptions"
            :accessible-label="t('switchPreset')"
            :menu-min-width="260"
            @update:model-value="choose(String($event))"
          />
          <h2 v-else-if="draft">{{ draft.name }}</h2>
          <code v-if="draft" class="dw-version">v{{ draft.version }}</code>
          <span v-if="draft" class="dw-topbar-meta">{{
            t("presetMeta", {
              persona: draft.persona.name,
              groups: draft.groups.length,
              modes: draft.modes.length
            })
          }}</span>
        </div>
        <div v-if="draft" class="dw-topbar-actions">
          <span
            class="dw-save-status"
            :class="{ 'is-dirty': dirty }"
            role="status"
            :title="dirty ? t('unsaved') : t('allSaved')"
          >
            <i aria-hidden="true" />
            <span>{{ dirty ? t("unsaved") : t("allSaved") }}</span>
          </span>
          <button
            v-if="dirty"
            type="button"
            class="dw-ghost-button"
            @click="workbench.discard"
          >
            {{ t("discardChanges") }}
          </button>
          <button
            type="button"
            class="dw-primary-button"
            :disabled="!dirty || saving"
            :title="t('saveShortcut', { key: saveKey })"
            @click="save"
          >
            <AppIcon name="save" :size="14" />
            {{ saving ? t("saving") : t("save") }}
          </button>
          <div ref="menuAnchor" class="dw-menu-anchor">
            <button
              type="button"
              class="dw-icon-button"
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
              <button
                type="button"
                class="tree-node-action-menu-item"
                role="menuitem"
                @click="runMenu(() => (trashOpen = true))"
              >
                <AppIcon name="history" :size="16" />
                <span>{{ t("trashTitle") }}</span>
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

      <div class="dw-body">
        <div
          v-if="narrow && drawerOpen"
          class="dw-drawer-scrim"
          @click="drawerOpen = false"
        />
        <aside
          v-if="libraryShown"
          class="dw-library"
          :class="{ 'is-drawer': narrow }"
          :aria-label="t('library')"
        >
          <header class="dw-library-head">
            <h2>{{ t("library") }}</h2>
            <span class="dw-count">{{ summaries.length }}</span>
          </header>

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
                @click="choose(item.id)"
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

          <footer class="dw-library-foot">
            <button
              type="button"
              class="dw-foot-button"
              @click="trashOpen = true"
            >
              <AppIcon name="trash" :size="14" />
              <span>{{ t("trashEntry") }}</span>
              <span class="dw-count">{{ trash.length }}</span>
            </button>
            <button
              v-if="invalid.length"
              type="button"
              class="dw-foot-button is-warning"
              @click="trashOpen = true"
            >
              <span>{{ t("invalidEntry") }}</span>
              <span class="dw-count">{{ invalid.length }}</span>
            </button>
          </footer>
        </aside>

        <section class="dw-editor" :aria-label="t('editor')">
          <div v-if="!draft" class="dw-editor-empty">
            <p class="dw-empty">
              {{
                loaded && !summaries.length
                  ? t("libraryEmpty")
                  : t("selectPrompt")
              }}
            </p>
          </div>
          <template v-else>
            <div v-if="conflict" class="dw-conflict" role="alert">
              <span>{{ t("conflictBanner") }}</span>
              <button type="button" class="dw-button" @click="workbench.reload">
                {{ t("reload") }}
              </button>
            </div>
            <nav class="dw-tabs" role="tablist" :aria-label="t('editor')">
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
            </nav>

            <div class="dw-editor-body" :class="`is-tab-${tab}`">
              <DwPresetPersonaTab
                v-if="tab === 'persona'"
                :preset="draft"
                @change="workbench.setDraft"
              />
              <DwPresetPartsTab
                v-else-if="tab === 'parts'"
                :preset="draft"
                :others="others"
                :focus="partsFocus"
                :load-preset="workbench.loadPreset"
                @change="workbench.setDraft"
              />
              <DwPresetModesTab
                v-else-if="tab === 'modes'"
                :preset="draft"
                @change="workbench.setDraft"
                @edit-variant="editVariant"
              />
              <DwPresetTestTab
                v-else-if="tab === 'test'"
                :preset="draft"
                :test="test"
                :models="models"
                :default-model-id="defaultModelId"
                @change="workbench.setDraft"
              />
              <DwPresetInfoTab
                v-else
                :preset="draft"
                :busy="busy"
                @change="workbench.setDraft"
                @duplicate="workbench.duplicate"
                @export="workbench.exportCurrent"
                @remove="workbench.remove"
              />
            </div>
          </template>
        </section>
      </div>
    </div>

    <DwPresetCreateDialog
      v-if="creating"
      :busy="busy"
      @close="creating = false"
      @create="create"
    />
    <DwPresetTrashDialog
      v-if="trashOpen"
      :trash="trash"
      :invalid="invalid"
      :busy="busy"
      @close="trashOpen = false"
      @restore="restore"
    />
  </section>
</template>

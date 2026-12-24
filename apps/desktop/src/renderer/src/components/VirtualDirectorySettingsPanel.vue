<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted } from "vue";
import type { VirtualDirectoryConflict } from "@deepwrite/contracts";
import { useProgressiveList } from "../composables/useProgressiveList";
import writingSkill from "../../../extras/virtual-directory/skill/SKILL.md?raw";
import { uiMessage } from "../ui-feedback";
import {
  vdirT as t,
  tones,
  summarizeConflict,
  formatConflictTime
} from "./virtualDirectoryLabels";
import {
  overview as state,
  directoryPreview,
  directoryBusy as busy,
  syncingBookId,
  refresh,
  toggleMaster,
  toggleIncludeGlobalLibrary,
  openRootFolder,
  resetRootPath,
  openBookFolder,
  previewBook,
  syncBook,
  removeBook,
  toggleBook,
  resolveConflicts,
  resumeBookSync
} from "../stores/virtualDirectoryStore";
import VirtualDirectoryAddBooksDialog from "./VirtualDirectoryAddBooksDialog.vue";
import VirtualDirectoryConflictDialog from "./VirtualDirectoryConflictDialog.vue";
import VirtualDirectoryPreviewDialog from "./VirtualDirectoryPreviewDialog.vue";
import VirtualDirectoryRootPathDialog from "./VirtualDirectoryRootPathDialog.vue";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
const emit = defineEmits<{ openTrash: [] }>();
const adding = ref(false),
  changing = ref(false),
  rootDialogError = ref(""),
  enableAfterRootChange = ref(false),
  filter = ref("");
function openRootPathDialog(options?: {
  initialError?: string;
  enableAfterSave?: boolean;
}) {
  rootDialogError.value = options?.initialError ?? "";
  enableAfterRootChange.value = options?.enableAfterSave ?? false;
  changing.value = true;
}
function closeRootPathDialog() {
  changing.value = false;
  rootDialogError.value = "";
  enableAfterRootChange.value = false;
}
async function onToggleMaster(enabled: boolean) {
  const result = await toggleMaster(enabled);
  if (!result.ok && result.rootError) {
    openRootPathDialog({
      initialError: result.rootError,
      enableAfterSave: true
    });
  }
}
const activeConflictBookId = ref<string>(),
  activeConflictId = ref<string>();
const expandedConflicts = ref<Record<string, boolean>>({});
const activeConflictBook = computed(() =>
  state.value?.mappedBooks.find((b) => b.bookId === activeConflictBookId.value)
);
const CONFLICT_PREVIEW_LIMIT = 5;
function openConflictDialog(bookId: string, conflictId?: string) {
  activeConflictBookId.value = bookId;
  activeConflictId.value = conflictId;
}
function closeConflictDialog() {
  activeConflictBookId.value = undefined;
  activeConflictId.value = undefined;
}
function visibleConflicts(bookId: string, list: VirtualDirectoryConflict[]) {
  return expandedConflicts.value[bookId]
    ? list
    : list.slice(0, CONFLICT_PREVIEW_LIMIT);
}
function toggleConflictList(bookId: string) {
  expandedConflicts.value = {
    ...expandedConflicts.value,
    [bookId]: !expandedConflicts.value[bookId]
  };
}
function conflictDiffText(item: VirtualDirectoryConflict) {
  const { identical, diff } = summarizeConflict(item);
  if (identical) return t("conflictIdentical");
  if (diff > 0) return t("conflictLocalMore", { count: diff });
  if (diff < 0) return t("conflictLocalLess", { count: Math.abs(diff) });
  return t("conflictSameLength");
}
function conflictTimeText(item: VirtualDirectoryConflict) {
  const formatted = formatConflictTime(item.localUpdatedAt ?? item.detectedAt);
  return formatted
    ? item.localUpdatedAt
      ? t("modifiedAt", { time: formatted })
      : t("detectedAt", { time: formatted })
    : "";
}
const rows = computed(() =>
  state.value?.activities.filter(
    (a) => !filter.value || a.bookId === filter.value
  )
);
const {
  visibleItems: visibleActivities,
  hasMore: hasMoreActivities,
  loadMore: loadMoreActivities
} = useProgressiveList(() => rows.value ?? [], {
  resetWhen: () => filter.value
});
const active = computed(
  () => state.value?.mappedBooks.filter((b) => b.enabled).length ?? 0
);
async function copySkill() {
  try {
    await navigator.clipboard.writeText(writingSkill);
    uiMessage.success(t("skillCopied"));
  } catch {
    uiMessage.error(t("skillCopyFailed"));
  }
}
function label(value: string) {
  switch (value) {
    case "sync":
    case "ok":
    case "write":
    case "broadcast":
    case "create_bound_library":
    case "list_presets":
    case "save_preset":
    case "list_agent_teams":
    case "save_agent_team":
    case "manage_team_preset_member":
    case "list_libraries":
    case "get_library":
    case "read_entry":
    case "bind_library":
    case "unbind_library":
    case "update_bound_library":
    case "duplicate_bound_library":
    case "write_bound_entry":
    case "delete_bound_entry":
    case "delete_bound_library":
    case "list_trash":
    case "restore_trash_item":
    case "manage_bound_entry":
    case "create_bound_entry":
    case "conflict_resolved":
      return t(value);
    case "conflict":
      return t("warning");
    default:
      return value;
  }
}
onMounted(refresh);
onBeforeUnmount(() => {
  directoryPreview.value = undefined;
});
</script>

<template>
  <div class="antigravity-title">
    <h1 class="settings-title">{{ t("title") }}</h1>
    <span>{{ t("experimental") }}</span>
  </div>
  <section class="settings-group">
    <h2 class="settings-group-title">{{ t("enable") }}</h2>
    <div class="settings-card">
      <label class="settings-item">
        <span class="settings-item-text">
          <strong>{{ t("master") }}</strong>
          <small>{{ t("masterHint") }}</small>
        </span>
        <AgentTeamSwitch
          :label="t('master')"
          :model-value="!!state?.enabled"
          :disabled="busy || !state"
          @update:model-value="onToggleMaster"
        />
      </label>
      <div class="settings-item is-static">
        <span class="settings-item-text">
          <strong>{{ t("skillTitle") }}</strong>
          <small>{{ t("skillHint") }}</small>
        </span>
        <button
          type="button"
          class="dialog-secondary-button"
          @click="copySkill"
        >
          {{ t("copySkill") }}
        </button>
      </div>
    </div>
  </section>
  <template v-if="state?.enabled">
    <section class="settings-group">
      <h2 class="settings-group-title">{{ t("rootGroup") }}</h2>
      <div class="settings-card">
        <div class="vdir-path-block">
          <dl class="storage-paths">
            <dt>{{ t("rootPath") }}</dt>
            <dd>{{ state.rootPath }}</dd>
          </dl>
          <div class="storage-actions">
            <button
              class="dialog-secondary-button"
              type="button"
              @click="openRootPathDialog()"
            >
              {{ t("change") }}
            </button>

            <button
              class="dialog-secondary-button"
              type="button"
              :disabled="busy || state.rootPath === state.defaultRootPath"
              @click="resetRootPath"
            >
              {{ t("reset") }}
            </button>

            <button
              class="dialog-secondary-button"
              type="button"
              @click="openRootFolder"
            >
              {{ t("openRoot") }}
            </button>
          </div>
        </div>
        <label class="settings-item">
          <span class="settings-item-text">
            <strong>{{ t("include") }}</strong>
          </span>
          <AgentTeamSwitch
            :model-value="state.includeGlobalLibrary"
            :disabled="busy"
            :label="t('include')"
            @update:model-value="toggleIncludeGlobalLibrary"
          />
        </label>
      </div>
    </section>
    <section class="settings-group">
      <div class="settings-group-header">
        <div>
          <h2 class="settings-group-title">{{ t("books") }}</h2>
          <div class="settings-group-meta">
            {{
              t("counts", { active, paused: state.mappedBooks.length - active })
            }}
          </div>
        </div>
        <button
          class="dialog-primary-button"
          type="button"
          @click="adding = true"
        >
          + {{ t("add") }}
        </button>
      </div>
      <div class="settings-card">
        <div v-if="!state.mappedBooks.length" class="vdir-empty-books">
          {{ t("empty") }}
        </div>
        <div
          v-for="b in state.mappedBooks"
          :key="b.bookId"
          class="vdir-book-row"
        >
          <div class="vdir-book-main">
            <div class="settings-item-text">
              <div class="vdir-book-title-line">
                <strong>{{ b.title }}</strong>
                <span class="vdir-genre-tag">{{ t(b.bookType) }}</span>
                <span class="antigravity-status" :data-tone="tones[b.status]">{{
                  t(b.status)
                }}</span>
              </div>
              <div class="vdir-book-meta">
                <code class="vdir-inline-code">{{ b.folderName }}/</code>
              </div>
            </div>
            <div class="antigravity-actions">
              <button
                type="button"
                class="dialog-secondary-button"
                @click="previewBook(b.bookId)"
              >
                {{ t("preview") }}
              </button>

              <button
                type="button"
                class="dialog-secondary-button"
                @click="openBookFolder(b.bookId)"
              >
                {{ t("open") }}
              </button>

              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="!b.enabled || busy || !!b.circuitBreaker"
                @click="syncBook(b.bookId)"
              >
                {{ syncingBookId === b.bookId ? t("syncRunning") : t("sync") }}
              </button>

              <button
                type="button"
                class="dialog-secondary-button is-danger"
                :disabled="busy"
                @click="
                  filter = '';
                  removeBook(b.bookId);
                "
              >
                {{ t("remove") }}
              </button>

              <AgentTeamSwitch
                :label="b.title"
                :disabled="busy"
                :model-value="b.enabled"
                @update:model-value="toggleBook(b.bookId, $event)"
              />
            </div>
          </div>
          <div v-if="b.error" class="vdir-book-alert">{{ b.error }}</div>
          <div v-if="b.conflicts.length" class="vdir-conflict-panel">
            <div class="vdir-conflict-panel-head">
              <strong>{{
                b.conflicts.length === 1
                  ? t("conflictSingle")
                  : t("conflictCount", { count: b.conflicts.length })
              }}</strong>
              <div class="vdir-conflict-panel-actions">
                <button
                  v-if="b.conflicts.length > 1"
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="busy"
                  @click="resolveConflicts(b.bookId, 'keep-truth')"
                >
                  {{ t("keepAll") }}
                </button>
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="busy"
                  @click="openConflictDialog(b.bookId, b.conflicts[0]?.id)"
                >
                  {{ t("resolve") }}
                </button>
              </div>
            </div>
            <ul class="vdir-conflict-list">
              <li
                v-for="item in visibleConflicts(b.bookId, b.conflicts)"
                :key="item.id"
                class="vdir-conflict-item"
              >
                <div class="vdir-conflict-item-main">
                  <code class="vdir-inline-code">{{ item.relPath }}</code>
                  <div class="vdir-conflict-item-meta">
                    <span
                      class="vdir-conflict-pill"
                      :class="{
                        'is-identical': summarizeConflict(item).identical
                      }"
                    >
                      {{ conflictDiffText(item) }}
                    </span>
                    <span v-if="conflictTimeText(item)">
                      {{ conflictTimeText(item) }}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="busy"
                  @click="openConflictDialog(b.bookId, item.id)"
                >
                  {{ t("inspectConflict") }}
                </button>
              </li>
            </ul>
            <button
              v-if="b.conflicts.length > CONFLICT_PREVIEW_LIMIT"
              type="button"
              class="vdir-conflict-toggle"
              @click="toggleConflictList(b.bookId)"
            >
              {{
                expandedConflicts[b.bookId]
                  ? t("collapseConflicts")
                  : t("showAllConflicts", { count: b.conflicts.length })
              }}
            </button>
          </div>
          <div v-if="b.circuitBreaker" class="vdir-book-alert">
            <span>{{
              t("blocked", { count: b.circuitBreaker.deletedCount })
            }}</span>
            <button
              type="button"
              class="dialog-secondary-button"
              @click="resumeBookSync(b.bookId)"
            >
              {{ t("resume") }}
            </button>
          </div>
        </div>
      </div>
    </section>
    <section class="settings-group">
      <h2 class="settings-group-title">{{ t("activity") }}</h2>
      <div class="settings-card">
        <div class="settings-item is-static">
          <span class="settings-item-text">
            <strong>{{ t("trash") }}</strong>
            <small>{{ t("trashHint") }}</small>
          </span>
          <button
            type="button"
            class="dialog-secondary-button"
            @click="emit('openTrash')"
          >
            {{ t("view", { count: state.trashCount }) }}
          </button>
        </div>
        <div class="vdir-activity-toolbar">
          <div class="external-control-tabs">
            <button
              type="button"
              class="external-control-tab"
              :class="{ 'is-active': !filter }"
              @click="filter = ''"
            >
              {{ t("all") }}
            </button>

            <button
              v-for="b in state.mappedBooks"
              :key="b.bookId"
              type="button"
              class="external-control-tab"
              :class="{ 'is-active': filter === b.bookId }"
              @click="filter = b.bookId"
            >
              {{ b.title }}
            </button>
          </div>
        </div>
        <div class="external-control-activity">
          <div v-if="!rows?.length" class="vdir-empty-books">
            {{ t("noActivity") }}
          </div>
          <div
            v-for="item in visibleActivities"
            :key="item.id"
            class="external-control-activity-row"
          >
            <time>{{ new Date(item.time).toLocaleTimeString() }}</time>
            <strong>{{ item.bookLabel }}</strong>
            <span>{{ label(item.message) }}</span>
            <span :data-tone="item.tone">{{ label(item.result) }}</span>
          </div>
          <div v-if="hasMoreActivities" class="vdir-activity-load-more">
            <button
              type="button"
              class="settings-load-more-button"
              @click="loadMoreActivities"
            >
              {{ t("loadMore") }}
            </button>
          </div>
        </div>
      </div>
    </section>
    <VirtualDirectoryAddBooksDialog v-if="adding" @close="adding = false" />
    <VirtualDirectoryPreviewDialog
      v-if="directoryPreview"
      :preview="directoryPreview"
      @close="directoryPreview = undefined"
    />
    <VirtualDirectoryConflictDialog
      v-if="activeConflictBook && activeConflictBook.conflicts.length"
      :book-id="activeConflictBook.bookId"
      :conflicts="activeConflictBook.conflicts"
      :initial-conflict-id="activeConflictId"
      @close="closeConflictDialog"
    />
  </template>
  <VirtualDirectoryRootPathDialog
    v-if="changing"
    :initial-error="rootDialogError"
    :enable-after-save="enableAfterRootChange"
    @close="closeRootPathDialog"
  />
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./local-agent-settings.css"></style>
<style scoped src="./storage-settings.css"></style>
<style
  scoped
  src="../extras/external-control/external-control-settings.css"
></style>
<style scoped src="./virtual-directory.css"></style>
<style scoped src="./settings-load-more.css"></style>
<style scoped>
.settings-title {
  margin: 0;
}
.antigravity-title {
  margin-bottom: 24px;
}
.antigravity-status {
  font-size: 0.8rem;
  color: var(--text-secondary);
}
.external-control-activity-row {
  overflow-wrap: anywhere;
}
.external-control-tabs {
  flex-wrap: wrap;
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  ManualRevisionChange,
  ManualRevisionExperienceDocument,
  ManualRevisionRecord,
  ManualRevisionRecordSummary
} from "@deepwrite/contracts/renderer";
import type { ManualRevisionMetaPatch } from "../composables/useManualRevisionSession";
import { trapFocus } from "../composables/useDialogKeyboard";
import { createScopedTranslator, locale } from "../i18n";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import { renderMarkdown } from "../utils/renderMarkdown";
import AppIcon from "./AppIcon.vue";
import { ManualRevisionChangeCard } from "./ManualRevisionSaveDialog.vue";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
const props = defineProps<{
  open: boolean;
  initialTab: "records" | "experience";
  initialRecordId?: string | null;
  currentTargetKey?: string | null;
  records: readonly ManualRevisionRecordSummary[];
  experience: ManualRevisionExperienceDocument | null;
  loadRecord(
    recordId: string,
    includeFullText: boolean
  ): Promise<ManualRevisionRecord>;
  updateRecordMeta(
    recordId: string,
    patch: ManualRevisionMetaPatch
  ): Promise<ManualRevisionRecordSummary>;
  deleteRecord(recordId: string): Promise<unknown>;
  saveExperience(content: string): Promise<ManualRevisionExperienceDocument>;
}>();
const emit = defineEmits<{
  close: [];
  fillChat: [records: ManualRevisionRecord[]];
  distillExperience: [records: ManualRevisionRecord[]];
  savedExperience: [doc: ManualRevisionExperienceDocument];
  deletedRecord: [recordId: string];
}>();
const dialog = ref<HTMLElement | null>(null);
const activeTab = ref(props.initialTab);
const scope = ref<"document" | "book">("book");
const mode = ref<"compare" | "full">("compare");
const experienceMode = ref<"edit" | "preview">("edit");
const saved = ref("");
const draft = ref("");
const dirty = computed(() => draft.value !== saved.value);
const busy = ref(false);
const checked = ref<string[]>([]);
const focusedId = ref<string | null>(null);
const record = ref<ManualRevisionRecord | null>(null);
const loading = ref(false);
const visible = computed(() =>
  scope.value === "book"
    ? props.records
    : props.records.filter((item) => item.targetKey === props.currentTargetKey)
);
const selected = computed(
  () =>
    visible.value.find((item) => item.id === focusedId.value) ??
    visible.value[0]
);
const checkedRecords = computed(() =>
  props.records.filter((item) => checked.value.includes(item.id))
);
const targets = computed(() =>
  checkedRecords.value.length
    ? checkedRecords.value
    : selected.value
      ? [selected.value]
      : []
);
const timestamp = (date: string) =>
  new Date(date).toLocaleString(locale.value, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
let session = 0;

watch(
  () => props.open,
  (open) => {
    session++;
    busy.value = false;
    record.value = null;
    if (!open) return;
    activeTab.value = props.initialTab;
    experienceMode.value = "edit";
    saved.value = draft.value = props.experience?.content ?? "";
    scope.value = "book";
    focusedId.value = props.initialRecordId ?? null;
    checked.value = [];
    mode.value = "compare";
  },
  { immediate: true }
);
watch(
  () => props.experience?.content,
  (content) => {
    if (props.open && !dirty.value) draft.value = saved.value = content ?? "";
  }
);
watch(
  () => selected.value?.id,
  () => {
    mode.value = "compare";
  }
);
watch(
  [
    () =>
      props.open && activeTab.value === "records"
        ? selected.value?.id
        : undefined,
    mode
  ],
  async ([id, view], _, cleanup) => {
    let stale = false;
    cleanup(() => {
      stale = true;
    });
    record.value = null;
    if (!id) return;
    loading.value = true;
    try {
      const loaded = await props.loadRecord(id, view === "full");
      if (!stale) record.value = loaded;
    } catch {
      if (!stale) uiMessage.error(t("loadFailed"));
    } finally {
      if (!stale) loading.value = false;
    }
  },
  { immediate: true }
);

async function patchChange(
  change: ManualRevisionChange,
  patch: Partial<Pick<ManualRevisionChange, "included" | "reason">>
) {
  const current = record.value;
  if (!current) return;
  const previous = { ...change };
  Object.assign(change, patch);
  try {
    await props.updateRecordMeta(current.id, {
      changesPatch: [{ id: change.id, ...patch }]
    });
  } catch {
    if (record.value !== current) return;
    if (patch.reason !== undefined && change.reason === patch.reason)
      change.reason = previous.reason;
    if (patch.included !== undefined && change.included === patch.included)
      change.included = previous.included;
    uiMessage.error(t("writeFailed"));
  }
}
async function remove() {
  const item = selected.value;
  const current = session;
  if (
    !item ||
    busy.value ||
    !(await uiConfirm({
      message: t("confirmDelete", { title: item.title }),
      confirmLabel: t("delete"),
      danger: true
    })) ||
    current !== session
  )
    return;
  busy.value = true;
  try {
    await props.deleteRecord(item.id);
    if (current !== session) return;
    checked.value = checked.value.filter((id) => id !== item.id);
    emit("deletedRecord", item.id);
  } catch {
    if (current === session) uiMessage.error(t("writeFailed"));
  } finally {
    if (current === session) busy.value = false;
  }
}
async function send(distill: boolean) {
  if (busy.value || !targets.value.length) return;
  const current = session;
  busy.value = true;
  try {
    const loaded = await Promise.all(
      targets.value.map((item) => props.loadRecord(item.id, false))
    );
    if (current !== session) return;
    const included = loaded.filter((item) =>
      item.changes.some((c) => c.included)
    );
    if (!included.length) {
      uiMessage.warning(t("noneIncluded"));
      return;
    }
    if (distill) emit("distillExperience", included);
    else emit("fillChat", included);
  } catch {
    if (current === session) uiMessage.error(t("loadFailed"));
  } finally {
    if (current === session) busy.value = false;
  }
}
async function save() {
  if (busy.value || !dirty.value) return;
  const current = session;
  busy.value = true;
  try {
    const result = await props.saveExperience(draft.value);
    if (current !== session) return;
    saved.value = draft.value = result.content;
    emit("savedExperience", result);
    uiMessage.success(t("savedExperience"));
  } catch {
    if (current === session) uiMessage.error(t("writeFailed"));
  } finally {
    if (current === session) busy.value = false;
  }
}
async function copy() {
  try {
    await navigator.clipboard.writeText(draft.value);
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}
async function close() {
  if (busy.value) return;
  if (
    !dirty.value ||
    (await uiConfirm({
      message: t("discardExperience"),
      confirmLabel: t("discard"),
      danger: true
    }))
  )
    emit("close");
}
</script>
<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="dialog-backdrop manual-revision-backdrop"
      @mousedown.self="close"
      @keydown.esc.stop.prevent="close"
      @keydown.tab="trapFocus($event, dialog)"
    >
      <section
        ref="dialog"
        class="workspace-dialog manual-revision-dialog is-history"
        role="dialog"
        aria-modal="true"
        :aria-label="t('toolbar')"
      >
        <header>
          <div class="dialog-header-main">
            <h2>{{ t("toolbar") }}</h2>
            <div class="view-tabs" role="tablist" :aria-label="t('toolbar')">
              <button
                v-for="tab in ['records', 'experience'] as const"
                :key="tab"
                type="button"
                role="tab"
                :aria-selected="activeTab === tab"
                :class="{ 'is-active': activeTab === tab }"
                @click="activeTab = tab"
              >
                {{
                  tab === "records"
                    ? t("records", { count: records.length })
                    : t("experience")
                }}
              </button>
            </div>
          </div>
          <button
            type="button"
            class="dialog-close"
            :disabled="busy"
            :aria-label="t('close')"
            @vue:mounted="$event.el?.focus()"
            @click="close"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <template v-if="activeTab === 'records'">
          <div class="history-body">
            <aside class="history-left">
              <div class="history-filter-bar">
                <div class="view-tabs">
                  <button
                    v-for="filter in ['document', 'book'] as const"
                    :key="filter"
                    type="button"
                    :class="{ 'is-active': scope === filter }"
                    :aria-pressed="scope === filter"
                    :disabled="filter === 'document' && !currentTargetKey"
                    @click="scope = filter"
                  >
                    {{ t(filter) }}
                  </button>
                </div>
                <small>{{
                  t("selected", { count: checkedRecords.length })
                }}</small>
              </div>
              <div class="history-list">
                <div
                  v-for="item in visible"
                  :key="item.id"
                  class="history-list-item"
                  :class="{ 'is-selected': selected?.id === item.id }"
                >
                  <input
                    v-model="checked"
                    type="checkbox"
                    :value="item.id"
                    :aria-label="item.title"
                  />
                  <button
                    type="button"
                    class="history-item-copy"
                    @click="focusedId = item.id"
                  >
                    <strong>{{ item.title }}</strong>
                    <span class="history-item-meta"
                      >{{ timestamp(item.savedAt)
                      }}<span
                        v-if="item.analysisLinks.length"
                        class="analyzed-pill"
                        >{{ t("analyzed") }}</span
                      ></span
                    >
                    <span class="history-item-meta">{{
                      t("recordStats", {
                        count: item.stats.changeCount,
                        added: item.stats.addedChars,
                        deleted: item.stats.deletedChars
                      })
                    }}</span>
                  </button>
                </div>
              </div>
            </aside>
            <div class="history-right">
              <template v-if="selected">
                <div class="history-detail-head">
                  <div>
                    <strong>{{ selected.title }}</strong>
                    <small
                      >{{ selected.documentTitle }} ·
                      {{ timestamp(selected.savedAt) }}</small
                    >
                    <p v-if="selected.overallNote">
                      {{ selected.overallNote }}
                    </p>
                  </div>
                  <div class="manual-compare-modes">
                    <button
                      type="button"
                      :aria-pressed="mode === 'compare'"
                      @click="mode = 'compare'"
                    >
                      {{ t("compare", { count: selected.stats.changeCount }) }}
                    </button>
                    <button
                      type="button"
                      :aria-pressed="mode === 'full'"
                      @click="mode = 'full'"
                    >
                      {{ t("full") }}
                    </button>
                  </div>
                </div>
                <div :key="selected.id + mode" class="history-detail-scroll">
                  <p v-if="!record" class="manual-muted">
                    {{ t(loading ? "loading" : "loadFailed") }}
                  </p>
                  <template v-else-if="mode === 'compare'">
                    <ManualRevisionChangeCard
                      v-for="(change, index) in record.changes"
                      :key="change.id"
                      :change="change"
                      :index="index + 1"
                      @patch="patchChange(change, $event)"
                    />
                  </template>
                  <p v-else-if="!record.fullTextAvailable" class="manual-muted">
                    {{ t("snapshotMissing") }}
                  </p>
                  <div v-else class="full-compare-grid">
                    <section class="full-compare-pane">
                      <h4>{{ t("before") }}</h4>
                      <pre>{{ record.beforeText }}</pre>
                    </section>
                    <section class="full-compare-pane">
                      <h4>{{ t("after") }}</h4>
                      <pre>{{ record.afterText }}</pre>
                    </section>
                  </div>
                </div>
              </template>
              <p v-else class="manual-muted">{{ t("emptyRecords") }}</p>
            </div>
          </div>
          <footer class="dialog-actions">
            <button
              type="button"
              class="dialog-secondary-button is-danger"
              :disabled="!selected || busy"
              @click="remove"
            >
              {{ t("delete") }}
            </button>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="busy"
              @click="close"
            >
              {{ t("close") }}
            </button>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="busy || !targets.length"
              @click="send(false)"
            >
              {{ t("fill") }}
            </button>
            <button
              type="button"
              class="dialog-primary-button is-accent"
              :disabled="busy || !targets.length"
              @click="send(true)"
            >
              {{ t("distill") }}
            </button>
          </footer>
        </template>
        <template v-else>
          <div class="experience-editor-shell">
            <div class="experience-editor-subbar">
              <div class="view-tabs">
                <button
                  v-for="view in ['edit', 'preview'] as const"
                  :key="view"
                  type="button"
                  :aria-pressed="experienceMode === view"
                  :class="{ 'is-active': experienceMode === view }"
                  @click="experienceMode = view"
                >
                  {{ t(view) }}
                </button>
              </div>
              <button
                type="button"
                class="inline-mini-btn"
                :disabled="!draft"
                @click="copy"
              >
                <AppIcon name="copy" :size="13" />{{ t("copy") }}
              </button>
            </div>
            <textarea
              v-if="experienceMode === 'edit'"
              v-model="draft"
              class="experience-editor-textarea"
              :aria-label="t('experience')"
              :placeholder="t('emptyExperience')"
              :disabled="busy"
              spellcheck="false"
            />
            <div
              v-else-if="draft"
              class="experience-editor-preview markdown-content"
              v-html="renderMarkdown(draft)"
            />
            <div v-else class="experience-editor-preview manual-muted">
              {{ t("emptyExperience") }}
            </div>
          </div>
          <footer class="dialog-actions">
            <span v-if="dirty" class="experience-dirty-dot">{{
              t("unsaved")
            }}</span>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="busy"
              @click="close"
            >
              {{ t("close") }}
            </button>
            <button
              type="button"
              class="dialog-primary-button is-accent"
              :disabled="busy || !dirty"
              @click="save"
            >
              {{ t("save") }}
            </button>
          </footer>
        </template>
      </section>
    </div>
  </Teleport>
</template>

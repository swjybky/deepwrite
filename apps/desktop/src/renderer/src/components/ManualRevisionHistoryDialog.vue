<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  manualRevisionSourceTitle,
  type ManualRevisionChange,
  type ManualRevisionExperienceDocument,
  type ManualRevisionRecord,
  type ManualRevisionRecordSummary,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts/renderer";
import type { ManualRevisionMetaPatch } from "../composables/useManualRevisionSession";
import { trapFocus } from "../composables/useDialogKeyboard";
import { useManualRevisionExperience } from "../composables/useManualRevisionExperience";
import { createScopedTranslator, locale } from "../i18n";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";
import ManualRevisionExperiencePanel from "./ManualRevisionExperiencePanel.vue";
import { ManualRevisionChangeCard } from "./ManualRevisionSaveDialog.vue";
import ManualRevisionTransferDialog, {
  type ManualRevisionTransferRequest
} from "./ManualRevisionTransferDialog.vue";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
const props = defineProps<{
  open: boolean;
  book: { workspace: ManualRevisionWorkspace; bookId: string };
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
  saveExperience(
    content: string,
    expectedUpdatedAt?: string | null
  ): Promise<ManualRevisionExperienceDocument>;
}>();
const emit = defineEmits<{
  close: [];
  fillChat: [records: ManualRevisionRecord[]];
  distillExperience: [records: ManualRevisionRecord[]];
}>();
const dialog = ref<HTMLElement | null>(null);
const activeTab = ref(props.initialTab);
const scope = ref<"document" | "book">("book");
const mode = ref<"compare" | "full">("compare");
const {
  draft,
  dirty,
  busy: saving,
  save,
  leave,
  append,
  reset
} = useManualRevisionExperience({
  doc: () => props.experience,
  write: (content, expected) => props.saveExperience(content, expected)
});
const transfer = ref<ManualRevisionTransferRequest | null>(null);
const working = ref(false);
const busy = computed(() => working.value || saving.value);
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
const allChecked = computed(
  () =>
    visible.value.length > 0 &&
    checkedRecords.value.length === visible.value.length
);
// Closing the transfer dialog or disabling the clicked button drops the focus,
// and with it this dialog's keyboard handling.
watch([transfer, busy], async ([request, working]) => {
  await nextTick();
  if (!request && !working && document.activeElement === document.body)
    dialog.value?.focus();
});
function toggleAll() {
  checked.value = allChecked.value ? [] : visible.value.map(({ id }) => id);
}
const shareIds = computed(() =>
  (checkedRecords.value.length ? checkedRecords.value : props.records).map(
    ({ id }) => id
  )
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
    working.value = false;
    transfer.value = null;
    record.value = null;
    if (!open) return;
    activeTab.value = props.initialTab;
    reset();
    scope.value = "book";
    focusedId.value = props.initialRecordId ?? null;
    checked.value = [];
    mode.value = "compare";
  },
  { immediate: true }
);
// Ticks only ever refer to rows the user can see.
watch(scope, () => {
  checked.value = [];
});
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
  const items = targets.value;
  const current = session;
  const [only] = items;
  if (
    !only ||
    busy.value ||
    !(await uiConfirm({
      message:
        items.length > 1
          ? t("confirmDeleteMany", { count: items.length })
          : t("confirmDelete", { title: only.title }),
      confirmLabel: t("delete"),
      danger: true
    })) ||
    current !== session
  )
    return;
  working.value = true;
  try {
    for (const item of items) await props.deleteRecord(item.id);
    if (items.length > 1)
      uiMessage.success(t("deletedMany", { count: items.length }));
  } catch {
    if (current === session) uiMessage.error(t("writeFailed"));
  } finally {
    if (current === session) working.value = false;
  }
}
async function send(distill: boolean) {
  if (busy.value || !targets.value.length || !(await leave())) return;
  const current = session;
  working.value = true;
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
    if (current === session) working.value = false;
  }
}
async function close() {
  if (!working.value && (await leave())) emit("close");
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
        :inert="Boolean(transfer)"
        tabindex="-1"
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
          <div class="revision-share-actions">
            <button
              type="button"
              class="inline-mini-btn"
              :disabled="busy"
              @click="transfer = { mode: 'load', from: activeTab }"
            >
              <AppIcon name="download" :size="13" />{{ t("load") }}
            </button>
            <button
              type="button"
              class="inline-mini-btn"
              :disabled="busy || (!records.length && !draft.trim())"
              @click="transfer = { mode: 'share', from: activeTab }"
            >
              <AppIcon name="external" :size="13" />{{ t("share") }}
            </button>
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
                <label v-if="visible.length" class="history-select-all">
                  <input
                    type="checkbox"
                    :checked="allChecked"
                    :indeterminate="!allChecked && checkedRecords.length > 0"
                    @change="toggleAll"
                  />{{
                    checkedRecords.length
                      ? t("selected", { count: checkedRecords.length })
                      : t("selectAll")
                  }}
                </label>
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
                      ><span
                        v-if="manualRevisionSourceTitle(item)"
                        class="analyzed-pill is-shared"
                        >{{
                          t("from", { title: manualRevisionSourceTitle(item)! })
                        }}</span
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
                  <div class="view-tabs">
                    <button
                      type="button"
                      :class="{ 'is-active': mode === 'compare' }"
                      :aria-pressed="mode === 'compare'"
                      @click="mode = 'compare'"
                    >
                      {{ t("compare", { count: selected.stats.changeCount }) }}
                    </button>
                    <button
                      type="button"
                      :class="{ 'is-active': mode === 'full' }"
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
          <ManualRevisionExperiencePanel v-model="draft" :disabled="busy" />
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
  <ManualRevisionTransferDialog
    v-if="open && transfer"
    :request="transfer"
    :book="book"
    :experience="draft"
    :record-ids="shareIds"
    :save-experience="save"
    :append-experience="append"
    @close="transfer = null"
    @loaded-experience="activeTab = 'experience'"
  />
</template>

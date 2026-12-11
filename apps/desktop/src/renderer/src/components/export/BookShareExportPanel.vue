<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatBytes } from "@deepwrite/shared";
import type {
  BookShareExportSummary,
  BookShareScope,
  BookShareWorkKind
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../api/deepwrite";
import { registerFeatureMessages } from "../../i18n";
import bookShareZh from "../../i18n/messages/components/bookShare/zh-CN";
import bookShareEn from "../../i18n/messages/components/bookShare/en-US";
import ExportScopeNotice from "./ExportScopeNotice.vue";
import ExportOptionCards, { type ExportOption } from "./ExportOptionCards.vue";

const t = registerFeatureMessages("components.bookShare", {
  "zh-CN": bookShareZh,
  "en-US": bookShareEn
});

const props = defineProps<{
  kind: BookShareWorkKind;
  bookId: string;
  scope: BookShareScope;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:scope": [scope: BookShareScope];
}>();

const scopeModel = computed({
  get: () => props.scope,
  set: (value: BookShareScope) => emit("update:scope", value)
});

const scopeOptions = computed<ExportOption<BookShareScope>[]>(() => [
  {
    id: "book",
    label: t("exportBookOnly"),
    description: t("exportBookOnlyDesc"),
    icon: "folder"
  },
  {
    id: "all",
    label: t("exportAll"),
    description: t("exportAllDesc"),
    icon: "archive"
  }
]);

const summary = ref<BookShareExportSummary | null>(null);
const loading = ref(false);
const loadFailed = ref(false);
let loadSeq = 0;

async function inspectSummary(): Promise<void> {
  const api = deepwriteApi()?.bookShare;
  if (!api || !props.bookId) {
    summary.value = null;
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  loadFailed.value = false;
  try {
    const data = await api.inspectExport({
      kind: props.kind,
      bookId: props.bookId
    });
    if (seq !== loadSeq) return;
    summary.value = data;
  } catch {
    if (seq !== loadSeq) return;
    summary.value = null;
    loadFailed.value = true;
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

watch(
  () => [props.kind, props.bookId] as const,
  () => {
    void inspectSummary();
  },
  { immediate: true }
);
</script>

<template>
  <ExportScopeNotice
    :description="
      scope === 'all' ? t('scopeAllNotice') : t('scopeBookOnlyNotice')
    "
    :detail="scope === 'all' ? t('scopeAllDetail') : undefined"
  />
  <ExportOptionCards
    v-model="scopeModel"
    :title="t('shareScope')"
    :options="scopeOptions"
    :disabled="disabled"
  />
  <section v-if="scope === 'all'" class="book-share-summary" aria-live="polite">
    <div class="book-share-summary-head">
      <strong>{{ t("bundleOverview") }}</strong>
      <span v-if="summary" class="book-share-summary-size">{{
        formatBytes(summary.totalAllBytes)
      }}</span>
    </div>
    <p v-if="loading" class="book-share-summary-status">
      {{ t("loadingSummary") }}
    </p>
    <p v-else-if="loadFailed" class="book-share-summary-status">
      {{ t("summaryError") }}
    </p>
    <dl v-else-if="summary" class="book-share-summary-list">
      <div>
        <dt>{{ t("itemBook") }}</dt>
        <dd>
          {{ summary.book.title }}
          <small>({{ formatBytes(summary.book.sizeBytes) }})</small>
        </dd>
      </div>
      <div>
        <dt>{{ t("itemMaterials") }}</dt>
        <dd v-if="summary.materials.length">
          {{
            summary.materials.map((item) => item.title).join(t("listSeparator"))
          }}
        </dd>
        <dd v-else class="is-muted">{{ t("noneLinked") }}</dd>
      </div>
      <div>
        <dt>{{ t("itemSkills") }}</dt>
        <dd v-if="summary.skills.length">
          {{
            summary.skills.map((item) => item.title).join(t("listSeparator"))
          }}
        </dd>
        <dd v-else class="is-muted">{{ t("noneLinked") }}</dd>
      </div>
      <div>
        <dt>{{ t("itemTeams") }}</dt>
        <dd v-if="summary.teams.length">
          {{ summary.teams.map((item) => item.name).join(t("listSeparator")) }}
          <small v-if="summary.builtinTeamIds.length">
            ({{
              t("builtinTeamsPreserved", {
                count: String(summary.builtinTeamIds.length)
              })
            }})
          </small>
        </dd>
        <dd v-else-if="summary.builtinTeamIds.length" class="is-muted">
          {{
            t("builtinTeamsPreserved", {
              count: String(summary.builtinTeamIds.length)
            })
          }}
        </dd>
        <dd v-else class="is-muted">{{ t("noneLinked") }}</dd>
      </div>
      <div>
        <dt>{{ t("itemPresets") }}</dt>
        <dd v-if="summary.presets.length">
          {{
            summary.presets.map((item) => item.name).join(t("listSeparator"))
          }}
        </dd>
        <dd v-else class="is-muted">{{ t("noneLinked") }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.book-share-summary {
  display: grid;
  gap: 8px;
  padding: 11px 12px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-raised);
  font-size: 0.82rem;
}
.book-share-summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.book-share-summary-head strong {
  color: var(--text-primary);
  font-weight: 600;
}
.book-share-summary-size {
  color: var(--text-secondary);
  font-size: 0.785714rem;
}
.book-share-summary-status {
  margin: 0;
  color: var(--text-secondary);
}
.book-share-summary-list {
  display: grid;
  gap: 6px;
  margin: 0;
}
.book-share-summary-list > div {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 8px;
  align-items: baseline;
}
.book-share-summary-list dt {
  color: var(--text-secondary);
}
.book-share-summary-list dd {
  margin: 0;
  color: var(--text-primary);
  word-break: break-word;
}
.book-share-summary-list dd small {
  color: var(--text-secondary);
}
.book-share-summary-list dd.is-muted {
  color: var(--text-tertiary);
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { VirtualDirectoryConflict } from "@deepwrite/contracts";
import VirtualDirectoryDialog from "./VirtualDirectoryDialog.vue";
import {
  vdirT as t,
  summarizeConflict,
  formatConflictTime
} from "./virtualDirectoryLabels";
import {
  resolveConflict,
  resolveConflicts,
  directoryBusy
} from "../stores/virtualDirectoryStore";

const props = defineProps<{
  bookId: string;
  conflicts: VirtualDirectoryConflict[];
  initialConflictId?: string | undefined;
}>();
const emit = defineEmits<{ close: [] }>();

const selectedId = ref(props.initialConflictId ?? props.conflicts[0]?.id ?? "");
const confirmingUseLocal = ref(false);

const activeIndex = computed(() => {
  const index = props.conflicts.findIndex((c) => c.id === selectedId.value);
  return index >= 0 ? index : 0;
});
const active = computed(() => props.conflicts[activeIndex.value]);
const summary = computed(() =>
  active.value ? summarizeConflict(active.value) : null
);
const localTime = computed(() => {
  if (!active.value) return "";
  const formatted = formatConflictTime(
    active.value.localUpdatedAt ?? active.value.detectedAt
  );
  if (!formatted) return "";
  return active.value.localUpdatedAt
    ? t("modifiedAt", { time: formatted })
    : t("detectedAt", { time: formatted });
});
const truthTime = computed(() => {
  if (!active.value?.truthUpdatedAt) return "";
  const formatted = formatConflictTime(active.value.truthUpdatedAt);
  return formatted ? t("modifiedAt", { time: formatted }) : "";
});
const diffLabel = computed(() => {
  if (!summary.value) return "";
  if (summary.value.identical) return t("conflictIdenticalHint");
  if (summary.value.diff > 0)
    return t("conflictLocalMore", { count: summary.value.diff });
  if (summary.value.diff < 0)
    return t("conflictLocalLess", { count: Math.abs(summary.value.diff) });
  return t("conflictSameLength");
});

watch(
  () => props.initialConflictId,
  (id) => {
    if (id) selectedId.value = id;
    confirmingUseLocal.value = false;
  }
);
watch(
  () => props.conflicts,
  (list) => {
    if (!list.length) {
      emit("close");
      return;
    }
    if (!list.some((c) => c.id === selectedId.value)) {
      selectedId.value = list[0]!.id;
      confirmingUseLocal.value = false;
    }
  }
);

function step(delta: number) {
  const total = props.conflicts.length;
  if (total <= 1) return;
  const next = (activeIndex.value + delta + total) % total;
  selectedId.value = props.conflicts[next]!.id;
  confirmingUseLocal.value = false;
}

async function resolve(choice: "use-local" | "keep-truth") {
  const current = active.value;
  if (!current) return;
  confirmingUseLocal.value = false;
  const ok = await resolveConflict(current, choice);
  if (ok && props.conflicts.length === 0) emit("close");
}

async function keepAllTruth() {
  confirmingUseLocal.value = false;
  const ok = await resolveConflicts(props.bookId, "keep-truth");
  if (ok && props.conflicts.length === 0) emit("close");
}
</script>

<template>
  <VirtualDirectoryDialog
    v-if="active"
    wide
    :title="t('resolve')"
    :path="active.relPath"
    @close="emit('close')"
  >
    <div class="conflict-toolbar">
      <div v-if="conflicts.length > 1" class="conflict-pager">
        <button
          type="button"
          class="dialog-secondary-button"
          :disabled="directoryBusy"
          @click="step(-1)"
        >
          {{ t("prevConflict") }}
        </button>
        <span class="conflict-progress">
          {{
            t("conflictProgress", {
              current: activeIndex + 1,
              total: conflicts.length
            })
          }}
        </span>
        <button
          type="button"
          class="dialog-secondary-button"
          :disabled="directoryBusy"
          @click="step(1)"
        >
          {{ t("nextConflict") }}
        </button>
      </div>
      <div
        v-if="summary"
        class="conflict-summary-badge"
        :class="{ 'is-identical': summary.identical }"
      >
        {{ diffLabel }}
      </div>
    </div>

    <div class="conflict-grid">
      <div class="conflict-box">
        <div class="conflict-box-head">
          <span>{{ t("local") }}</span>
          <span class="conflict-box-meta">
            <span>{{
              t("conflictChars", { count: summary?.localChars ?? 0 })
            }}</span>
            <span v-if="localTime">{{ localTime }}</span>
          </span>
        </div>
        <pre>{{ active.localText }}</pre>
      </div>
      <div class="conflict-box">
        <div class="conflict-box-head">
          <span>{{ t("truth") }}</span>
          <span class="conflict-box-meta">
            <span>{{
              t("conflictChars", { count: summary?.truthChars ?? 0 })
            }}</span>
            <span v-if="truthTime">{{ truthTime }}</span>
          </span>
        </div>
        <pre>{{ active.truthText }}</pre>
      </div>
    </div>

    <div v-if="confirmingUseLocal" class="conflict-danger-confirm" role="alert">
      <span>{{ t("useDangerConfirm") }}</span>
      <div class="conflict-danger-actions">
        <button
          type="button"
          class="dialog-secondary-button"
          :disabled="directoryBusy"
          @click="confirmingUseLocal = false"
        >
          {{ t("cancel") }}
        </button>
        <button
          type="button"
          class="dialog-secondary-button is-danger"
          :disabled="directoryBusy"
          @click="resolve('use-local')"
        >
          {{ t("confirmUse") }}
        </button>
      </div>
    </div>

    <template #actions>
      <div class="conflict-actions-row">
        <div class="conflict-actions-left">
          <button
            v-if="!active.assetKey"
            type="button"
            class="dialog-secondary-button is-danger"
            :disabled="directoryBusy || confirmingUseLocal"
            @click="confirmingUseLocal = true"
          >
            {{ t("use") }}
          </button>
        </div>
        <div class="conflict-actions-right">
          <button
            type="button"
            class="dialog-secondary-button"
            @click="emit('close')"
          >
            {{ t("later") }}
          </button>
          <button
            v-if="conflicts.length > 1"
            type="button"
            class="dialog-secondary-button"
            :disabled="directoryBusy"
            @click="keepAllTruth"
          >
            {{ t("keepAll") }}
          </button>
          <button
            type="button"
            class="dialog-primary-button"
            :disabled="directoryBusy"
            @click="resolve('keep-truth')"
          >
            {{ t("keep") }}
          </button>
        </div>
      </div>
    </template>
  </VirtualDirectoryDialog>
</template>
<style scoped src="./virtual-directory.css"></style>

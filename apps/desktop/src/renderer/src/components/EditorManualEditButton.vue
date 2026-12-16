<script setup lang="ts">
import { ref, watch, nextTick, useId } from "vue";
import type {
  ManualRevisionRecordSummary,
  ManualRevisionActiveResult,
  DocumentVersionTarget
} from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
const props = defineProps<{
  recording: boolean;
  changeCount: number;
  records: readonly ManualRevisionRecordSummary[];
  otherActiveInBook: ManualRevisionActiveResult["otherActiveInBook"];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  start: [];
  save: [];
  discard: [];
  navigateTarget: [target: DocumentVersionTarget];
  openHistory: [
    options: { initialTab: "records" | "experience"; initialRecordId?: string }
  ];
}>();
const open = ref(false);
const id = useId();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
function position() {
  if (!trigger.value || !menu.value) return;
  const rect = trigger.value.getBoundingClientRect();
  const panel = menu.value;
  const below = window.innerHeight - rect.bottom - 15;
  const above = rect.top - 15;
  const upward = panel.scrollHeight > below && above > below;
  panel.style.maxHeight = Math.max(80, upward ? above : below) + "px";
  panel.style.left =
    Math.max(
      8,
      Math.min(
        rect.right - panel.offsetWidth,
        window.innerWidth - panel.offsetWidth - 8
      )
    ) + "px";
  panel.style.top =
    Math.max(8, upward ? rect.top - 7 - panel.offsetHeight : rect.bottom + 7) +
    "px";
}
function close() {
  open.value = false;
  trigger.value?.focus({ preventScroll: true });
}
function outside(event: Event) {
  if (
    event.target instanceof Node &&
    !menu.value?.contains(event.target) &&
    !trigger.value?.contains(event.target)
  )
    open.value = false;
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.stopPropagation();
    close();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const items = Array.from(
      menu.value?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []
    );
    const i = items.findIndex((item) => item === document.activeElement);
    items[
      (i + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
    ]?.focus();
  }
}
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) open.value = false;
  }
);
watch(open, (visible, _, cleanup) => {
  if (!visible) return;
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside);
  document.addEventListener("keydown", keydown, true);
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, true);
  cleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("focusin", outside);
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("resize", position);
    window.removeEventListener("scroll", position, true);
  });
  void nextTick(() => {
    position();
    menu.value
      ?.querySelector<HTMLButtonElement>("button:enabled")
      ?.focus({ preventScroll: true });
  });
});
</script>
<template>
  <button
    ref="trigger"
    type="button"
    class="text-tool-button manual-edit-trigger"
    :class="{ 'is-active': recording }"
    :disabled="disabled"
    :title="t('toolbar')"
    :aria-label="t('toolbar')"
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-controls="open ? id : undefined"
    @click="open = !open"
    @keydown.down.prevent="open = true"
  >
    <AppIcon name="edit" :size="16" /><i
      v-if="recording"
      class="manual-edit-indicator-dot"
    />
  </button>
  <Teleport to="body">
    <section
      v-if="open"
      :id="id"
      ref="menu"
      class="manual-edit-popover"
      role="dialog"
      :aria-label="t('toolbar')"
      @click="close"
    >
      <div class="manual-edit-popover-body">
        <div v-if="otherActiveInBook[0]" class="manual-edit-suspended-banner">
          <span class="popover-action-label">{{
            t("suspended", { title: otherActiveInBook[0].documentTitle })
          }}</span>
          <button
            type="button"
            @click="emit('navigateTarget', otherActiveInBook[0].target)"
          >
            {{ t("go") }}
          </button>
        </div>
        <button
          v-if="!recording"
          type="button"
          class="popover-action-item is-accent"
          @click="emit('start')"
        >
          <AppIcon name="play" :size="16" /><span
            class="popover-action-label"
            >{{ t("start") }}</span
          >
        </button>
        <template v-else>
          <button
            type="button"
            class="popover-action-item is-accent"
            :disabled="!changeCount"
            :title="!changeCount ? t('noChanges') : undefined"
            @click="emit('save')"
          >
            <AppIcon name="save" :size="16" /><span
              class="popover-action-label"
              >{{ t("saveCurrent") }}</span
            ><small class="popover-action-count">{{ changeCount }}</small>
          </button>
          <button
            type="button"
            class="popover-action-item"
            @click="emit('discard')"
          >
            <AppIcon name="trash" :size="16" /><span
              class="popover-action-label"
              >{{ t("discardCurrent") }}</span
            >
          </button>
        </template>
        <template v-if="records.length">
          <div class="popover-divider" />
          <button
            v-for="item in records.slice(0, 3)"
            :key="item.id"
            type="button"
            class="popover-history-item"
            @click="
              emit('openHistory', {
                initialTab: 'records',
                initialRecordId: item.id
              })
            "
          >
            <span>{{ item.title }}</span>
            <small v-if="item.analysisLinks.length" class="analyzed-pill">{{
              t("analyzed")
            }}</small>
            <small>{{ item.stats.changeCount }}</small>
          </button>
        </template>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-action-item"
          @click="emit('openHistory', { initialTab: 'experience' })"
        >
          <AppIcon name="book" :size="16" /><span
            class="popover-action-label"
            >{{ t("viewExperience") }}</span
          >
        </button>
        <button
          type="button"
          class="popover-action-item"
          @click="emit('openHistory', { initialTab: 'records' })"
        >
          <AppIcon name="history" :size="16" /><span
            class="popover-action-label"
            >{{ t("viewHistory") }}</span
          ><small class="popover-action-count">{{ records.length }}</small>
        </button>
      </div>
    </section>
  </Teleport>
</template>

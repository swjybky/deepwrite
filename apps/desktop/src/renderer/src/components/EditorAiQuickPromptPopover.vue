<script setup lang="ts">
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  type CSSProperties
} from "vue";
import { createId } from "@deepwrite/shared";
import type { EditorToolbarAiPrompt } from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.editorAiQuickPromptPopover");

const props = defineProps<{
  prompts: readonly EditorToolbarAiPrompt[];
}>();

const emit = defineEmits<{
  select: [prompt: EditorToolbarAiPrompt];
  openSettings: [];
}>();

const trigger = ref<HTMLButtonElement | null>(null);
const card = ref<HTMLElement | null>(null);
const itemButtons = ref<Array<HTMLButtonElement | undefined>>([]);
const open = ref(false);
const cardStyle = ref<CSSProperties>({});
const cardId = createId("editor-ai-prompts");

function setItemButton(element: unknown, index: number): void {
  itemButtons.value[index] =
    element instanceof HTMLButtonElement ? element : undefined;
}

function positionCard(): void {
  if (!open.value || !trigger.value || !card.value) return;

  const triggerRect = trigger.value.getBoundingClientRect();
  const viewportMargin = 8;
  const gap = 7;
  const availableWidth = Math.max(240, window.innerWidth - viewportMargin * 2);
  const width = Math.min(340, availableWidth);
  const spaceBelow = Math.max(
    0,
    window.innerHeight - triggerRect.bottom - gap - viewportMargin
  );
  const spaceAbove = Math.max(0, triggerRect.top - gap - viewportMargin);
  const estimatedHeight = Math.min(
    400,
    64 + Math.max(1, props.prompts.length) * 58
  );
  const opensUpward =
    spaceBelow < Math.min(estimatedHeight, 190) && spaceAbove > spaceBelow;
  const availableHeight = opensUpward ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(132, Math.min(400, availableHeight));
  const renderedHeight = Math.min(card.value.scrollHeight, maxHeight);
  const left = Math.min(
    Math.max(viewportMargin, triggerRect.right - width),
    window.innerWidth - width - viewportMargin
  );
  const top = opensUpward
    ? triggerRect.top - gap - renderedHeight
    : triggerRect.bottom + gap;

  cardStyle.value = {
    top: `${Math.max(viewportMargin, top)}px`,
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
    transformOrigin: opensUpward ? "bottom right" : "top right"
  };
}

async function openCard(focusItem = false, fromEnd = false): Promise<void> {
  if (open.value) return;
  itemButtons.value = [];
  open.value = true;
  await nextTick();
  positionCard();
  if (focusItem && props.prompts.length > 0) {
    const index = fromEnd ? props.prompts.length - 1 : 0;
    itemButtons.value[index]?.focus();
  }
}

function closeCard(returnFocus = false): void {
  if (!open.value) return;
  open.value = false;
  if (returnFocus) void nextTick(() => trigger.value?.focus());
}

function toggleCard(): void {
  if (open.value) closeCard();
  else void openCard();
}

function focusRelativeItem(direction: 1 | -1): void {
  if (props.prompts.length === 0) return;
  const currentIndex = itemButtons.value.findIndex(
    (button) => button === document.activeElement
  );
  const baseIndex = currentIndex >= 0 ? currentIndex : 0;
  const nextIndex =
    (baseIndex + direction + props.prompts.length) % props.prompts.length;
  itemButtons.value[nextIndex]?.focus();
}

function handleTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    event.preventDefault();
    closeCard();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    void openCard(true, event.key === "ArrowUp");
  }
}

function handleCardKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeCard(true);
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    focusRelativeItem(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const index = event.key === "Home" ? 0 : props.prompts.length - 1;
    itemButtons.value[index]?.focus();
  }
}

function selectPrompt(item: EditorToolbarAiPrompt): void {
  closeCard();
  emit("select", item);
}

function openSettings(): void {
  closeCard();
  emit("openSettings");
}

function handleDocumentPointerdown(event: PointerEvent): void {
  const target = event.target;
  if (
    target instanceof Node &&
    !trigger.value?.contains(target) &&
    !card.value?.contains(target)
  ) {
    closeCard();
  }
}

function handleViewportChange(): void {
  if (open.value) positionCard();
}

onMounted(() => {
  document.addEventListener("pointerdown", handleDocumentPointerdown);
  document.addEventListener("scroll", handleViewportChange, true);
  window.addEventListener("resize", handleViewportChange);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleDocumentPointerdown);
  document.removeEventListener("scroll", handleViewportChange, true);
  window.removeEventListener("resize", handleViewportChange);
});
</script>

<template>
  <span class="ai-quick-prompt-control" :class="{ 'is-open': open }">
    <button
      ref="trigger"
      class="ai-quick-prompt-trigger"
      type="button"
      aria-haspopup="menu"
      :aria-controls="open ? cardId : undefined"
      :aria-expanded="open"
      :aria-label="t('openMenu')"
      :title="t('title')"
      @mousedown.prevent
      @click="toggleCard"
      @keydown="handleTriggerKeydown"
    >
      <AppIcon name="sparkles" :size="16" />
    </button>

    <Teleport to="body">
      <Transition name="ai-quick-prompt-card">
        <section
          v-if="open"
          :id="cardId"
          ref="card"
          class="ai-quick-prompt-card"
          :style="cardStyle"
          role="dialog"
          :aria-label="t('title')"
          @keydown="handleCardKeydown"
        >
          <header class="ai-quick-prompt-heading">
            <strong>{{ t("title") }}</strong>
            <button
              type="button"
              class="ai-quick-prompt-manage"
              :aria-label="t('managePrompts')"
              @click="openSettings"
            >
              <AppIcon name="settings" :size="13" />
              <span>{{ t("manage") }}</span>
            </button>
          </header>

          <div
            v-if="prompts.length > 0"
            class="ai-quick-prompt-list"
            role="menu"
            :aria-label="t('promptList')"
          >
            <button
              v-for="(item, index) in prompts"
              :key="item.id"
              :ref="(element) => setItemButton(element, index)"
              class="ai-quick-prompt-item"
              type="button"
              role="menuitem"
              :title="item.prompt"
              @click="selectPrompt(item)"
            >
              <span class="ai-quick-prompt-item-top">
                <span class="ai-quick-prompt-item-name">{{ item.name }}</span>
                <span
                  class="ai-quick-prompt-item-mode"
                  :class="`is-${item.mode}`"
                >
                  {{
                    item.mode === "fill"
                      ? t("modeFillShort")
                      : t("modeSendShort")
                  }}
                </span>
              </span>
              <span class="ai-quick-prompt-item-preview">{{
                item.prompt
              }}</span>
            </button>
          </div>

          <div v-else class="ai-quick-prompt-empty">
            <AppIcon name="sparkles" :size="18" />
            <p>{{ t("emptyDescription") }}</p>
            <button
              type="button"
              class="dialog-secondary-button ai-quick-prompt-empty-action"
              @click="openSettings"
            >
              {{ t("goToSettings") }}
            </button>
          </div>
        </section>
      </Transition>
    </Teleport>
  </span>
</template>

<style scoped>
.ai-quick-prompt-control {
  display: inline-flex;
  flex: 0 0 auto;
}

.ai-quick-prompt-trigger {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.ai-quick-prompt-trigger:hover {
  background: var(--surface-hover);
  color: var(--neutral-solid);
}

.ai-quick-prompt-control.is-open .ai-quick-prompt-trigger {
  background: var(--surface-selected);
  color: var(--accent);
}

.ai-quick-prompt-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.ai-quick-prompt-card {
  position: fixed;
  z-index: 1050;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
  border: 1px solid var(--theme-line);
  border-radius: 14px;
  background: color-mix(in srgb, var(--surface-raised) 96%, transparent);
  color: var(--text-primary);
  box-shadow:
    0 18px 46px color-mix(in srgb, var(--theme-foreground) 16%, transparent),
    0 3px 10px color-mix(in srgb, var(--theme-foreground) 10%, transparent);
  backdrop-filter: blur(18px) saturate(1.15);
  font-family: var(--ui-font);
}

.ai-quick-prompt-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px;
  border-bottom: 1px solid var(--theme-line-soft);
}

.ai-quick-prompt-heading strong {
  font-size: 0.785714rem;
  font-weight: 650;
}

.ai-quick-prompt-manage {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-family: var(--ui-font);
  font-size: 0.714286rem;
  cursor: pointer;
}

.ai-quick-prompt-manage:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ai-quick-prompt-manage:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.ai-quick-prompt-list {
  overflow-x: hidden;
  overflow-y: auto;
  min-height: 0;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-quick-prompt-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--ui-font);
  text-align: left;
  cursor: pointer;
}

.ai-quick-prompt-item:hover,
.ai-quick-prompt-item:focus-visible {
  background: var(--surface-hover);
}

.ai-quick-prompt-item:focus-visible {
  box-shadow: inset 0 0 0 1px
    color-mix(in srgb, var(--accent) 40%, var(--theme-line));
}

.ai-quick-prompt-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.ai-quick-prompt-item-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.785714rem;
  font-weight: 590;
  color: var(--text-primary);
}

.ai-quick-prompt-item-mode {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.642857rem;
  font-weight: 550;
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.ai-quick-prompt-item-mode.is-send {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
}

.ai-quick-prompt-item-preview {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.714286rem;
  line-height: 1.35;
  color: var(--text-tertiary);
}

.ai-quick-prompt-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px 16px;
  color: var(--text-tertiary);
  text-align: center;
}

.ai-quick-prompt-empty p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
}

.ai-quick-prompt-empty-action {
  min-height: 28px;
  padding: 0 12px;
  font-size: 0.75rem;
}

.ai-quick-prompt-card-enter-active,
.ai-quick-prompt-card-leave-active {
  transition:
    opacity 110ms ease,
    transform 110ms ease;
}

.ai-quick-prompt-card-enter-from,
.ai-quick-prompt-card-leave-to {
  opacity: 0;
  transform: translateY(-3px) scale(0.985);
}

:global(html[data-theme="dark"] .ai-quick-prompt-card) {
  box-shadow:
    0 20px 52px color-mix(in srgb, var(--theme-foreground) 38%, transparent),
    0 3px 12px color-mix(in srgb, var(--theme-foreground) 28%, transparent);
}
</style>

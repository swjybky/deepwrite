<script setup lang="ts">
import type { WorkspacePaneLayout } from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  type CSSProperties
} from "vue";
import {
  WORKSPACE_PANE_LAYOUT_OPTIONS,
  workspacePaneLayoutControlKey
} from "../composables/workspacePaneLayoutControl";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("foundation");
const control = inject(workspacePaneLayoutControlKey, null);

const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const optionButtons = ref<Array<HTMLButtonElement | undefined>>([]);
const open = ref(false);
const menuStyle = ref<CSSProperties>({});
const menuId = createId("workspace-pane-layout-menu");

const currentLayout = computed<WorkspacePaneLayout>(
  () => control?.layout.value ?? "agent-editor"
);
const options = computed(() =>
  WORKSPACE_PANE_LAYOUT_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey)
  }))
);
const currentOptionLabel = computed(
  () =>
    options.value.find((option) => option.value === currentLayout.value)
      ?.label ?? t("agentFirst")
);
const tooltip = computed(() =>
  t("layoutTooltip", { current: currentOptionLabel.value })
);

function setOptionButton(element: unknown, index: number): void {
  optionButtons.value[index] =
    element instanceof HTMLButtonElement ? element : undefined;
}

function positionMenu(): void {
  if (!open.value || !trigger.value || !menu.value) return;

  const triggerRect = trigger.value.getBoundingClientRect();
  const viewportMargin = 8;
  const gap = 6;
  const availableWidth = Math.max(180, window.innerWidth - viewportMargin * 2);
  const maxWidth = Math.min(280, availableWidth);
  const renderedWidth = Math.min(
    maxWidth,
    Math.max(204, menu.value.offsetWidth || 0)
  );
  const spaceBelow = Math.max(
    0,
    window.innerHeight - triggerRect.bottom - gap - viewportMargin
  );
  const spaceAbove = Math.max(0, triggerRect.top - gap - viewportMargin);
  const estimatedHeight = 12 + options.value.length * 38;
  const renderedHeight =
    menu.value.offsetHeight || menu.value.scrollHeight || estimatedHeight;
  const opensUpward = spaceBelow < renderedHeight && spaceAbove > spaceBelow;
  const left = Math.min(
    Math.max(viewportMargin, triggerRect.right - renderedWidth),
    window.innerWidth - renderedWidth - viewportMargin
  );
  const rawTop = opensUpward
    ? triggerRect.top - gap - renderedHeight
    : triggerRect.bottom + gap;
  const maxTop = Math.max(
    viewportMargin,
    window.innerHeight - renderedHeight - viewportMargin
  );
  const top = Math.min(Math.max(viewportMargin, rawTop), maxTop);

  menuStyle.value = {
    top: `${top}px`,
    left: `${left}px`,
    maxWidth: `${maxWidth}px`,
    transformOrigin: opensUpward ? "bottom right" : "top right"
  };
}

async function openMenu(focusItem = false, fromEnd = false): Promise<void> {
  if (open.value) return;
  optionButtons.value = [];
  open.value = true;
  await nextTick();
  positionMenu();
  if (focusItem && options.value.length > 0) {
    const index = fromEnd ? options.value.length - 1 : 0;
    optionButtons.value[index]?.focus();
  }
}

function closeMenu(returnFocus = false): void {
  if (!open.value) return;
  open.value = false;
  if (returnFocus) void nextTick(() => trigger.value?.focus());
}

function toggleMenu(): void {
  if (open.value) closeMenu();
  else void openMenu();
}

function focusRelativeOption(direction: 1 | -1): void {
  if (options.value.length === 0) return;
  const currentIndex = optionButtons.value.findIndex(
    (button) => button === document.activeElement
  );
  const baseIndex = currentIndex >= 0 ? currentIndex : 0;
  const nextIndex =
    (baseIndex + direction + options.value.length) % options.value.length;
  optionButtons.value[nextIndex]?.focus();
}

function handleTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    event.preventDefault();
    closeMenu();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    void openMenu(true, event.key === "ArrowUp");
  }
}

function handleMenuKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    focusRelativeOption(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const index = event.key === "Home" ? 0 : options.value.length - 1;
    optionButtons.value[index]?.focus();
  }
}

function selectLayout(value: WorkspacePaneLayout): void {
  closeMenu();
  if (control && value !== currentLayout.value) {
    control.setLayout(value);
  }
}

function handleDocumentPointerdown(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target;
  if (
    target instanceof Node &&
    !trigger.value?.contains(target) &&
    !menu.value?.contains(target)
  ) {
    closeMenu();
  }
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (!open.value || event.key !== "Escape") return;
  event.preventDefault();
  closeMenu(true);
}

function handleViewportChange(): void {
  if (open.value) positionMenu();
}

onMounted(() => {
  document.addEventListener("pointerdown", handleDocumentPointerdown);
  document.addEventListener("keydown", handleDocumentKeydown);
  document.addEventListener("scroll", handleViewportChange, true);
  window.addEventListener("resize", handleViewportChange);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleDocumentPointerdown);
  document.removeEventListener("keydown", handleDocumentKeydown);
  document.removeEventListener("scroll", handleViewportChange, true);
  window.removeEventListener("resize", handleViewportChange);
});
</script>

<template>
  <span
    v-if="control"
    class="workspace-pane-layout-control"
    :class="{ 'is-open': open }"
  >
    <button
      ref="trigger"
      class="icon-button workspace-pane-layout-trigger"
      type="button"
      aria-haspopup="menu"
      :aria-controls="open ? menuId : undefined"
      :aria-expanded="open"
      :aria-label="t('layout')"
      :title="tooltip"
      data-testid="workspace-pane-layout-toggle"
      @mousedown.prevent
      @click="toggleMenu"
      @keydown="handleTriggerKeydown"
    >
      <AppIcon name="pane-layout" :size="18" />
    </button>

    <Teleport to="body">
      <Transition name="workspace-pane-layout-menu">
        <div
          v-if="open"
          :id="menuId"
          ref="menu"
          class="workspace-pane-layout-menu"
          :style="menuStyle"
          role="menu"
          :aria-label="t('layoutLabel')"
          data-testid="workspace-pane-layout-menu"
          @keydown="handleMenuKeydown"
        >
          <button
            v-for="(option, index) in options"
            :key="option.value"
            :ref="(element) => setOptionButton(element, index)"
            class="workspace-pane-layout-option"
            :class="{ 'is-selected': option.value === currentLayout }"
            type="button"
            role="menuitemradio"
            :aria-checked="option.value === currentLayout"
            :data-layout-option="option.value"
            @click="selectLayout(option.value)"
          >
            <span class="workspace-pane-layout-option-label">{{
              option.label
            }}</span>
            <AppIcon
              v-if="option.value === currentLayout"
              class="workspace-pane-layout-check"
              name="check"
              :size="15"
            />
          </button>
        </div>
      </Transition>
    </Teleport>
  </span>
</template>

<style scoped>
.workspace-pane-layout-control {
  display: inline-flex;
  flex: 0 0 auto;
  -webkit-app-region: no-drag;
}

.workspace-pane-layout-control.is-open .workspace-pane-layout-trigger {
  background: var(--surface-selected);
  color: var(--accent);
}

.workspace-pane-layout-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.workspace-pane-layout-menu {
  position: fixed;
  z-index: 1050;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: max-content;
  min-width: 204px;
  padding: 6px;
  border: 1px solid var(--theme-line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface-raised) 96%, transparent);
  color: var(--text-primary);
  box-shadow:
    0 18px 46px color-mix(in srgb, var(--theme-foreground) 16%, transparent),
    0 3px 10px color-mix(in srgb, var(--theme-foreground) 10%, transparent);
  backdrop-filter: blur(18px) saturate(1.15);
  font-family: var(--ui-font);
}

.workspace-pane-layout-option {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 16px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--ui-font);
  font-size: 0.857143rem;
  font-weight: 500;
  line-height: 1.35;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.workspace-pane-layout-option:hover,
.workspace-pane-layout-option:focus-visible {
  background: var(--surface-hover);
}

.workspace-pane-layout-option:focus-visible {
  box-shadow: inset 0 0 0 1px
    color-mix(in srgb, var(--accent) 40%, var(--theme-line));
}

.workspace-pane-layout-option.is-selected {
  background: var(--surface-selected);
}

.workspace-pane-layout-option-label {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
}

.workspace-pane-layout-check {
  color: var(--accent);
  justify-self: end;
}

.workspace-pane-layout-menu-enter-active,
.workspace-pane-layout-menu-leave-active {
  transition:
    opacity 110ms ease,
    transform 110ms ease;
}

.workspace-pane-layout-menu-enter-from,
.workspace-pane-layout-menu-leave-to {
  opacity: 0;
  transform: translateY(-3px) scale(0.985);
}

:global(html[data-theme="dark"] .workspace-pane-layout-menu) {
  box-shadow:
    0 20px 52px color-mix(in srgb, var(--theme-foreground) 38%, transparent),
    0 3px 12px color-mix(in srgb, var(--theme-foreground) 28%, transparent);
}
</style>

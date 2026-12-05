<script lang="ts">
let closeActiveRowMenu: (() => void) | null = null;
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { createScopedTranslator } from "../../i18n";
import AppIcon from "../AppIcon.vue";

const props = defineProps<{
  title: string;
  pending?: boolean;
  upDisabled?: boolean | undefined;
  downDisabled?: boolean | undefined;
  editDisabled?: boolean | undefined;
  deleteDisabled?: boolean | undefined;
  editLabel?: string;
}>();
const emit = defineEmits<{
  move: [direction: "up" | "down"];
  edit: [];
  delete: [];
}>();
const t = createScopedTranslator("components.plotStructureDialog");

const menuOpen = ref(false);
const menuPositioned = ref(false);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

function menuItems(): HTMLButtonElement[] {
  return Array.from(
    menuRef.value?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)'
    ) ?? []
  );
}

function positionMenu(): void {
  const trigger = triggerRef.value;
  const menu = menuRef.value;
  if (!trigger || !menu) return;
  const margin = 8;
  const gap = 4;
  const triggerRect = trigger.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const spaceBelow = window.innerHeight - triggerRect.bottom - margin;
  const spaceAbove = triggerRect.top - margin;
  const openUpward =
    spaceBelow < menuRect.height + gap && spaceAbove >= menuRect.height + gap;
  const rawTop = openUpward
    ? triggerRect.top - menuRect.height - gap
    : triggerRect.bottom + gap;
  const top = Math.max(
    margin,
    Math.min(rawTop, window.innerHeight - menuRect.height - margin)
  );
  const rawLeft = triggerRect.right - menuRect.width;
  const left = Math.max(
    margin,
    Math.min(rawLeft, window.innerWidth - menuRect.width - margin)
  );
  menuStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`
  };
  menuPositioned.value = true;
}

function handleDocumentPointerDown(event: PointerEvent): void {
  const target = event.target as Node | null;
  if (
    target &&
    (triggerRef.value?.contains(target) || menuRef.value?.contains(target))
  ) {
    return;
  }
  closeMenu(false);
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (!menuOpen.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
    return;
  }
  if (event.key === "Tab") {
    closeMenu(false);
    return;
  }
  if (
    event.key !== "ArrowDown" &&
    event.key !== "ArrowUp" &&
    event.key !== "Home" &&
    event.key !== "End"
  ) {
    return;
  }
  const items = menuItems();
  if (!items.length) return;
  event.preventDefault();
  const activeIndex = items.indexOf(
    document.activeElement as HTMLButtonElement
  );
  let nextIndex = 0;
  if (event.key === "ArrowDown") {
    nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % items.length;
  } else if (event.key === "ArrowUp") {
    nextIndex =
      activeIndex <= 0 ? items.length - 1 : (activeIndex - 1) % items.length;
  } else if (event.key === "End") {
    nextIndex = items.length - 1;
  }
  items[nextIndex]?.focus({ preventScroll: true });
}

function handleViewportChange(): void {
  closeMenu(false);
}

function handleScroll(event: Event): void {
  const target = event.target as Node | null;
  if (target && menuRef.value?.contains(target)) return;
  closeMenu(false);
}

function addGlobalListeners(): void {
  document.addEventListener("pointerdown", handleDocumentPointerDown, true);
  document.addEventListener("keydown", handleDocumentKeydown, true);
  window.addEventListener("resize", handleViewportChange);
}

function addScrollListener(): void {
  window.addEventListener("scroll", handleScroll, true);
}

function removeGlobalListeners(): void {
  document.removeEventListener("pointerdown", handleDocumentPointerDown, true);
  document.removeEventListener("keydown", handleDocumentKeydown, true);
  window.removeEventListener("resize", handleViewportChange);
  window.removeEventListener("scroll", handleScroll, true);
}

function closeMenu(restoreFocus = false): void {
  if (!menuOpen.value) return;
  menuOpen.value = false;
  menuPositioned.value = false;
  removeGlobalListeners();
  if (closeActiveRowMenu === closeWithoutFocus) {
    closeActiveRowMenu = null;
  }
  if (restoreFocus) {
    triggerRef.value?.focus({ preventScroll: true });
  }
}

function closeWithoutFocus(): void {
  closeMenu(false);
}

async function openMenu(): Promise<void> {
  if (props.pending) return;
  if (closeActiveRowMenu && closeActiveRowMenu !== closeWithoutFocus) {
    closeActiveRowMenu();
  }
  closeActiveRowMenu = closeWithoutFocus;
  menuPositioned.value = false;
  menuOpen.value = true;
  addGlobalListeners();
  await nextTick();
  if (!menuOpen.value) return;
  positionMenu();
  menuRef.value?.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    if (menuOpen.value) addScrollListener();
  });
}

function toggleMenu(): void {
  if (menuOpen.value) {
    closeMenu(false);
  } else {
    void openMenu();
  }
}

function triggerAction(action: () => void): void {
  closeMenu(false);
  action();
}

watch(
  () => props.pending,
  (pending) => {
    if (pending) closeMenu(false);
  }
);

onBeforeUnmount(() => {
  closeMenu(false);
});
</script>

<template>
  <div class="book-management-row-actions">
    <button
      ref="triggerRef"
      class="icon-button book-management-more-button"
      :class="{ 'is-open': menuOpen }"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      :aria-label="t('moreActionsForValue', { arg0: title })"
      :title="t('moreActions')"
      :disabled="pending"
      @click.stop="toggleMenu"
    >
      <AppIcon name="more" :size="16" />
    </button>
    <Teleport to="body">
      <div
        v-if="menuOpen"
        ref="menuRef"
        class="book-management-row-menu"
        :class="{ 'is-positioned': menuPositioned }"
        :style="menuStyle"
        role="menu"
        tabindex="-1"
        :aria-label="t('moreActionsForValue', { arg0: title })"
      >
        <button
          class="book-management-row-menu-item"
          type="button"
          role="menuitem"
          :disabled="pending || upDisabled"
          @click="triggerAction(() => emit('move', 'up'))"
        >
          <AppIcon name="arrow-up" :size="15" />
          <span>{{ t("moveUp") }}</span>
        </button>
        <button
          class="book-management-row-menu-item"
          type="button"
          role="menuitem"
          :disabled="pending || downDisabled"
          @click="triggerAction(() => emit('move', 'down'))"
        >
          <AppIcon
            name="arrow-up"
            :size="15"
            class="book-management-move-down"
          />
          <span>{{ t("moveDown") }}</span>
        </button>
        <div class="book-management-row-menu-divider" role="separator" />
        <button
          class="book-management-row-menu-item"
          type="button"
          role="menuitem"
          :disabled="pending || editDisabled"
          @click="triggerAction(() => emit('edit'))"
        >
          <AppIcon name="edit" :size="15" />
          <span>{{ editLabel ?? t("edit") }}</span>
        </button>
        <button
          class="book-management-row-menu-item is-danger"
          type="button"
          role="menuitem"
          :disabled="pending || deleteDisabled"
          @click="triggerAction(() => emit('delete'))"
        >
          <AppIcon name="trash" :size="15" />
          <span>{{ t("delete") }}</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>

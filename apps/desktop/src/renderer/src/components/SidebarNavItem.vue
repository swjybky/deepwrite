<script setup lang="ts">
import { computed, inject, nextTick, ref, useId, watch } from "vue";
import type { DetachedWindowKey, SidebarEntryId } from "@deepwrite/contracts";
import { sidebarControlKey } from "../composables/sidebarControl";
import { useDetachedWindows } from "../composables/useDetachedWindows";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";

const props = defineProps<{
  id: SidebarEntryId;
  label: string;
  description?: string;
  pinned?: boolean;
  active?: boolean;
  expanded?: boolean;
}>();
const emit = defineEmits<{ activate: [] }>();
const t = createScopedTranslator("components.leftSidebar");
const sidebar = inject(sidebarControlKey)!;
const windows = useDetachedWindows();
const isMore = computed(() => props.id === "moreFeatures");
const windowKey = computed<DetachedWindowKey | undefined>(() => {
  if (props.id === "moreFeatures") return undefined;
  return props.id === "agent-teams" ? props.id : `more-feature:${props.id}`;
});
const detached = computed(
  () => windowKey.value && windows.isDetached(windowKey.value)
);
const menuId = useId();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const menuOpen = ref(false);
const opensUpward = ref(false);
const menuStyle = ref({});

function activate() {
  if (windowKey.value && detached.value)
    void windows.openDetached(windowKey.value);
  else emit("activate");
}

function togglePinned() {
  if (props.id !== "moreFeatures") sidebar.setPinned(props.id, !props.pinned);
}

function hide() {
  const id = props.id;
  sidebar.setVisible(id, false);
  uiMessage.info(t("hiddenEntryToast", { name: props.label }), {
    duration: 5000,
    action: { label: t("undo"), run: () => sidebar.setVisible(id, true) }
  });
}

function closeMenu() {
  menuOpen.value = false;
}

function dismiss() {
  closeMenu();
  trigger.value?.focus({ preventScroll: true });
}

function focusItem(direction: number) {
  const items = Array.from(menu.value?.querySelectorAll("button") ?? []);
  const index = items.findIndex((item) => item === document.activeElement);
  items[(index + direction + items.length) % items.length]?.focus({
    preventScroll: true
  });
}

watch(menuOpen, async (open, _, onCleanup) => {
  if (!open || !trigger.value) return;
  const scroll = trigger.value.closest(".sidebar-scroll");
  const outside = (event: Event) => {
    if (
      event.target instanceof Node &&
      !trigger.value?.contains(event.target) &&
      !menu.value?.contains(event.target)
    )
      closeMenu();
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside);
  scroll?.addEventListener("scroll", closeMenu);
  window.addEventListener("resize", closeMenu);
  window.addEventListener("blur", closeMenu);
  onCleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("focusin", outside);
    scroll?.removeEventListener("scroll", closeMenu);
    window.removeEventListener("resize", closeMenu);
    window.removeEventListener("blur", closeMenu);
  });
  await nextTick();
  if (!menu.value || !trigger.value) return;
  const rect = trigger.value.getBoundingClientRect();
  opensUpward.value =
    rect.bottom + menu.value.offsetHeight + 8 > window.innerHeight;
  menuStyle.value = {
    left: `${Math.max(6, rect.right - menu.value.offsetWidth)}px`,
    top: `${opensUpward.value ? rect.top - 3 : rect.bottom + 3}px`
  };
  focusItem(1);
});
</script>

<template>
  <div
    class="nav-row-item"
    :class="{ 'is-menu-open': menuOpen, 'is-detached': detached }"
  >
    <button
      type="button"
      :class="[
        isMore || pinned ? 'nav-row' : 'more-feature-row',
        {
          'more-toggle': isMore,
          'is-active': active,
          'is-expanded': expanded
        }
      ]"
      :data-nav-id="isMore ? 'more' : undefined"
      :data-feature-id="isMore ? undefined : id"
      :aria-current="active ? 'page' : undefined"
      :aria-expanded="isMore ? expanded : undefined"
      :aria-controls="isMore ? 'more-feature-list' : undefined"
      :title="description"
      @click="activate"
    >
      <slot />
      <AppIcon
        v-if="isMore"
        class="more-toggle-chevron"
        name="chevron"
        :size="13"
      />
      <span
        v-if="detached"
        class="nav-row-detached-dot"
        :title="t('openedInWindow')"
      >
        <AppIcon name="float-window" :size="13" />
      </span>
    </button>
    <template v-if="!isMore">
      <div class="nav-row-action-area">
        <button
          ref="trigger"
          type="button"
          class="tree-node-action nav-row-action"
          :class="{ 'is-active': menuOpen }"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          :aria-controls="menuOpen ? menuId : undefined"
          :aria-label="t('moreActionsFor', { name: label })"
          @click.stop="menuOpen = !menuOpen"
          @keydown.down.prevent="menuOpen = true"
        >
          <AppIcon name="more" :size="15" />
        </button>
      </div>
      <Teleport to="body">
        <div
          v-if="menuOpen"
          :id="menuId"
          ref="menu"
          class="tree-node-action-menu nav-row-action-menu"
          :class="{ 'opens-upward': opensUpward }"
          :style="menuStyle"
          role="menu"
          :aria-label="t('moreActionsFor', { name: label })"
          @keydown.up.stop.prevent="focusItem(-1)"
          @keydown.down.stop.prevent="focusItem(1)"
          @keydown.esc.stop.prevent="dismiss"
          @keydown.tab="dismiss"
          @click.stop="closeMenu"
        >
          <button
            type="button"
            class="tree-node-action-menu-item"
            role="menuitem"
            @click="togglePinned"
          >
            <AppIcon name="pin" :size="15" />
            {{ pinned ? t("unpinEntry") : t("pinEntry") }}
          </button>
          <button
            v-if="windowKey"
            type="button"
            class="tree-node-action-menu-item"
            role="menuitem"
            @click="windows.openDetached(windowKey)"
          >
            <AppIcon name="float-window" :size="15" />
            {{ detached ? t("focusDetachedWindow") : t("openInNewWindow") }}
          </button>
          <template v-if="windowKey && detached">
            <button
              type="button"
              class="tree-node-action-menu-item"
              role="menuitem"
              @click="windows.returnToMain(windowKey)"
            >
              <AppIcon name="panel-left" :size="15" />
              {{ t("returnToMainWindow") }}
            </button>
            <div role="separator" class="tree-node-action-menu-divider" />
          </template>
          <button
            type="button"
            class="tree-node-action-menu-item"
            role="menuitem"
            @click="hide"
          >
            <AppIcon name="eye-off" :size="15" />
            {{ t("hideEntry") }}
          </button>
        </div>
      </Teleport>
    </template>
  </div>
</template>

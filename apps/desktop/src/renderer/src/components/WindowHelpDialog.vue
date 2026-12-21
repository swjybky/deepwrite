<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

const t = createScopedTranslator("components.windowHelpDialog");
const emit = defineEmits<{ close: [] }>();
const close = ref<HTMLButtonElement | null>(null);
let previous: HTMLElement | null = null;
let mounted = false;

function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  emit("close");
}

onMounted(() => {
  mounted = true;
  previous = document.activeElement as HTMLElement | null;
  window.addEventListener("keydown", handleKeydown, true);
  void nextTick(() => {
    if (!mounted) return;
    previous = (document.activeElement as HTMLElement | null) ?? previous;
    close.value?.focus();
  });
});

onBeforeUnmount(() => {
  mounted = false;
  window.removeEventListener("keydown", handleKeydown, true);
  previous?.focus();
});
</script>
<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        class="workspace-dialog window-help"
        role="dialog"
        aria-modal="true"
        aria-labelledby="window-help-title"
        @keydown.tab.prevent="close?.focus()"
      >
        <header>
          <h2 id="window-help-title">
            {{ t("aboutDeepWrite") }}
          </h2>
        </header>
        <div class="dialog-content">
          <p>
            {{ t("deepWriteIsAWritingWorkspaceForLocalWorksAnd") }}
          </p>
          <p>
            {{ t("createOrOpenAWorkFromFileThenChoose") }}
          </p>
          <p>
            {{ t("changePaneLayoutFromViewOrOpenAppearanceSettings") }}
          </p>
          <p>
            {{ t("pressF10ToFocusTheMenuUseArrowKeys") }}
          </p>
          <p>
            {{ t("closingTheWindowFollowsGeneralSettingsWhenTheTray") }}
          </p>
        </div>
        <div class="dialog-actions window-help-footer">
          <button
            ref="close"
            class="dialog-primary-button"
            type="button"
            @click="emit('close')"
          >
            {{ t("close") }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

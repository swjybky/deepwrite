<script setup lang="ts">
import { ref } from "vue";
import type {
  ManualRevisionConflictKind,
  ManualRevisionResolution
} from "../composables/useManualRevisionSession";
import { trapFocus } from "../composables/useDialogKeyboard";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
withDefaults(
  defineProps<{
    open: boolean;
    kind: ManualRevisionConflictKind | null;
    canSave?: boolean;
  }>(),
  { canSave: true }
);
const emit = defineEmits<{ resolve: [choice: ManualRevisionResolution] }>();
const dialog = ref<HTMLElement | null>(null);
</script>
<template>
  <Teleport to="body">
    <div
      v-if="open && kind"
      class="dialog-backdrop manual-revision-backdrop"
      @mousedown.self="emit('resolve', 'cancel')"
      @keydown.esc.stop.prevent="emit('resolve', 'cancel')"
      @keydown.tab="trapFocus($event, dialog)"
    >
      <section
        ref="dialog"
        class="workspace-dialog manual-revision-dialog is-compact"
        role="alertdialog"
        aria-modal="true"
        :aria-label="t('conflict')"
      >
        <header>
          <h2>{{ t("conflict") }}</h2>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('close')"
            @click="emit('resolve', 'cancel')"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <div class="dialog-content">
          <div class="manual-warning">
            <div>
              <strong>{{
                t(canSave === false ? "noChanges" : "unsavedEdits")
              }}</strong>
              <p>{{ t(kind) }}</p>
            </div>
          </div>
          <div class="conflict-choice-list">
            <button
              type="button"
              class="conflict-choice-btn is-recommended"
              :disabled="canSave === false"
              @click="emit('resolve', 'save_first')"
            >
              <strong>{{ t("saveFirst") }}</strong>
            </button>
            <button
              type="button"
              class="conflict-choice-btn"
              @click="emit('resolve', 'reset_baseline')"
            >
              <strong>{{ t("resetBaseline") }}</strong>
            </button>
          </div>
        </div>
        <footer class="dialog-actions">
          <button
            type="button"
            class="dialog-secondary-button"
            @vue:mounted="$event.el?.focus()"
            @click="emit('resolve', 'cancel')"
          >
            {{ t("cancel") }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

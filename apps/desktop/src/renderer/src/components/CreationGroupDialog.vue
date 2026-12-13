<script setup lang="ts">
import { onMounted, ref } from "vue";
import { createScopedTranslator } from "../i18n";
import { trapFocus } from "../composables/useDialogKeyboard";
import { uiConfirm } from "../ui-confirm";
import type { CreationGroup } from "../utils/creationGroups";

const t = createScopedTranslator("components.treeSection");
const props = defineProps<{ group: CreationGroup | null }>();
const emit = defineEmits<{ close: []; save: [name: string]; remove: [] }>();
const name = ref(props.group?.name ?? "");
const input = ref<HTMLInputElement | null>(null);
const dialog = ref<HTMLElement | null>(null);
onMounted(() => {
  input.value?.focus();
  input.value?.select();
});

async function remove(): Promise<void> {
  if (
    props.group &&
    (await uiConfirm({
      message: t("confirmRemoveGroup", { name: props.group.name }),
      confirmLabel: t("removeGroup"),
      danger: true
    }))
  )
    emit("remove");
}
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        ref="dialog"
        class="workspace-dialog book-resource-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="creation-group-title"
        @keydown.esc.stop="emit('close')"
        @keydown.tab="trapFocus($event, dialog)"
      >
        <header>
          <h2 id="creation-group-title">
            {{ group ? t("editGroup") : t("newGroup") }}
          </h2>
          <button
            class="dialog-close"
            type="button"
            :aria-label="t('close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>
        <form
          class="dialog-content"
          @submit.prevent="name.trim() && emit('save', name.trim())"
        >
          <label class="book-resource-name-field">
            <span>{{ t("groupName") }}</span>
            <input
              ref="input"
              v-model="name"
              maxlength="100"
              autocomplete="off"
            />
          </label>
          <p class="book-resource-help">{{ t("groupHelp") }}</p>
          <div class="dialog-actions">
            <button
              v-if="group"
              class="dialog-secondary-button remove-group"
              type="button"
              @click="remove"
            >
              {{ t("removeGroup") }}
            </button>
            <button
              class="dialog-secondary-button"
              type="button"
              @click="emit('close')"
            >
              {{ t("cancel") }}
            </button>
            <button
              class="dialog-primary-button"
              type="submit"
              :disabled="!name.trim()"
            >
              {{ group ? t("saveGroup") : t("createGroup") }}
            </button>
          </div>
        </form>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.remove-group {
  margin-right: auto;
  color: var(--danger);
}
</style>

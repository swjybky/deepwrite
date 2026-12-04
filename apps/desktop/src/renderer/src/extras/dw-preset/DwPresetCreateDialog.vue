<script setup lang="ts">
import { DW_PRESET_LIMITS } from "@deepwrite/contracts/renderer";
import { onMounted, ref } from "vue";
import DwPresetDialog from "./DwPresetDialog.vue";
import { dwPresetT as t } from "./dwPresetLabels";

defineProps<{ busy: boolean }>();
const emit = defineEmits<{
  close: [];
  create: [name: string, description: string];
}>();

const name = ref("");
const description = ref("");
const nameInput = ref<HTMLInputElement | null>(null);
onMounted(() => nameInput.value?.focus());

function submit(): void {
  if (name.value.trim())
    emit("create", name.value.trim(), description.value.trim());
}
</script>

<template>
  <DwPresetDialog
    :title="t('createTitle')"
    :lede="t('createLede')"
    @close="emit('close')"
  >
    <form id="dw-create-form" class="dw-dialog-form" @submit.prevent="submit">
      <label class="dw-dialog-field">
        <span>{{ t("newPresetName") }}</span>
        <input
          ref="nameInput"
          v-model="name"
          class="dw-input"
          type="text"
          :maxlength="DW_PRESET_LIMITS.nameCharacters"
          :placeholder="t('newPresetName')"
        />
      </label>
      <label class="dw-dialog-field">
        <span>{{ t("newPresetDescription") }}</span>
        <textarea
          v-model="description"
          class="dw-textarea"
          rows="3"
          :maxlength="DW_PRESET_LIMITS.descriptionCharacters"
          :placeholder="t('newPresetDescriptionHint')"
        />
      </label>
    </form>
    <template #actions>
      <button
        type="button"
        class="dialog-secondary-button"
        @click="emit('close')"
      >
        {{ t("cancel") }}
      </button>
      <button
        type="submit"
        form="dw-create-form"
        class="dialog-primary-button"
        :disabled="busy || !name.trim()"
      >
        {{ t("create") }}
      </button>
    </template>
  </DwPresetDialog>
</template>

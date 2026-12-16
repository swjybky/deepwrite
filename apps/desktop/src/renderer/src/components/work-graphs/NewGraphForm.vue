<script setup lang="ts">
import { ref } from "vue";
import {
  WorkGraphKindSchema,
  type WorkGraphKind
} from "@deepwrite/contracts/renderer";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { t, kindName } from "./messages";
const store = useWorkGraphStore();
const emit = defineEmits<{ close: [] }>();
const kind = ref<WorkGraphKind>(
  store.pendingRequest.kind ?? "character_relation"
);
const title = ref("");
const creating = ref(false);
async function create() {
  if (creating.value) return;
  creating.value = true;
  try {
    await store.createGraph(
      kind.value,
      title.value.trim() || kindName(kind.value, store.book?.projectType)
    );
    emit("close");
  } catch (e) {
    store.report(e);
  } finally {
    creating.value = false;
  }
}
</script>
<template>
  <form
    class="graph-form"
    @submit.prevent="create"
    @keydown.esc.stop="emit('close')"
  >
    <strong>{{ t("newGraph") }}</strong>
    <select v-model="kind" :aria-label="t('kind')">
      <option v-for="k in WorkGraphKindSchema.options" :key="k" :value="k">
        {{ kindName(k, store.book?.projectType) }}
      </option>
    </select>
    <input
      v-model="title"
      maxlength="512"
      :aria-label="t('name')"
      :placeholder="kindName(kind, store.book?.projectType)"
    />
    <button type="button" @click="emit('close')">{{ t("cancel") }}</button
    ><button class="primary" :disabled="creating">{{ t("create") }}</button>
  </form>
</template>

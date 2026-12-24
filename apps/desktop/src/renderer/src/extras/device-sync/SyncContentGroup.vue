<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { SyncStatus } from "@deepwrite/contracts/renderer";
import AgentTeamSwitch from "../../components/AgentTeamSwitch.vue";
import AppIcon from "../../components/AppIcon.vue";
import { deviceSyncT } from "./messages";
import { syncItemTitle } from "./presentation";

const t = deviceSyncT;
const props = defineProps<{
  title: string;
  items: SyncStatus["items"];
  note: string;
}>();
const emit = defineEmits<{ toggle: [keys: string[], included: boolean] }>();

const expanded = ref(false);
const listId = useId();
const included = computed(
  () => props.items.filter((item) => item.included).length
);
function toggleAll(next: boolean) {
  const keys = props.items
    .filter((item) => item.included !== next)
    .map((item) => item.key);
  if (keys.length) emit("toggle", keys, next);
}
</script>

<template>
  <section class="sync-content-group" :aria-label="title">
    <div class="sync-row">
      <button
        type="button"
        class="sync-content-toggle"
        :aria-expanded="expanded"
        :aria-controls="listId"
        :disabled="!items.length"
        @click="expanded = !expanded"
      >
        <span class="sync-content-chevron" :class="{ 'is-open': expanded }">
          <AppIcon name="chevron" :size="14" />
        </span>
        {{ title }}
      </button>
      <span class="sync-state">{{
        included === items.length
          ? t("itemCount", { count: items.length })
          : t("partlyIncluded", { included, count: items.length })
      }}</span>
      <AgentTeamSwitch
        :model-value="included > 0"
        :label="t('syncItem', { title })"
        :disabled="!items.length"
        @update:model-value="toggleAll"
      />
    </div>
    <div v-show="expanded" :id="listId" class="sync-content-body">
      <p v-if="note">{{ note }}</p>
      <div v-for="item in items" :key="item.key" class="sync-row">
        <div class="sync-row-text">{{ syncItemTitle(item) }}</div>
        <AgentTeamSwitch
          :model-value="item.included"
          :label="t('syncItem', { title: syncItemTitle(item) })"
          @update:model-value="(next) => emit('toggle', [item.key], next)"
        />
      </div>
    </div>
  </section>
</template>

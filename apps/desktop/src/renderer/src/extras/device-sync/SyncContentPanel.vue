<script setup lang="ts">
import { computed } from "vue";
import type { SyncKind, SyncStatus } from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { createScopedTranslator } from "../../i18n";
import { deviceSyncT } from "./messages";
import SyncContentGroup from "./SyncContentGroup.vue";

const extrasT = createScopedTranslator("extras");
const t = deviceSyncT;
const props = defineProps<{
  items: SyncStatus["items"];
  refreshing?: boolean;
}>();
defineEmits<{ toggle: [keys: string[], included: boolean] }>();

const groups = computed(() => {
  const group = (id: string, title: string, kinds: SyncKind[], note = "") => ({
    id,
    title,
    note,
    items: props.items.filter((item) => kinds.includes(item.kind))
  });
  return [
    group("workspace", extrasT("cloudBackup.workspace"), ["book", "long-book"]),
    group("skill", extrasT("cloudBackup.skillLibrary"), [
      "skill-library",
      "skill-group"
    ]),
    group("material", extrasT("cloudBackup.materialLibrary"), [
      "material-library",
      "material-group"
    ]),
    group("preset", t("kindPreset"), ["dw-preset"]),
    group("team", t("kindTeam"), ["agent-team", "team-binding"]),
    group("model", t("kindModel"), ["model-config"], t("modelNote"))
  ];
});
</script>

<template>
  <section class="sync-card">
    <div class="sync-card-heading">
      <h3>{{ t("contentTitle") }}</h3>
      <span
        v-if="refreshing"
        class="sync-refreshing"
        role="status"
        aria-live="polite"
      >
        <AppIcon name="refresh" :size="13" class="sync-spin" />
        {{ t("refreshingList") }}
      </span>
    </div>
    <SyncContentGroup
      v-for="group in groups"
      :key="group.id"
      :title="group.title"
      :items="group.items"
      :note="group.note"
      @toggle="(keys, included) => $emit('toggle', keys, included)"
    />
  </section>
</template>

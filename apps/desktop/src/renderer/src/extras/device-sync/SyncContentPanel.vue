<script setup lang="ts">
import { deviceSyncT } from "./messages";
import { createScopedTranslator } from "../../i18n";
import { computed } from "vue";
import type { SyncKind, SyncStatus } from "@deepwrite/contracts/renderer";
import SyncContentGroup from "./SyncContentGroup.vue";

const extrasT = createScopedTranslator("extras");
const t = deviceSyncT;

const props = defineProps<{
  items: SyncStatus["items"];
}>();
defineEmits<{
  toggle: [key: string, included: boolean];
  toggleMany: [keys: string[], included: boolean];
}>();
const categories: {
  id: string;
  title: string;
  kinds: SyncKind[];
  note?: string;
}[] = [
  {
    id: "workspace",
    get title() {
      return extrasT("cloudBackup.workspace");
    },
    kinds: ["book", "long-book"]
  },
  {
    id: "skill",
    get title() {
      return extrasT("cloudBackup.skillLibrary");
    },
    kinds: ["skill-library", "skill-group"]
  },
  {
    id: "material",
    get title() {
      return extrasT("cloudBackup.materialLibrary");
    },
    kinds: ["material-library", "material-group"]
  },
  {
    id: "preset",
    get title() {
      return t("dwPresets");
    },
    kinds: ["dw-preset"]
  },
  {
    id: "team",
    get title() {
      return t("agentTeams");
    },
    get note() {
      return t("agentTeamNote");
    },
    kinds: ["agent-team"]
  },
  {
    id: "default",
    get title() {
      return t("teamDefaults");
    },
    kinds: ["team-default"]
  },
  {
    id: "binding",
    get title() {
      return t("teamBindings");
    },
    get note() {
      return t("teamBindingNote");
    },
    kinds: ["team-binding"]
  },
  {
    id: "model",
    get title() {
      return t("modelConfig");
    },
    get note() {
      return t("modelConfigNote");
    },
    kinds: ["model-config"]
  }
];
const groups = computed(() =>
  categories.map((category) => ({
    id: category.id,
    title: category.title,
    note: category.note,
    items: props.items.filter((item) => category.kinds.includes(item.kind))
  }))
);
</script>

<template>
  <section class="sync-card sync-content-panel">
    <h2>{{ t("syncContents") }}</h2>
    <p>{{ t("scopeDescription") }}</p>
    <SyncContentGroup
      v-for="group in groups"
      :key="group.id"
      :title="group.title"
      :items="group.items"
      :note="group.note"
      @toggle="(key, included) => $emit('toggle', key, included)"
      @toggle-many="(keys, included) => $emit('toggleMany', keys, included)"
    />
  </section>
</template>

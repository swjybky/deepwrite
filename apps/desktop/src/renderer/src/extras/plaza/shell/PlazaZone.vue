<script setup lang="ts">
import { provide, ref, watch } from "vue";
import type {
  AgentTeamCatalogSnapshot,
  CatalogSnapshot
} from "@deepwrite/contracts";
import TeamPlazaPage from "../../agent-team-marketplace/TeamPlazaPage.vue";
import SkillPlazaPage from "../../skill-marketplace/SkillPlazaPage.vue";
import PlazaPage from "../PlazaPage.vue";
import WritingPlaza from "../writing/WritingPlaza.vue";
import {
  plazaKindLabel,
  publishCurrentKindKey,
  type PlazaKind
} from "./plazaKinds";
import { shellT as t } from "./shellLabels";
import type { PlazaAccount } from "./usePlazaAccount";

const props = defineProps<{
  active: boolean;
  account: PlazaAccount;
  kinds: readonly PlazaKind[];
  initialKind: PlazaKind;
  catalogSnapshot: CatalogSnapshot | null;
  catalog: AgentTeamCatalogSnapshot | null;
}>();
const emit = defineEmits<{
  publish: [kind: PlazaKind];
  refreshCatalog: [];
  catalogChange: [catalog: AgentTeamCatalogSnapshot];
}>();

const kind = ref(props.initialKind);
provide(publishCurrentKindKey, () => emit("publish", kind.value));
watch(
  () => props.initialKind,
  (next) => (kind.value = next)
);
</script>

<template>
  <div>
    <nav class="kinds" :aria-label="t('kinds')">
      <button
        v-for="item in kinds"
        :key="item"
        type="button"
        :aria-pressed="kind === item"
        @click="kind = item"
      >
        {{ plazaKindLabel(item) }}
      </button>
    </nav>
    <SkillPlazaPage
      v-if="kind === 'skills'"
      :active="active"
      :account="account"
      :catalog-snapshot="catalogSnapshot"
      @refresh-catalog="emit('refreshCatalog')"
    />
    <TeamPlazaPage
      v-else-if="kind === 'teams'"
      :active="active"
      :account="account"
      :catalog="catalog"
      @catalog-change="emit('catalogChange', $event)"
    />
    <PlazaPage
      v-else-if="kind === 'presets' || kind === 'experiences'"
      :key="kind"
      :content-type="kind === 'presets' ? 'dw_preset' : 'experience'"
      :active="active"
      :account="account"
    />
    <WritingPlaza v-else :active="active" :session="account.session" />
  </div>
</template>

<style scoped>
.kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 16px;
}
.kinds button {
  border: 0;
  border-radius: 8px;
  padding: 7px 15px;
  color: var(--text-secondary);
  background: transparent;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.kinds button:hover {
  background: var(--surface-hover);
}
.kinds button[aria-pressed="true"] {
  color: var(--text-primary);
  background: var(--surface-selected);
  font-weight: 600;
}
.kinds button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>

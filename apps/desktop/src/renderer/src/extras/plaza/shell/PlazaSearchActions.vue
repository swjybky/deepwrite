<script setup lang="ts">
import { inject } from "vue";
import AppIcon from "../../../components/AppIcon.vue";
import { sharedT } from "../plazaLabels";
import { publishCurrentKindKey } from "./plazaKinds";
import { shellT as t } from "./shellLabels";

defineProps<{ loading?: boolean }>();
const publish = inject(publishCurrentKindKey);
</script>

<template>
  <div class="search-actions">
    <button class="primary-button compact" type="submit" :disabled="loading">
      {{ sharedT("search") }}
    </button>
    <button
      v-if="publish"
      class="secondary-button compact"
      type="button"
      @click="publish"
    >
      <AppIcon name="plus" :size="14" />{{ t("publish") }}
    </button>
  </div>
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.search-actions {
  display: flex;
  gap: inherit;
}
.secondary-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.secondary-button:hover {
  background: var(--surface-hover);
}
</style>

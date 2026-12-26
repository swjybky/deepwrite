<script setup lang="ts">
import type { PlazaSummary } from "@deepwrite/contracts/renderer";
import { plazaT as t, plazaTypeLabel } from "./plazaLabels";

defineProps<{ item: PlazaSummary }>();
</script>

<template>
  <div class="member-tags">
    <template v-if="item.contentType === 'dw_preset'">
      <span class="badge accent">{{ item.personaName }}</span>
      <span class="badge">{{
        t("groupCount", { count: item.groupCount })
      }}</span>
      <span class="badge">{{ t("modeCount", { count: item.modeCount }) }}</span>
    </template>
    <template v-else>
      <span class="badge accent">{{ plazaTypeLabel(item.workspaceType) }}</span>
      <span class="badge">{{
        t("characterCount", { count: item.characterCount })
      }}</span>
    </template>
  </div>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>

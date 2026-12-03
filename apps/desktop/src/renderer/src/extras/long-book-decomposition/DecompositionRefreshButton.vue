<script setup lang="ts">
import { decompositionT } from "./messages";
import AppIcon from "../../components/AppIcon.vue";
const t = decompositionT;
defineProps<{ disabled?: boolean }>();
defineEmits<{ click: [] }>();
</script>
<template>
  <button
    type="button"
    class="analysis-refresh-button"
    :title="t('refresh')"
    :aria-label="t('refresh')"
    :disabled="disabled"
    @click="$emit('click')"
  >
    <AppIcon name="refresh" :size="16" />
  </button>
</template>

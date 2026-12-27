<script setup lang="ts">
import PlazaDetail from "../PlazaDetail.vue";
import PlazaLoadDialog from "../PlazaLoadDialog.vue";
import type { PlazaController } from "../usePlaza";

const props = defineProps<{ plaza: PlazaController }>();
const { detail, loadTarget } = props.plaza;
</script>

<template>
  <PlazaDetail
    v-if="detail && !loadTarget"
    :detail="detail"
    :action="plaza.useAction(detail)"
    @close="detail = null"
    @like="plaza.toggleLike(detail)"
    @use="plaza.use(detail)"
  />
  <PlazaLoadDialog
    v-if="loadTarget"
    :item="loadTarget"
    @close="loadTarget = null"
    @loaded="plaza.experienceLoaded(loadTarget)"
  />
</template>

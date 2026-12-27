<script setup lang="ts">
import { detachedKey } from "./composables/detachedKey";
import WindowFrame from "./components/WindowFrame.vue";
import { defineAsyncComponent } from "vue";
import StartupFailure from "./i18n/StartupFailure.vue";

const DetachedFeatureWindowShell = defineAsyncComponent({
  loader: () => import("./components/DetachedFeatureWindowShell.vue"),
  errorComponent: StartupFailure
});
const WorkspaceShell = defineAsyncComponent({
  loader: () => import("./WorkspaceShell.vue"),
  errorComponent: StartupFailure
});
</script>

<template>
  <DetachedFeatureWindowShell v-if="detachedKey" :window-key="detachedKey" />
  <WindowFrame v-else><WorkspaceShell /></WindowFrame>
</template>

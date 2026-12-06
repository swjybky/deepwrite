<script setup lang="ts">
import WindowFrame from "./components/WindowFrame.vue";
import { defineAsyncComponent } from "vue";
import StartupFailure from "./i18n/StartupFailure.vue";

const WorkspaceShell = defineAsyncComponent({
  loader: () => import("./WorkspaceShell.vue"),
  errorComponent: StartupFailure
});
</script>

<template>
  <WindowFrame><WorkspaceShell /></WindowFrame>
</template>

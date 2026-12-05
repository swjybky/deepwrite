<script setup lang="ts">
import type {
  FloatingDocumentRect,
  FloatingDocumentWindow as FloatingDocumentWindowState
} from "../composables/floatingDocuments";
import type {
  FloatingCloseGuard,
  FloatingDocumentInitialSeed
} from "../composables/useFloatingDocuments";
import type {
  FloatingCatalogHostPort,
  FloatingLongHostPort,
  FloatingMysteryHostPort
} from "../composables/useFloatingDocumentSession";
import FloatingDocumentWindow from "./FloatingDocumentWindow.vue";

defineProps<{
  windows: readonly FloatingDocumentWindowState[];
  highlightedKey: string | null;
  autoSaveEnabled: boolean;
  consumeInitialSeed: (key: string) => FloatingDocumentInitialSeed | undefined;
  registerFlushHandler: (
    key: string,
    handler: FloatingCloseGuard
  ) => () => void;
  catalogHost: FloatingCatalogHostPort;
  longHost: FloatingLongHostPort;
  mysteryHost: FloatingMysteryHostPort;
}>();

const emit = defineEmits<{
  focus: [key: string];
  close: [key: string];
  updateRect: [key: string, rect: FloatingDocumentRect];
}>();
</script>

<template>
  <FloatingDocumentWindow
    v-for="win in windows"
    :key="win.key"
    :window="win"
    :auto-save-enabled="autoSaveEnabled"
    :highlighted="highlightedKey === win.key"
    :consume-initial-seed="consumeInitialSeed"
    :register-flush-handler="registerFlushHandler"
    :catalog-host="catalogHost"
    :long-host="longHost"
    :mystery-host="mysteryHost"
    @focus="emit('focus', win.key)"
    @close="emit('close', win.key)"
    @update-rect="emit('updateRect', win.key, $event)"
  />
</template>

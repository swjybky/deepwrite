<script setup lang="ts">
import { deepwriteApi } from "../../api/deepwrite";
import PlazaBrowse from "./PlazaBrowse.vue";
import PlazaDialogs from "./shell/PlazaDialogs.vue";
import type { PlazaAccount } from "./shell/usePlazaAccount";
import { useReloadWhenShown } from "./shell/useReloadWhenShown";
import { usePlaza } from "./usePlaza";

const props = defineProps<{
  contentType: "dw_preset" | "experience";
  active: boolean;
  account: PlazaAccount;
}>();

const plaza = usePlaza({
  contentType: props.contentType,
  api: () => deepwriteApi(),
  account: props.account
});
useReloadWhenShown(
  () => props.active,
  props.account,
  () => {
    void plaza.loadBrowse();
    void plaza.loadLocalPresets();
  }
);
</script>

<template>
  <PlazaBrowse :plaza="plaza" />
  <PlazaDialogs :plaza="plaza" />
</template>

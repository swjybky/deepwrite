<script setup lang="ts">
import type { CatalogSnapshot } from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../api/deepwrite";
import type { PlazaAccount } from "../plaza/shell/usePlazaAccount";
import { useReloadWhenShown } from "../plaza/shell/useReloadWhenShown";
import SkillPlazaBrowse from "./SkillPlazaBrowse.vue";
import SkillPlazaDialogs from "./SkillPlazaDialogs.vue";
import { useSkillPlaza } from "./useSkillPlaza";

const props = defineProps<{
  active: boolean;
  account: PlazaAccount;
  catalogSnapshot: CatalogSnapshot | null;
}>();
const emit = defineEmits<{ refreshCatalog: [] }>();

const plaza = useSkillPlaza({
  api: () => deepwriteApi(),
  account: props.account,
  catalog: () => props.catalogSnapshot,
  onInstalled: () => emit("refreshCatalog")
});
useReloadWhenShown(
  () => props.active,
  props.account,
  () => void plaza.loadBrowse()
);
</script>

<template>
  <SkillPlazaBrowse :plaza="plaza" />
  <SkillPlazaDialogs :plaza="plaza" />
</template>

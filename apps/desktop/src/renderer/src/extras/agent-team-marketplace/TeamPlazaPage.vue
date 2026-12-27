<script setup lang="ts">
import type { AgentTeamCatalogSnapshot } from "@deepwrite/contracts";
import { deepwriteApi } from "../../api/deepwrite";
import type { PlazaAccount } from "../plaza/shell/usePlazaAccount";
import { useReloadWhenShown } from "../plaza/shell/useReloadWhenShown";
import TeamPlazaBrowse from "./TeamPlazaBrowse.vue";
import TeamPlazaDetail from "./TeamPlazaDetail.vue";
import { useTeamPlaza } from "./useTeamPlaza";

const props = defineProps<{
  active: boolean;
  account: PlazaAccount;
  catalog: AgentTeamCatalogSnapshot | null;
}>();
const emit = defineEmits<{
  catalogChange: [catalog: AgentTeamCatalogSnapshot];
}>();

const plaza = useTeamPlaza({
  api: () => deepwriteApi(),
  account: props.account,
  catalog: () => props.catalog,
  onCatalogChange: (catalog) => emit("catalogChange", catalog)
});
useReloadWhenShown(
  () => props.active,
  props.account,
  () => void plaza.loadBrowse()
);
</script>

<template>
  <TeamPlazaBrowse :plaza="plaza" />
  <TeamPlazaDetail :plaza="plaza" />
</template>

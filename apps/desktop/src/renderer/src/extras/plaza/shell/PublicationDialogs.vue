<script setup lang="ts">
import type {
  AgentTeamCatalogSnapshot,
  CatalogSnapshot,
  PlazaMyPublication
} from "@deepwrite/contracts";
import { deepwriteApi } from "../../../api/deepwrite";
import TeamPlazaDetail from "../../agent-team-marketplace/TeamPlazaDetail.vue";
import { useTeamPlaza } from "../../agent-team-marketplace/useTeamPlaza";
import SkillPlazaDialogs from "../../skill-marketplace/SkillPlazaDialogs.vue";
import { useSkillPlaza } from "../../skill-marketplace/useSkillPlaza";
import { usePlaza } from "../usePlaza";
import PlazaDialogs from "./PlazaDialogs.vue";
import { publicationTarget } from "./plazaKinds";
import type { PlazaAccount } from "./usePlazaAccount";

const props = defineProps<{
  account: PlazaAccount;
  catalogSnapshot: CatalogSnapshot | null;
  catalog: AgentTeamCatalogSnapshot | null;
}>();
const emit = defineEmits<{
  refreshCatalog: [];
  catalogChange: [catalog: AgentTeamCatalogSnapshot];
}>();

const api = () => deepwriteApi();
const { account } = props;
const skills = useSkillPlaza({
  api,
  account,
  catalog: () => props.catalogSnapshot,
  onInstalled: () => emit("refreshCatalog")
});
const teams = useTeamPlaza({
  api,
  account,
  catalog: () => props.catalog,
  onCatalogChange: (catalog) => emit("catalogChange", catalog)
});
const presets = usePlaza({ contentType: "dw_preset", api, account });
const experiences = usePlaza({ contentType: "experience", api, account });

/** Shows the author's own copy, whatever its review status. */
async function open(item: PlazaMyPublication): Promise<void> {
  const target = publicationTarget(item);
  if (target.kind === "skills") return skills.openDetail(target, true);
  if (target.kind === "teams") return teams.openDetail(target, true);
  if (target.kind === "experiences")
    return experiences.openDetail(target, true);
  if (target.kind === "presets") {
    await presets.loadLocalPresets();
    return presets.openDetail(target, true);
  }
}
defineExpose({ open });
</script>

<template>
  <SkillPlazaDialogs :plaza="skills" />
  <TeamPlazaDetail :plaza="teams" />
  <PlazaDialogs :plaza="presets" />
  <PlazaDialogs :plaza="experiences" />
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import type {
  CharacterRoleTier,
  WorkGraphKind,
  WorkGraphPayload
} from "@deepwrite/contracts/renderer";
import { resolveNodeRoleTier } from "@deepwrite/shared";
import { graphItems, itemType } from "../../utils/workGraphView";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { t } from "./messages";
const props = defineProps<{
  payload: WorkGraphPayload;
  kind?: WorkGraphKind | undefined;
  characterGroupsById?: ReadonlyMap<string, string> | undefined;
}>();
function rowTier(
  item: ReturnType<typeof graphItems>[number]
): CharacterRoleTier | undefined {
  if (props.kind !== "character_relation" || !("position" in item))
    return undefined;
  return resolveNodeRoleTier(item, props.characterGroupsById);
}
const emit = defineEmits<{ add: [link: boolean] }>();
const store = useWorkGraphStore();
const search = ref("");
const labels = computed(
  () =>
    new Map(
      (props.payload.renderer === "network"
        ? props.payload.nodes
        : props.payload.locations
      ).map((n) => [n.id, n.label])
    )
);
const rows = computed(() =>
  graphItems(props.payload)
    .map((item) => ({
      item,
      name: item.label || ("routeType" in item ? t(item.routeType) : ""),
      detail:
        "source" in item
          ? labels.value.get(item.source) +
            " → " +
            labels.value.get(item.target)
          : item.summary
    }))
    .filter((r) =>
      [r.name, r.detail]
        .join(" ")
        .toLowerCase()
        .includes(search.value.trim().toLowerCase())
    )
);
</script>
<template>
  <div class="graph-list">
    <header>
      <input v-model="search" type="search" :placeholder="t('search')" /><button
        @click="emit('add', false)"
      >
        +
        {{
          t(payload.renderer === "network" ? "addNode" : "addLocation")
        }}</button
      ><button :disabled="labels.size < 2" @click="emit('add', true)">
        + {{ t(payload.renderer === "network" ? "addEdge" : "addRoute") }}
      </button>
    </header>
    <table>
      <tbody>
        <tr
          v-for="{ item, name, detail } in rows"
          :key="itemType(item) + item.id"
          :class="{ active: store.selectedItem === item }"
          @click="store.selectedItem = item"
        >
          <td>{{ t(itemType(item)) }}</td>
          <td>
            <div class="list-name-row">
              <i
                v-if="rowTier(item)"
                :class="['wg-tier-dot', `is-${rowTier(item)}`]"
              />
              <strong>{{ name }}</strong>
              <span v-if="rowTier(item)" class="list-tier-badge">{{
                t(rowTier(item)!)
              }}</span>
            </div>
            <div>{{ detail }}</div>
          </td>
          <td>
            <button @click="store.selectedItem = item">{{ t("edit") }}</button
            ><button class="danger" @click.stop="store.deleteItem(item)">
              {{ t("delete") }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length">{{ t("noResults") }}</p>
  </div>
</template>
<style scoped>
.graph-list {
  height: 100%;
  overflow: auto;
  padding: 12px;
}
header {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
input {
  flex: 1;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 12px;
}
td {
  padding: 9px 4px;
  border-bottom: 1px solid var(--theme-line-soft);
  color: var(--text-secondary);
  cursor: pointer;
}
td:nth-child(2) {
  width: 100%;
  overflow-wrap: anywhere;
}
td:not(:nth-child(2)) {
  white-space: nowrap;
}
strong {
  color: var(--text-primary);
}
.list-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.list-tier-badge {
  font-size: 0.72rem;
  color: var(--text-secondary);
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-hover);
}
tr:hover,
.active {
  background: var(--accent-soft);
}
</style>

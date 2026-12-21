<script setup lang="ts">
import { computed, inject, ref } from "vue";
import {
  CHARACTER_ROLE_TIERS,
  CharacterRoleTierSchema,
  GeoMapLocationSchema,
  GeoMapRouteSchema,
  NetworkEdgePolaritySchema,
  type CharacterRoleTier
} from "@deepwrite/contracts/renderer";
import { resolveNodeRoleTier } from "@deepwrite/shared";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { graphJumpKey, itemType } from "../../utils/workGraphView";
import { t } from "./messages";
const props = defineProps<{
  characterGroupsById?: ReadonlyMap<string, string> | undefined;
}>();
const store = useWorkGraphStore();
const item = computed(() => store.selectedItem);
const isCharacterNode = computed(
  () =>
    store.activeDocument?.kind === "character_relation" &&
    Boolean(item.value && "position" in item.value)
);
const resolvedRoleTier = computed<CharacterRoleTier | "">(() => {
  if (!item.value || !("position" in item.value)) return "";
  return resolveNodeRoleTier(item.value, props.characterGroupsById) ?? "";
});
function setRoleTier(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (!item.value || !("position" in item.value)) return;
  if (!value) {
    delete item.value.roleTier;
  } else {
    const parsed = CharacterRoleTierSchema.safeParse(value);
    if (!parsed.success) return;
    item.value.roleTier = parsed.data;
  }
  store.saveDocumentDebounced();
}
const stagesText = computed(() =>
  item.value && "position" in item.value
    ? (item.value.stages ?? []).join(", ")
    : ""
);
function setStages(event: Event) {
  if (!item.value || !("position" in item.value)) return;
  const raw = (event.target as HTMLInputElement).value;
  const values = [
    ...new Set(
      raw
        .split(/[,，、]+/u)
        .map((s) => s.trim())
        .filter((s) => s && s !== "all")
    )
  ];
  if (values.length) item.value.stages = values;
  else delete item.value.stages;
  store.saveDocumentDebounced();
}
const payload = computed(() => store.activeDocument?.payload);
const group = computed(() => {
  const p = payload.value,
    i = item.value;
  if (!i || !p) return;
  if (p.renderer === "network" && "position" in i)
    return p.groups.find((g) => g.id === i.groupId)?.label;
  if (p.renderer === "geo_map" && "category" in i)
    return p.regions.find((g) => g.id === i.regionId)?.label;
  return undefined;
});
const position = computed(() =>
  !item.value
    ? null
    : "position" in item.value
      ? item.value.position
      : "category" in item.value
        ? item.value
        : null
);
const navigate = inject(graphJumpKey);
const missing = ref(false);
async function jump(state = false) {
  if (store.book && item.value?.sourceRef && navigate)
    missing.value = !(await navigate(store.book, item.value.sourceRef, state));
}
function rename(event: Event) {
  const field = event.target as HTMLInputElement;
  if (!item.value) return;
  if (!field.value.trim()) {
    field.value = item.value.label ?? "";
    return;
  }
  item.value.label = field.value.trim();
  store.saveDocumentDebounced();
}
</script>
<template>
  <aside
    v-if="item"
    class="graph-inspector"
    :aria-label="t('details')"
    @change="store.saveDocumentDebounced()"
  >
    <header>
      <strong>{{ t(itemType(item)) }}</strong
      ><button :aria-label="t('close')" @click="store.selectedItem = null">
        ×
      </button>
    </header>
    <p
      v-if="missing || ('sourceMissing' in item && item.sourceMissing)"
      role="alert"
    >
      {{ t("missing") }}
    </p>
    <div class="tags">
      <span v-if="isCharacterNode && resolvedRoleTier" class="tier-tag">
        <i :class="['wg-tier-dot', `is-${resolvedRoleTier}`]" />
        {{ t(resolvedRoleTier) }}
      </span>
      <span v-if="group">{{ group }}</span
      ><span v-if="'polarity' in item">{{ t(item.polarity) }}</span
      ><span v-if="'stage' in item && item.stage">{{ item.stage }}</span
      ><span v-if="'stages' in item && item.stages?.length">{{
        item.stages.join(" · ")
      }}</span
      ><span v-if="'episodes' in item && item.episodes">{{
        item.episodes.join(" · ")
      }}</span
      ><span v-for="tag in 'tags' in item ? item.tags : []" :key="tag">{{
        tag
      }}</span>
    </div>
    <label
      >{{ t("name")
      }}<input maxlength="512" :value="item.label" @change="rename"
    /></label>
    <label v-if="'position' in item"
      >{{ t("subtitle")
      }}<input v-model="item.subtitle" @input="store.saveDocumentDebounced()"
    /></label>
    <label v-if="isCharacterNode"
      >{{ t("roleTier")
      }}<select
        :value="resolvedRoleTier"
        data-testid="wg-inspector-role-tier"
        @change="setRoleTier"
      >
        <option value="">{{ t("roleTierUnset") }}</option>
        <option v-for="tier in CHARACTER_ROLE_TIERS" :key="tier" :value="tier">
          {{ t(tier) }}
        </option>
      </select></label
    >
    <label v-if="isCharacterNode"
      >{{ t("stages")
      }}<input
        :value="stagesText"
        :placeholder="t('stagesPlaceholder')"
        data-testid="wg-inspector-stages"
        @change="setStages"
    /></label>
    <label v-if="'polarity' in item"
      >{{ t("polarity")
      }}<select v-model="item.polarity">
        <option
          v-for="v in NetworkEdgePolaritySchema.options"
          :key="v"
          :value="v"
        >
          {{ t(v) }}
        </option>
      </select></label
    >
    <label v-if="'category' in item"
      >{{ t("category")
      }}<select v-model="item.category">
        <option
          v-for="v in GeoMapLocationSchema.shape.category.options"
          :key="v"
          :value="v"
        >
          {{ t(v) }}
        </option>
      </select></label
    >
    <label v-if="'routeType' in item"
      >{{ t("category")
      }}<select v-model="item.routeType">
        <option
          v-for="v in GeoMapRouteSchema.shape.routeType.options"
          :key="v"
          :value="v"
        >
          {{ t(v) }}
        </option>
      </select></label
    >
    <label
      >{{ t("summary") }}
      <textarea
        v-if="'polarity' in item"
        v-model="item.description"
        rows="4"
        @input="store.saveDocumentDebounced()"
      />
      <textarea
        v-else-if="'routeType' in item"
        v-model="item.travelConstraint"
        rows="4"
        @input="store.saveDocumentDebounced()"
      />
      <textarea
        v-else
        v-model="item.summary"
        rows="4"
        @input="store.saveDocumentDebounced()"
      />
    </label>
    <blockquote v-if="'evidence' in item && item.evidence">
      {{ t("evidence") }} · {{ item.evidence }}
    </blockquote>
    <label v-if="position" class="check"
      ><input v-model="position.pinned" type="checkbox" />{{
        t("pinned")
      }}</label
    >
    <button
      v-if="position"
      class="accent"
      @click="
        store.focusNodeId = store.focusNodeId === item.id ? null : item.id
      "
    >
      {{ t(store.focusNodeId === item.id ? "showAll" : "focus") }}
    </button>
    <div v-if="item.sourceRef && navigate">
      <button @click="jump()">
        {{ t("source") }}
        {{
          item.sourceRef.entityKind === "catalog_draft_section" ? t("body") : ""
        }}
      </button>
      <button
        v-if="item.sourceRef.entityKind === 'catalog_draft_section'"
        @click="jump(true)"
      >
        {{ t("state") }}
      </button>
    </div>
    <button class="danger" @click="store.deleteItem(item)">
      {{ t("delete") }}
    </button>
  </aside>
</template>
<style scoped>
.graph-inspector {
  position: absolute;
  inset: 0 0 0 auto;
  z-index: 2;
  width: min(268px, 85%);
  padding: 14px;
  border-left: 1px solid var(--theme-line);
  background: var(--surface-raised);
  box-shadow: -6px 0 24px
    color-mix(in srgb, var(--text-primary) 7%, transparent);
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  overflow-wrap: anywhere;
  animation: slide 0.16s ease-out;
}
@keyframes slide {
  from {
    transform: translateX(100%);
  }
}
header,
.tags,
.check {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
header {
  justify-content: space-between;
}
.tags:empty {
  display: none;
}
.tags span {
  background: var(--accent-soft);
  color: var(--accent);
  padding: 3px 7px;
  border-radius: 6px;
}
.tags .tier-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--surface-hover);
  color: var(--text-primary);
}
label:not(.check) {
  display: grid;
  gap: 4px;
  color: var(--text-secondary);
}
blockquote {
  margin: 0;
  padding: 8px;
  border-left: 2px solid var(--accent);
  background: var(--surface-muted);
}
p {
  color: var(--warning);
}
</style>

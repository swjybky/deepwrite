<script setup lang="ts">
import { computed, watch } from "vue";
import { createScopedTranslator } from "../i18n";
import type {
  LinkedMaterialIdsByKind,
  LinkedResourceEntriesByLibrary,
  LinkedSkillIdsByKind
} from "@deepwrite/contracts";
import AppIcon from "./AppIcon.vue";
import BookBindingsPicker, {
  type BookBindingsPickerItem,
  type BookBindingsPickerSection
} from "./BookBindingsPicker.vue";
import { bindingsT } from "./bookBindingsLabels";
import { sharingT } from "./librarySharingLabels";
import {
  useBookLibrarySelection,
  type BookLibrarySelectionProps
} from "../composables/useBookLibrarySelection";

const t = createScopedTranslator("components.bookLibraryBindings");
const props = defineProps<
  BookLibrarySelectionProps & {
    loading?: boolean;
    submitting?: boolean;
    domain?: "skill" | "material";
  }
>();
const emit = defineEmits<{
  change: [
    value: {
      linkedMaterialIdsByKind: LinkedMaterialIdsByKind;
      linkedSkillIdsByKind: LinkedSkillIdsByKind;
      linkedMaterialIds: string[];
      linkedSkillIds: string[];
      linkedMaterialEntries?: LinkedResourceEntriesByLibrary | undefined;
      linkedSkillEntries?: LinkedResourceEntriesByLibrary | undefined;
    }
  ];
}>();

const {
  selectedMaterialSet,
  selectedSkillSet,
  selectedMaterialEntries,
  selectedSkillEntries,
  materialSelectionCount,
  skillSelectionCount,
  materialSearchQuery,
  skillSearchQuery,
  materialTagFilter,
  skillTagFilter,
  materialItems,
  skillItems,
  filteredMaterialItems,
  filteredSkillItems,
  materialTagFilterOptions,
  skillTagFilterOptions,
  availableMaterialGroups,
  availableSkillGroups,
  unboundMaterialEntries,
  unboundSkillEntries,
  missingMaterialIds,
  missingSkillIds,
  missingMaterialEntries,
  missingSkillEntries,
  validMaterialGroupMemberIds,
  validSkillGroupMemberIds,
  getMaterialLibraryMode,
  getSkillLibraryMode,
  isMaterialGroupSelected,
  isMaterialGroupIndeterminate,
  isSkillGroupSelected,
  isSkillGroupIndeterminate,
  toggleMaterialGroup,
  toggleSkillGroup,
  toggleMaterialLibrary,
  toggleSkillLibrary,
  toggleMaterialEntry,
  toggleSkillEntry,
  removeMaterialEntry,
  removeSkillEntry,
  selectedMaterialLinks,
  selectedSkillLinks,
  selectedFlatMaterialIds,
  selectedFlatSkillIds,
  selectedMaterialEntriesMap,
  selectedSkillEntriesMap
} = useBookLibrarySelection(props);

function buildPickerItems(
  kind: "skill" | "material"
): BookBindingsPickerItem[] {
  const isSkill = kind === "skill";
  const items = isSkill
    ? filteredSkillItems.value
    : filteredMaterialItems.value;
  const getMode = isSkill ? getSkillLibraryMode : getMaterialLibraryMode;
  return items.map((item) => {
    const mode = getMode(item.id);
    const selectedEntries =
      mode.mode === "entries" ? new Set(mode.entryIds) : undefined;
    const validSelectedCount =
      mode.mode === "entries"
        ? item.entries.filter((entry) => selectedEntries!.has(entry.id)).length
        : 0;
    return {
      id: item.id,
      title: item.title,
      tag: item.tag,
      meta:
        mode.mode === "entries"
          ? bindingsT("partialEntryCount", {
              selected: validSelectedCount,
              total: item.entryCount
            })
          : sharingT("entryCount", { count: item.entryCount }),
      metaHighlight: mode.mode === "entries",
      checked: mode.mode === "all",
      indeterminate: mode.mode === "entries",
      autoExpand: item.autoExpand,
      entries: item.visibleEntries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        checked:
          mode.mode === "all" ||
          (mode.mode === "entries" && selectedEntries!.has(entry.id))
      }))
    };
  });
}

function buildPickerSections(
  kind: "skill" | "material"
): BookBindingsPickerSection[] | undefined {
  const isSkill = kind === "skill";
  const unbound = isSkill
    ? unboundSkillEntries.value
    : unboundMaterialEntries.value;
  const tag = isSkill ? skillTagFilter.value : materialTagFilter.value;
  if (unbound.length === 0 || tag) return undefined;
  const query = (isSkill ? skillSearchQuery.value : materialSearchQuery.value)
    .trim()
    .toLocaleLowerCase();
  const entryMap = isSkill
    ? selectedSkillEntries.value
    : selectedMaterialEntries.value;
  const filteredUnbound = unbound
    .filter(
      (entry) => !query || entry.title.toLocaleLowerCase().includes(query)
    )
    .map<BookBindingsPickerItem>((entry) => ({
      id: `${entry.libraryId}\u0000${entry.entryId}`,
      title: entry.title,
      checked: Boolean(entryMap?.[entry.libraryId]?.includes(entry.entryId)),
      entryLibraryId: entry.libraryId,
      entryId: entry.entryId
    }));
  const libItems = buildPickerItems(kind);
  const allCount = isSkill
    ? skillItems.value.length
    : materialItems.value.length;
  return [
    {
      id: "library",
      items: libItems,
      emptyText:
        allCount === 0
          ? sharingT("noLibrariesAvailable")
          : sharingT("noMatchingLibraries")
    },
    {
      id: "entry",
      label: bindingsT(isSkill ? "individualSkills" : "individualMaterials"),
      items: filteredUnbound,
      emptyText: bindingsT("noMatches")
    }
  ];
}

const skillPickerItems = computed(() => buildPickerItems("skill"));
const materialPickerItems = computed(() => buildPickerItems("material"));
const skillPickerSections = computed(() => buildPickerSections("skill"));
const materialPickerSections = computed(() => buildPickerSections("material"));

watch(
  () =>
    [
      selectedMaterialLinks(),
      selectedSkillLinks(),
      selectedFlatMaterialIds(),
      selectedFlatSkillIds(),
      selectedMaterialEntriesMap(),
      selectedSkillEntriesMap()
    ] as const,
  ([
    linkedMaterialIdsByKind,
    linkedSkillIdsByKind,
    linkedMaterialIds,
    linkedSkillIds,
    linkedMaterialEntries,
    linkedSkillEntries
  ]) =>
    emit("change", {
      linkedMaterialIdsByKind,
      linkedSkillIdsByKind,
      linkedMaterialIds,
      linkedSkillIds,
      ...(linkedMaterialEntries ? { linkedMaterialEntries } : {}),
      ...(linkedSkillEntries ? { linkedSkillEntries } : {})
    }),
  { immediate: true, deep: true }
);
</script>

<template>
  <section
    v-if="domain !== 'material'"
    class="create-short-binding-panel lib-picker-stack"
    aria-labelledby="create-short-skill-heading"
  >
    <div class="create-short-binding-heading">
      <span class="create-short-binding-icon"
        ><AppIcon name="library" :size="17"
      /></span>
      <div>
        <h3 id="create-short-skill-heading">
          {{ t("linkSkillLibraries") }}
        </h3>
      </div>
    </div>

    <div v-if="availableSkillGroups.length" class="lib-picker-groups">
      <span class="lib-picker-groups-label">{{
        sharingT("quickSelectGroups")
      }}</span>
      <div class="lib-picker-group-chips">
        <button
          v-for="group in availableSkillGroups"
          :key="group.id"
          class="lib-picker-group-chip"
          :class="{
            'is-active': isSkillGroupSelected(group),
            'is-partial': isSkillGroupIndeterminate(group)
          }"
          type="button"
          :disabled="loading || submitting"
          @click="toggleSkillGroup(group.id)"
        >
          <span>{{ group.title }}</span>
          <span class="lib-picker-group-count">{{
            sharingT("groupMemberCount", {
              count: validSkillGroupMemberIds(group).length
            })
          }}</span>
        </button>
      </div>
    </div>

    <div
      v-if="missingSkillIds.length || missingSkillEntries.length"
      class="lib-picker-missing-list"
    >
      <span
        v-for="id in missingSkillIds"
        :key="id"
        class="lib-picker-missing-chip"
      >
        {{ sharingT("missingLibraryLabel", { id }) }}
        <button
          type="button"
          :aria-label="sharingT('removeMissingBinding', { id })"
          :disabled="submitting"
          @click="toggleSkillLibrary(id)"
        >
          ×
        </button>
      </span>
      <span
        v-for="entry in missingSkillEntries"
        :key="`${entry.libraryId}:${entry.entryId}`"
        class="lib-picker-missing-chip"
      >
        {{
          bindingsT("missingEntryLabel", {
            library: entry.libraryTitle ?? entry.libraryId,
            entryId: entry.entryId
          })
        }}
        <button
          type="button"
          :aria-label="sharingT('removeMissingBinding', { id: entry.entryId })"
          :disabled="submitting"
          @click="removeSkillEntry(entry.libraryId, entry.entryId)"
        >
          ×
        </button>
      </span>
    </div>

    <BookBindingsPicker
      :label="t('linkSkillLibraries')"
      :items="skillPickerItems"
      :sections="skillPickerSections"
      :selected="selectedSkillSet"
      :empty-text="
        skillItems.length === 0
          ? sharingT('noLibrariesAvailable')
          : sharingT('noMatchingLibraries')
      "
      :loading="loading || submitting"
      :search="skillSearchQuery"
      :search-placeholder="bindingsT('searchSkills')"
      :tag="skillTagFilter"
      :tag-options="skillTagFilterOptions"
      @toggle="toggleSkillLibrary"
      @toggle-entry="toggleSkillEntry"
      @update:search="skillSearchQuery = $event"
      @update:tag="skillTagFilter = $event"
    />
    <span class="lib-picker-count">
      {{ sharingT("selectedCount", { count: skillSelectionCount }) }}
    </span>
  </section>

  <section
    v-if="domain !== 'skill'"
    class="create-short-binding-panel lib-picker-stack"
    aria-labelledby="create-short-material-heading"
  >
    <div class="create-short-binding-heading">
      <span class="create-short-binding-icon"
        ><AppIcon name="archive" :size="17"
      /></span>
      <div>
        <h3 id="create-short-material-heading">
          {{ t("linkMaterialLibraries") }}
        </h3>
      </div>
    </div>

    <div v-if="availableMaterialGroups.length" class="lib-picker-groups">
      <span class="lib-picker-groups-label">{{
        sharingT("quickSelectGroups")
      }}</span>
      <div class="lib-picker-group-chips">
        <button
          v-for="group in availableMaterialGroups"
          :key="group.id"
          class="lib-picker-group-chip"
          :class="{
            'is-active': isMaterialGroupSelected(group),
            'is-partial': isMaterialGroupIndeterminate(group)
          }"
          type="button"
          :disabled="loading || submitting"
          @click="toggleMaterialGroup(group.id)"
        >
          <span>{{ group.title }}</span>
          <span class="lib-picker-group-count">{{
            sharingT("groupMemberCount", {
              count: validMaterialGroupMemberIds(group).length
            })
          }}</span>
        </button>
      </div>
    </div>

    <div
      v-if="missingMaterialIds.length || missingMaterialEntries.length"
      class="lib-picker-missing-list"
    >
      <span
        v-for="id in missingMaterialIds"
        :key="id"
        class="lib-picker-missing-chip"
      >
        {{ sharingT("missingLibraryLabel", { id }) }}
        <button
          type="button"
          :aria-label="sharingT('removeMissingBinding', { id })"
          :disabled="submitting"
          @click="toggleMaterialLibrary(id)"
        >
          ×
        </button>
      </span>
      <span
        v-for="entry in missingMaterialEntries"
        :key="`${entry.libraryId}:${entry.entryId}`"
        class="lib-picker-missing-chip"
      >
        {{
          bindingsT("missingEntryLabel", {
            library: entry.libraryTitle ?? entry.libraryId,
            entryId: entry.entryId
          })
        }}
        <button
          type="button"
          :aria-label="sharingT('removeMissingBinding', { id: entry.entryId })"
          :disabled="submitting"
          @click="removeMaterialEntry(entry.libraryId, entry.entryId)"
        >
          ×
        </button>
      </span>
    </div>

    <BookBindingsPicker
      :label="t('linkMaterialLibraries')"
      :items="materialPickerItems"
      :sections="materialPickerSections"
      :selected="selectedMaterialSet"
      :empty-text="
        materialItems.length === 0
          ? sharingT('noLibrariesAvailable')
          : sharingT('noMatchingLibraries')
      "
      :loading="loading || submitting"
      :search="materialSearchQuery"
      :search-placeholder="bindingsT('searchMaterials')"
      :tag="materialTagFilter"
      :tag-options="materialTagFilterOptions"
      @toggle="toggleMaterialLibrary"
      @toggle-entry="toggleMaterialEntry"
      @update:search="materialSearchQuery = $event"
      @update:tag="materialTagFilter = $event"
    />
    <span class="lib-picker-count">
      {{ sharingT("selectedCount", { count: materialSelectionCount }) }}
    </span>
  </section>
</template>

<style scoped src="./library-sharing-picker.css"></style>
<style scoped>
.lib-picker-group-chip.is-partial {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--theme-line));
  background: color-mix(in srgb, var(--accent-soft) 50%, var(--surface-raised));
}
</style>

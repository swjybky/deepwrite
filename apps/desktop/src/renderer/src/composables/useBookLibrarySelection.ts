import { computed, ref, watch } from "vue";
import {
  canonicalizeResourceEntryBindings,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  getLibraryBindingMode,
  materialIdsToByKind,
  removeEntrySelection,
  resolveResourceBindings,
  setLibrariesWholeSelection,
  skillIdsToByKind,
  toggleEntrySelection,
  toggleWholeLibrarySelection,
  type CatalogIndexSnapshot,
  type LibraryBindingMode,
  type LinkedMaterialIdsByKind,
  type LinkedResourceEntriesByLibrary,
  type LinkedSkillIdsByKind,
  type MaterialKind,
  type MaterialLibrary,
  type MaterialLibraryGroup,
  type SkillKind,
  type SkillLibrary,
  type SkillLibraryGroup
} from "@deepwrite/contracts/renderer";
import {
  formatMaterialTagBadge,
  formatSkillTagBadge,
  sharingT
} from "../components/librarySharingLabels";

export interface BookLibrarySelectionProps {
  materials: readonly (
    MaterialLibrary | CatalogIndexSnapshot["materials"][number]
  )[];
  skills: readonly (SkillLibrary | CatalogIndexSnapshot["skills"][number])[];
  materialGroups: readonly MaterialLibraryGroup[];
  skillGroups: readonly SkillLibraryGroup[];
  workspaceType:
    "short" | "script" | "long" | "academic" | "wemedia" | "mystery";
  initialMaterials?: LinkedMaterialIdsByKind | undefined;
  initialSkills?: LinkedSkillIdsByKind | undefined;
  initialMaterialIds?: readonly string[] | undefined;
  initialSkillIds?: readonly string[] | undefined;
  initialMaterialEntries?: LinkedResourceEntriesByLibrary | undefined;
  initialSkillEntries?: LinkedResourceEntriesByLibrary | undefined;
  preserveMissing?: boolean;
}

export interface BookLibraryPickerEntry {
  id: string;
  title: string;
}

export interface BookLibraryPickerItem {
  id: string;
  title: string;
  tag: string;
  entryCount: number;
  entries: readonly BookLibraryPickerEntry[];
}

export interface FilteredBookLibraryPickerItem extends BookLibraryPickerItem {
  visibleEntries: readonly BookLibraryPickerEntry[];
  autoExpand: boolean;
}

export interface MissingEntryBinding {
  libraryId: string;
  libraryTitle?: string | undefined;
  entryId: string;
  missingLibrary: boolean;
}

export interface UnboundEntryItem {
  libraryId: string;
  entryId: string;
  title: string;
}

export function useBookLibrarySelection(props: BookLibrarySelectionProps) {
  const selectedMaterialLibraryIds = ref<string[]>([]);
  const selectedSkillLibraryIds = ref<string[]>([]);
  const selectedMaterialEntries = ref<
    LinkedResourceEntriesByLibrary | undefined
  >(undefined);
  const selectedSkillEntries = ref<LinkedResourceEntriesByLibrary | undefined>(
    undefined
  );
  const materialSearchQuery = ref("");
  const skillSearchQuery = ref("");
  const materialTagFilter = ref("");
  const skillTagFilter = ref("");

  // Library type is retained in persisted manifests for backwards compatibility,
  // but short stories, scripts, and long-form books all bind from one shared pool.
  const workspaceMaterials = computed(() =>
    props.materials.filter((library) => !library.isUnbound)
  );
  const workspaceSkills = computed(() =>
    props.skills.filter((library) => !library.isUnbound)
  );
  const allMaterialById = computed(
    () =>
      new Map(
        props.materials.map((material) => [material.id, material] as const)
      )
  );
  const allSkillById = computed(
    () => new Map(props.skills.map((skill) => [skill.id, skill] as const))
  );
  const materialById = computed(
    () =>
      new Map(
        workspaceMaterials.value.map(
          (material) => [material.id, material] as const
        )
      )
  );
  const skillById = computed(
    () =>
      new Map(workspaceSkills.value.map((skill) => [skill.id, skill] as const))
  );

  const unboundMaterialEntries = computed<UnboundEntryItem[]>(() =>
    props.materials
      .filter((library) => library.isUnbound)
      .flatMap((library) =>
        (library.entries ?? []).map((entry) => ({
          libraryId: library.id,
          entryId: entry.id,
          title: entry.title
        }))
      )
  );

  const unboundSkillEntries = computed<UnboundEntryItem[]>(() =>
    props.skills
      .filter((library) => library.isUnbound)
      .flatMap((library) =>
        (library.entries ?? []).map((entry) => ({
          libraryId: library.id,
          entryId: entry.id,
          title: entry.title
        }))
      )
  );

  const materialItems = computed<BookLibraryPickerItem[]>(() =>
    workspaceMaterials.value.map((library) => {
      const genreLabel = [library.parentGenre, library.subGenre]
        .map((value) => value.trim())
        .filter(Boolean)
        .join(" / ");
      const baseTitle = genreLabel
        ? `${library.title} · ${genreLabel}`
        : library.title;
      const entries = Array.isArray(library.entries)
        ? library.entries.map((entry) => ({ id: entry.id, title: entry.title }))
        : [];
      return {
        id: library.id,
        title: library.isBuiltin
          ? `${baseTitle} (${sharingT("officialSuffix")})`
          : baseTitle,
        tag: formatMaterialTagBadge(library),
        entryCount: entries.length,
        entries
      };
    })
  );

  const skillItems = computed<BookLibraryPickerItem[]>(() =>
    workspaceSkills.value.map((library) => {
      const entries = Array.isArray(library.entries)
        ? library.entries.map((entry) => ({ id: entry.id, title: entry.title }))
        : [];
      return {
        id: library.id,
        title: library.isBuiltin
          ? `${library.title} (${sharingT("officialSuffix")})`
          : library.title,
        tag: formatSkillTagBadge(library),
        entryCount: entries.length,
        entries
      };
    })
  );

  const materialTagFilterOptions = computed(() => {
    const tags = [...new Set(materialItems.value.map((item) => item.tag))];
    return [
      { value: "", label: sharingT("allTags") },
      ...tags.map((tag) => ({ value: tag, label: tag }))
    ];
  });

  const skillTagFilterOptions = computed(() => {
    const tags = [...new Set(skillItems.value.map((item) => item.tag))];
    return [
      { value: "", label: sharingT("allTags") },
      ...tags.map((tag) => ({ value: tag, label: tag }))
    ];
  });

  function filterItems(
    items: readonly BookLibraryPickerItem[],
    rawQuery: string,
    tag: string
  ): FilteredBookLibraryPickerItem[] {
    const query = rawQuery.trim().toLocaleLowerCase();
    const result: FilteredBookLibraryPickerItem[] = [];
    for (const item of items) {
      if (tag && item.tag !== tag) continue;
      if (!query) {
        result.push({
          ...item,
          visibleEntries: item.entries,
          autoExpand: false
        });
        continue;
      }
      const matchedLibrary =
        item.title.toLocaleLowerCase().includes(query) ||
        item.tag.toLocaleLowerCase().includes(query);
      const matchedEntries = item.entries.filter((entry) =>
        entry.title.toLocaleLowerCase().includes(query)
      );
      if (matchedLibrary) {
        result.push({
          ...item,
          visibleEntries: item.entries,
          autoExpand: false
        });
      } else if (matchedEntries.length > 0) {
        result.push({
          ...item,
          visibleEntries: matchedEntries,
          autoExpand: true
        });
      }
    }
    return result;
  }

  const filteredMaterialItems = computed(() =>
    filterItems(
      materialItems.value,
      materialSearchQuery.value,
      materialTagFilter.value
    )
  );

  const filteredSkillItems = computed(() =>
    filterItems(skillItems.value, skillSearchQuery.value, skillTagFilter.value)
  );

  function validMaterialGroupMemberIds(group: MaterialLibraryGroup): string[] {
    return group.memberIds.filter((id) => materialById.value.has(id));
  }

  function validSkillGroupMemberIds(group: SkillLibraryGroup): string[] {
    return group.memberIds.filter((id) => skillById.value.has(id));
  }

  const availableMaterialGroups = computed(() =>
    props.materialGroups.filter(
      (group) => validMaterialGroupMemberIds(group).length > 0
    )
  );
  const availableSkillGroups = computed(() =>
    props.skillGroups.filter(
      (group) => validSkillGroupMemberIds(group).length > 0
    )
  );

  const materialBindingSpec = computed(() =>
    resolveResourceBindings(
      selectedMaterialLibraryIds.value,
      selectedMaterialEntries.value
    )
  );
  const skillBindingSpec = computed(() =>
    resolveResourceBindings(
      selectedSkillLibraryIds.value,
      selectedSkillEntries.value
    )
  );

  const selectedMaterialSet = computed(
    () => new Set(selectedMaterialLibraryIds.value)
  );
  const selectedSkillSet = computed(
    () => new Set(selectedSkillLibraryIds.value)
  );

  function getMaterialLibraryMode(libraryId: string): LibraryBindingMode {
    return getLibraryBindingMode(materialBindingSpec.value, libraryId);
  }

  function getSkillLibraryMode(libraryId: string): LibraryBindingMode {
    return getLibraryBindingMode(skillBindingSpec.value, libraryId);
  }

  function isMaterialGroupSelected(group: MaterialLibraryGroup): boolean {
    const ids = validMaterialGroupMemberIds(group);
    return (
      ids.length > 0 &&
      ids.every((id) => getMaterialLibraryMode(id).mode === "all")
    );
  }

  function isMaterialGroupIndeterminate(group: MaterialLibraryGroup): boolean {
    const ids = validMaterialGroupMemberIds(group);
    if (ids.length === 0 || isMaterialGroupSelected(group)) return false;
    return ids.some((id) => getMaterialLibraryMode(id).mode !== "none");
  }

  function isSkillGroupSelected(group: SkillLibraryGroup): boolean {
    const ids = validSkillGroupMemberIds(group);
    return (
      ids.length > 0 &&
      ids.every((id) => getSkillLibraryMode(id).mode === "all")
    );
  }

  function isSkillGroupIndeterminate(group: SkillLibraryGroup): boolean {
    const ids = validSkillGroupMemberIds(group);
    if (ids.length === 0 || isSkillGroupSelected(group)) return false;
    return ids.some((id) => getSkillLibraryMode(id).mode !== "none");
  }

  function toggleMaterialGroup(groupId: string): void {
    const group = availableMaterialGroups.value.find(
      (candidate) => candidate.id === groupId
    );
    if (!group) return;
    const ids = validMaterialGroupMemberIds(group);
    if (ids.length === 0) return;
    const next = setLibrariesWholeSelection(
      {
        wholeLibraryIds: selectedMaterialLibraryIds.value,
        entryBindings: selectedMaterialEntries.value
      },
      ids,
      !isMaterialGroupSelected(group)
    );
    selectedMaterialLibraryIds.value = [...next.wholeLibraryIds];
    selectedMaterialEntries.value = next.entryBindings;
  }

  function toggleSkillGroup(groupId: string): void {
    const group = availableSkillGroups.value.find(
      (candidate) => candidate.id === groupId
    );
    if (!group) return;
    const ids = validSkillGroupMemberIds(group);
    if (ids.length === 0) return;
    const next = setLibrariesWholeSelection(
      {
        wholeLibraryIds: selectedSkillLibraryIds.value,
        entryBindings: selectedSkillEntries.value
      },
      ids,
      !isSkillGroupSelected(group)
    );
    selectedSkillLibraryIds.value = [...next.wholeLibraryIds];
    selectedSkillEntries.value = next.entryBindings;
  }

  function toggleMaterialLibrary(libraryId: string): void {
    const next = toggleWholeLibrarySelection(
      {
        wholeLibraryIds: selectedMaterialLibraryIds.value,
        entryBindings: selectedMaterialEntries.value
      },
      libraryId
    );
    selectedMaterialLibraryIds.value = [...next.wholeLibraryIds];
    selectedMaterialEntries.value = next.entryBindings;
  }

  function toggleSkillLibrary(libraryId: string): void {
    const next = toggleWholeLibrarySelection(
      {
        wholeLibraryIds: selectedSkillLibraryIds.value,
        entryBindings: selectedSkillEntries.value
      },
      libraryId
    );
    selectedSkillLibraryIds.value = [...next.wholeLibraryIds];
    selectedSkillEntries.value = next.entryBindings;
  }

  function toggleMaterialEntry(libraryId: string, entryId: string): void {
    const library = allMaterialById.value.get(libraryId);
    const currentEntryIds = (library?.entries ?? []).map((entry) => entry.id);
    const next = toggleEntrySelection(
      {
        wholeLibraryIds: selectedMaterialLibraryIds.value,
        entryBindings: selectedMaterialEntries.value
      },
      libraryId,
      entryId,
      currentEntryIds,
      { allowWholeUpgrade: !library?.isUnbound }
    );
    selectedMaterialLibraryIds.value = [...next.wholeLibraryIds];
    selectedMaterialEntries.value = next.entryBindings;
  }

  function toggleSkillEntry(libraryId: string, entryId: string): void {
    const library = allSkillById.value.get(libraryId);
    const currentEntryIds = (library?.entries ?? []).map((entry) => entry.id);
    const next = toggleEntrySelection(
      {
        wholeLibraryIds: selectedSkillLibraryIds.value,
        entryBindings: selectedSkillEntries.value
      },
      libraryId,
      entryId,
      currentEntryIds,
      { allowWholeUpgrade: !library?.isUnbound }
    );
    selectedSkillLibraryIds.value = [...next.wholeLibraryIds];
    selectedSkillEntries.value = next.entryBindings;
  }

  function removeMaterialEntry(libraryId: string, entryId: string): void {
    const library = allMaterialById.value.get(libraryId);
    const currentEntryIds = (library?.entries ?? []).map((entry) => entry.id);
    const next = removeEntrySelection(
      {
        wholeLibraryIds: selectedMaterialLibraryIds.value,
        entryBindings: selectedMaterialEntries.value
      },
      libraryId,
      entryId,
      currentEntryIds
    );
    selectedMaterialLibraryIds.value = [...next.wholeLibraryIds];
    selectedMaterialEntries.value = next.entryBindings;
  }

  function removeSkillEntry(libraryId: string, entryId: string): void {
    const library = allSkillById.value.get(libraryId);
    const currentEntryIds = (library?.entries ?? []).map((entry) => entry.id);
    const next = removeEntrySelection(
      {
        wholeLibraryIds: selectedSkillLibraryIds.value,
        entryBindings: selectedSkillEntries.value
      },
      libraryId,
      entryId,
      currentEntryIds
    );
    selectedSkillLibraryIds.value = [...next.wholeLibraryIds];
    selectedSkillEntries.value = next.entryBindings;
  }

  const missingMaterialIds = computed(() =>
    props.preserveMissing
      ? selectedMaterialLibraryIds.value.filter(
          (id) => !materialById.value.has(id)
        )
      : []
  );
  const missingSkillIds = computed(() =>
    props.preserveMissing
      ? selectedSkillLibraryIds.value.filter((id) => !skillById.value.has(id))
      : []
  );

  const missingMaterialEntries = computed<MissingEntryBinding[]>(() => {
    if (!props.preserveMissing || !selectedMaterialEntries.value) return [];
    const list: MissingEntryBinding[] = [];
    for (const [libraryId, entryIds] of Object.entries(
      selectedMaterialEntries.value
    )) {
      const library = allMaterialById.value.get(libraryId);
      if (!library) {
        for (const entryId of entryIds) {
          list.push({ libraryId, entryId, missingLibrary: true });
        }
        continue;
      }
      const existing = new Set(
        (library.entries ?? []).map((entry) => entry.id)
      );
      for (const entryId of entryIds) {
        if (!existing.has(entryId)) {
          list.push({
            libraryId,
            libraryTitle: library.title,
            entryId,
            missingLibrary: false
          });
        }
      }
    }
    return list;
  });

  const missingSkillEntries = computed<MissingEntryBinding[]>(() => {
    if (!props.preserveMissing || !selectedSkillEntries.value) return [];
    const list: MissingEntryBinding[] = [];
    for (const [libraryId, entryIds] of Object.entries(
      selectedSkillEntries.value
    )) {
      const library = allSkillById.value.get(libraryId);
      if (!library) {
        for (const entryId of entryIds) {
          list.push({ libraryId, entryId, missingLibrary: true });
        }
        continue;
      }
      const existing = new Set(
        (library.entries ?? []).map((entry) => entry.id)
      );
      for (const entryId of entryIds) {
        if (!existing.has(entryId)) {
          list.push({
            libraryId,
            libraryTitle: library.title,
            entryId,
            missingLibrary: false
          });
        }
      }
    }
    return list;
  });

  function selectedMaterialLinks(): LinkedMaterialIdsByKind {
    const validIds = selectedMaterialLibraryIds.value.filter((id) =>
      materialById.value.has(id)
    );
    const links = materialIdsToByKind(validIds, workspaceMaterials.value);
    if (props.preserveMissing) {
      for (const missingId of missingMaterialIds.value) {
        const originKind = (
          ["character", "gimmick", "plot", "draft", "other"] as MaterialKind[]
        ).find((kind) => props.initialMaterials?.[kind]?.includes(missingId));
        const bucket = originKind ?? "other";
        if (!links[bucket].includes(missingId)) {
          links[bucket].push(missingId);
        }
      }
    }
    return links;
  }

  function selectedSkillLinks(): LinkedSkillIdsByKind {
    const validIds = selectedSkillLibraryIds.value.filter((id) =>
      skillById.value.has(id)
    );
    const links = skillIdsToByKind(validIds, workspaceSkills.value);
    if (props.preserveMissing) {
      for (const missingId of missingSkillIds.value) {
        const originKind = (
          ["general", "plot", "style", "other"] as SkillKind[]
        ).find((kind) => props.initialSkills?.[kind]?.includes(missingId));
        const bucket = originKind ?? "other";
        if (!links[bucket].includes(missingId)) {
          links[bucket].push(missingId);
        }
      }
    }
    return links;
  }

  function selectedFlatMaterialIds(): string[] {
    const validIds = selectedMaterialLibraryIds.value.filter((id) =>
      materialById.value.has(id)
    );
    return props.preserveMissing
      ? [...new Set([...validIds, ...missingMaterialIds.value])]
      : [...new Set(validIds)];
  }

  function selectedFlatSkillIds(): string[] {
    const validIds = selectedSkillLibraryIds.value.filter((id) =>
      skillById.value.has(id)
    );
    return props.preserveMissing
      ? [...new Set([...validIds, ...missingSkillIds.value])]
      : [...new Set(validIds)];
  }

  function filterEntriesForOutput(
    wholeIds: readonly string[],
    rawEntries: LinkedResourceEntriesByLibrary | undefined,
    libraries: ReadonlyMap<string, { entries: readonly { id: string }[] }>
  ): LinkedResourceEntriesByLibrary | undefined {
    if (!rawEntries) return undefined;
    if (props.preserveMissing) {
      return canonicalizeResourceEntryBindings(wholeIds, rawEntries);
    }
    const filtered: Record<string, string[]> = {};
    for (const [libId, entryIds] of Object.entries(rawEntries)) {
      const lib = libraries.get(libId);
      if (!lib) continue;
      const available = new Set(lib.entries.map((entry) => entry.id));
      const kept = entryIds.filter((id) => available.has(id));
      if (kept.length > 0) filtered[libId] = kept;
    }
    return canonicalizeResourceEntryBindings(wholeIds, filtered);
  }

  function selectedMaterialEntriesMap():
    LinkedResourceEntriesByLibrary | undefined {
    return filterEntriesForOutput(
      selectedFlatMaterialIds(),
      selectedMaterialEntries.value,
      allMaterialById.value
    );
  }

  function selectedSkillEntriesMap():
    LinkedResourceEntriesByLibrary | undefined {
    return filterEntriesForOutput(
      selectedFlatSkillIds(),
      selectedSkillEntries.value,
      allSkillById.value
    );
  }

  const materialSelectionCount = computed(() => {
    const entryCount = Object.values(
      selectedMaterialEntries.value ?? {}
    ).reduce((sum, list) => sum + list.length, 0);
    return selectedMaterialLibraryIds.value.length + entryCount;
  });

  const skillSelectionCount = computed(() => {
    const entryCount = Object.values(selectedSkillEntries.value ?? {}).reduce(
      (sum, list) => sum + list.length,
      0
    );
    return selectedSkillLibraryIds.value.length + entryCount;
  });

  watch(
    () =>
      [
        props.initialMaterials,
        props.initialSkills,
        props.initialMaterialIds,
        props.initialSkillIds,
        props.initialMaterialEntries,
        props.initialSkillEntries
      ] as const,
    () => {
      const wholeMat = props.initialMaterialIds
        ? [...new Set(props.initialMaterialIds)]
        : flattenMaterialIdsByKind(props.initialMaterials);
      const wholeSkill = props.initialSkillIds
        ? [...new Set(props.initialSkillIds)]
        : flattenSkillIdsByKind(props.initialSkills);
      selectedMaterialLibraryIds.value = wholeMat;
      selectedSkillLibraryIds.value = wholeSkill;
      selectedMaterialEntries.value = canonicalizeResourceEntryBindings(
        wholeMat,
        props.initialMaterialEntries
      );
      selectedSkillEntries.value = canonicalizeResourceEntryBindings(
        wholeSkill,
        props.initialSkillEntries
      );
    },
    { immediate: true }
  );

  watch(materialTagFilterOptions, (opts) => {
    if (
      materialTagFilter.value &&
      !opts.some((option) => option.value === materialTagFilter.value)
    ) {
      materialTagFilter.value = "";
    }
  });

  watch(skillTagFilterOptions, (opts) => {
    if (
      skillTagFilter.value &&
      !opts.some((option) => option.value === skillTagFilter.value)
    ) {
      skillTagFilter.value = "";
    }
  });

  return {
    selectedMaterialLibraryIds,
    selectedSkillLibraryIds,
    selectedMaterialEntries,
    selectedSkillEntries,
    selectedMaterialSet,
    selectedSkillSet,
    materialBindingSpec,
    skillBindingSpec,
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
    materialById,
    skillById,
    allMaterialById,
    allSkillById,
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
  };
}

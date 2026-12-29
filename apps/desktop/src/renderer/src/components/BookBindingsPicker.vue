<script setup lang="ts">
import { computed, ref } from "vue";
import AppIcon from "./AppIcon.vue";
import PopupSelect from "./PopupSelect.vue";
import { bindingsT } from "./bookBindingsLabels";
import { sharingT } from "./librarySharingLabels";

const ENTRY_PAGE_LIMIT = 50;

export interface BookBindingsPickerEntry {
  id: string;
  title: string;
  checked: boolean;
}

export interface BookBindingsPickerItem {
  id: string;
  title: string;
  tag?: string | undefined;
  meta?: string | undefined;
  metaHighlight?: boolean;
  checked?: boolean;
  indeterminate?: boolean;
  entries?: readonly BookBindingsPickerEntry[] | undefined;
  autoExpand?: boolean;
  entryLibraryId?: string | undefined;
  entryId?: string | undefined;
}

export interface BookBindingsPickerSection {
  id: "group" | "library" | "entry";
  label?: string;
  note?: string;
  items: readonly BookBindingsPickerItem[];
  emptyText: string;
}

const props = defineProps<{
  label: string;
  items: readonly BookBindingsPickerItem[];
  selected: ReadonlySet<string>;
  emptyText: string;
  sections?: readonly BookBindingsPickerSection[] | undefined;
  loading?: boolean;
  search?: string | undefined;
  searchPlaceholder?: string | undefined;
  tag?: string | undefined;
  tagOptions?: readonly { value: string; label: string }[] | undefined;
}>();
const emit = defineEmits<{
  toggle: [id: string];
  toggleGroup: [id: string];
  toggleEntry: [libraryId: string, entryId: string];
  "update:search": [value: string];
  "update:tag": [value: string];
}>();

const expandedIds = ref<Set<string>>(new Set());
const fullEntryListIds = ref<Set<string>>(new Set());

const listSections = computed<readonly BookBindingsPickerSection[]>(
  () =>
    props.sections ?? [
      { id: "library", items: props.items, emptyText: props.emptyText }
    ]
);

function updateSearch(event: Event): void {
  emit("update:search", (event.target as HTMLInputElement).value);
}

function hasEntries(
  sectionId: BookBindingsPickerSection["id"],
  item: BookBindingsPickerItem
): boolean {
  return (
    sectionId === "library" &&
    Array.isArray(item.entries) &&
    item.entries.length > 0
  );
}

function isExpanded(item: BookBindingsPickerItem): boolean {
  return Boolean(item.autoExpand) || expandedIds.value.has(item.id);
}

function toggleExpand(item: BookBindingsPickerItem): void {
  const next = new Set(expandedIds.value);
  if (next.has(item.id)) next.delete(item.id);
  else next.add(item.id);
  expandedIds.value = next;
}

function displayedEntries(
  item: BookBindingsPickerItem
): readonly BookBindingsPickerEntry[] {
  const all = item.entries ?? [];
  if (
    item.autoExpand ||
    fullEntryListIds.value.has(item.id) ||
    all.length <= ENTRY_PAGE_LIMIT
  ) {
    return all;
  }
  return all.slice(0, ENTRY_PAGE_LIMIT);
}

function remainingEntryCount(item: BookBindingsPickerItem): number {
  const total = item.entries?.length ?? 0;
  return Math.max(0, total - displayedEntries(item).length);
}

function showAllEntries(libraryId: string): void {
  const next = new Set(fullEntryListIds.value);
  next.add(libraryId);
  fullEntryListIds.value = next;
}

function handleItemToggle(
  sectionId: BookBindingsPickerSection["id"],
  item: BookBindingsPickerItem
): void {
  if (sectionId === "group") {
    emit("toggleGroup", item.id);
  } else if (sectionId === "entry" && item.entryLibraryId && item.entryId) {
    emit("toggleEntry", item.entryLibraryId, item.entryId);
  } else {
    emit("toggle", item.id);
  }
}
</script>

<template>
  <div class="book-bindings-picker">
    <div
      v-if="search !== undefined"
      class="lib-picker-toolbar"
      :class="{ 'is-search-only': !tagOptions }"
    >
      <input
        :value="search"
        class="lib-picker-search-input"
        type="search"
        autocomplete="off"
        :placeholder="
          searchPlaceholder ?? sharingT('searchLibrariesPlaceholder')
        "
        :aria-label="
          searchPlaceholder ?? sharingT('searchLibrariesPlaceholder')
        "
        :disabled="loading"
        @input="updateSearch"
      />
      <PopupSelect
        v-if="tagOptions"
        :model-value="tag ?? ''"
        :options="tagOptions"
        :accessible-label="sharingT('filterByTag')"
        size="large"
        :disabled="loading"
        :menu-min-width="160"
        @update:model-value="emit('update:tag', String($event))"
      />
    </div>

    <div
      v-if="sections || items.length"
      class="lib-picker-list book-bindings-list"
      role="group"
      :aria-label="label"
    >
      <div
        v-for="section in listSections"
        :key="section.id"
        class="book-bindings-list-section"
        :role="section.label ? 'group' : undefined"
        :aria-label="section.label"
      >
        <h4 v-if="section.label" class="book-bindings-list-heading">
          {{ section.label }}
        </h4>
        <p v-if="section.note" class="book-bindings-list-note">
          {{ section.note }}
        </p>
        <p v-if="!section.items.length" class="book-bindings-list-note">
          {{ section.emptyText }}
        </p>
        <div
          v-for="item in section.items"
          :key="item.id"
          class="book-bindings-tree-node"
        >
          <div
            class="lib-picker-row"
            :class="{
              'is-checked': item.checked ?? selected.has(item.id),
              'is-indeterminate': Boolean(item.indeterminate)
            }"
          >
            <button
              v-if="hasEntries(section.id, item)"
              type="button"
              class="lib-picker-expand-btn"
              :class="{ 'is-expanded': isExpanded(item) }"
              :aria-expanded="isExpanded(item)"
              :aria-label="
                isExpanded(item)
                  ? bindingsT('collapseLibrary', { title: item.title })
                  : bindingsT('expandLibrary', { title: item.title })
              "
              :disabled="loading"
              @click="toggleExpand(item)"
            >
              <AppIcon name="chevron" :size="13" />
            </button>
            <label class="lib-picker-row-main">
              <input
                type="checkbox"
                :checked="item.checked ?? selected.has(item.id)"
                :indeterminate="item.indeterminate ?? false"
                :disabled="loading"
                @change="handleItemToggle(section.id, item)"
              />
              <span class="lib-picker-row-title" :title="item.title">{{
                item.title
              }}</span>
            </label>
            <span v-if="item.tag || item.meta" class="lib-picker-row-meta">
              <span v-if="item.tag" class="lib-picker-tag-badge">{{
                item.tag
              }}</span>
              <span
                v-if="item.meta"
                class="lib-picker-entry-count"
                :class="{ 'is-highlight': item.metaHighlight }"
                >{{ item.meta }}</span
              >
            </span>
          </div>
          <div
            v-if="hasEntries(section.id, item) && isExpanded(item)"
            class="book-bindings-subentries"
            role="group"
            :aria-label="item.title"
          >
            <label
              v-for="entry in displayedEntries(item)"
              :key="entry.id"
              class="lib-picker-subrow"
              :class="{ 'is-checked': entry.checked }"
            >
              <input
                type="checkbox"
                :checked="entry.checked"
                :disabled="loading"
                @change="emit('toggleEntry', item.id, entry.id)"
              />
              <span class="lib-picker-subrow-title" :title="entry.title">{{
                entry.title
              }}</span>
            </label>
            <button
              v-if="remainingEntryCount(item) > 0"
              type="button"
              class="lib-picker-show-more-btn"
              :disabled="loading"
              @click="showAllEntries(item.id)"
            >
              {{
                bindingsT("showRemainingEntries", {
                  count: remainingEntryCount(item)
                })
              }}
            </button>
          </div>
        </div>
      </div>
    </div>
    <p v-else class="lib-picker-empty">{{ emptyText }}</p>
  </div>
</template>

<style scoped src="./library-sharing-picker.css"></style>
<style scoped>
.book-bindings-picker {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}
.lib-picker-toolbar.is-search-only {
  grid-template-columns: minmax(0, 1fr);
}
.book-bindings-list {
  flex: 0 1 auto;
  max-height: none;
  min-height: 0;
}
.book-bindings-list-section {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.book-bindings-list-section + .book-bindings-list-section {
  padding-top: 6px;
  border-top: 1px solid var(--theme-line);
}
.book-bindings-list-heading,
.book-bindings-list-note {
  margin: 0;
  padding-inline: 10px;
  font-size: 0.785714rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.book-bindings-list-heading {
  padding-top: 4px;
  color: var(--text-secondary);
  font-weight: 600;
}
.book-bindings-list-note {
  padding-bottom: 3px;
  color: var(--text-tertiary);
}
.book-bindings-tree-node {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.book-bindings-list .lib-picker-row {
  cursor: default;
}
.book-bindings-list .lib-picker-row-main {
  cursor: pointer;
}
.book-bindings-list .lib-picker-row.is-checked {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--theme-line));
  background: var(--accent-soft);
}
.book-bindings-list .lib-picker-row.is-indeterminate {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--theme-line));
  background: color-mix(in srgb, var(--accent-soft) 50%, var(--surface-main));
}
.book-bindings-list .lib-picker-row.is-checked .lib-picker-row-title,
.book-bindings-list .lib-picker-row.is-indeterminate .lib-picker-row-title {
  font-weight: 600;
}
.lib-picker-expand-btn {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-inline-start: -4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    transform 140ms ease;
}
.lib-picker-expand-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--theme-foreground) 8%, transparent);
  color: var(--text-primary);
}
.lib-picker-expand-btn.is-expanded > svg {
  transform: rotate(90deg);
}
.lib-picker-entry-count.is-highlight {
  color: var(--accent);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.book-bindings-subentries {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-inline-start: 26px;
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--theme-line-soft);
}
.lib-picker-subrow {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 4px 8px;
  border-radius: 7px;
  color: var(--text-primary);
  font-size: 0.857rem;
  cursor: pointer;
  transition: background-color 140ms ease;
}
.lib-picker-subrow:hover {
  background: var(--surface-hover);
}
.lib-picker-subrow.is-checked {
  background: color-mix(in srgb, var(--accent-soft) 68%, transparent);
}
.lib-picker-subrow input[type="checkbox"] {
  width: 14px;
  height: 14px;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--accent);
}
.lib-picker-subrow-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lib-picker-show-more-btn {
  align-self: flex-start;
  margin-top: 2px;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 0.786rem;
  cursor: pointer;
}
.lib-picker-show-more-btn:hover:not(:disabled) {
  background: var(--accent-soft);
}
</style>

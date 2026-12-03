import type { InjectionKey, Ref } from "vue";

export const SIDEBAR_SELECTION_ACTIVE: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol("sidebar-selection-active");

export interface SidebarTreeSelectionContext {
  selectedId: Readonly<Ref<string>>;
  selectedAncestorIds: Readonly<Ref<ReadonlySet<string>>>;
  parentIdByResourceId: Readonly<Ref<ReadonlyMap<string, string | null>>>;
}

export const SIDEBAR_TREE_SELECTION: InjectionKey<SidebarTreeSelectionContext> =
  Symbol("sidebar-tree-selection");

import { ref } from "vue";
import {
  loadSidebarTreeDisclosure,
  saveSidebarTreeDisclosure,
  type SidebarTreeDisclosureState,
  type SidebarTreeDisclosureStorage
} from "../utils/sidebarTreeDisclosure";
import type { SidebarTreeDisclosureContext } from "./sidebarSelectionContext";

export interface SidebarTreeDisclosureOptions {
  storage(): SidebarTreeDisclosureStorage | undefined;
}

export function useSidebarTreeDisclosure(
  options: SidebarTreeDisclosureOptions
): SidebarTreeDisclosureContext {
  const state = ref<SidebarTreeDisclosureState>(
    loadSidebarTreeDisclosure(options.storage())
  );

  function get(id: string): boolean | undefined {
    return Object.hasOwn(state.value, id) ? state.value[id] : undefined;
  }

  function set(id: string, open: boolean): void {
    const trimmed = id.trim();
    if (!trimmed) return;
    if (Object.hasOwn(state.value, trimmed) && state.value[trimmed] === open) {
      return;
    }
    const next: SidebarTreeDisclosureState = {
      ...state.value,
      [trimmed]: open
    };
    state.value = next;
    saveSidebarTreeDisclosure(options.storage(), next);
  }

  return { get, set };
}

export const SIDEBAR_TREE_DISCLOSURE_STORAGE_KEY =
  "deepwrite:sidebar-tree-disclosure";

export type SidebarTreeDisclosureState = Record<string, boolean>;

export interface SidebarTreeDisclosureStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function parseSidebarTreeDisclosure(
  storedValue: string | null
): SidebarTreeDisclosureState {
  if (!storedValue) return {};
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: SidebarTreeDisclosureState = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key.trim().length > 0 && typeof value === "boolean") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function loadSidebarTreeDisclosure(
  storage: Pick<SidebarTreeDisclosureStorage, "getItem"> | undefined
): SidebarTreeDisclosureState {
  try {
    return parseSidebarTreeDisclosure(
      storage?.getItem(SIDEBAR_TREE_DISCLOSURE_STORAGE_KEY) ?? null
    );
  } catch {
    return {};
  }
}

export function saveSidebarTreeDisclosure(
  storage: Pick<SidebarTreeDisclosureStorage, "setItem"> | undefined,
  state: SidebarTreeDisclosureState
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SIDEBAR_TREE_DISCLOSURE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

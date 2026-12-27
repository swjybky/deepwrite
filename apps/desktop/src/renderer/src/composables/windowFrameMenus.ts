import { type InjectionKey, type Ref } from "vue";
import type { SettingsTarget } from "../components/settingsCategories";
import type { SidebarControl } from "./sidebarControl";
import type { PopupSelectOption } from "../types/popupSelect";

export const WINDOW_FRAME_MENU_IDS = ["file", "view", "help"] as const;
export type WindowFrameMenuId = (typeof WINDOW_FRAME_MENU_IDS)[number];

export interface WindowFrameMenu<
  Id extends WindowFrameMenuId = WindowFrameMenuId
> {
  id: Id;
  label: string;
  options: readonly PopupSelectOption[];
  run(value: string): void | Promise<void>;
}

export type WindowFrameMenuList = [
  WindowFrameMenu<"file">,
  WindowFrameMenu<"view">,
  WindowFrameMenu<"help">
];
export interface WorkspaceWindowActions {
  sidebar: SidebarControl;
  busy(): boolean;
  create(): void;
  open(): Promise<void>;
  settings(target?: SettingsTarget): Promise<void>;
  leftCollapsed(): boolean;
  toggleLeft(): void;
  rightCollapsed(): boolean;
  toggleRight(): void;
  canToggleRight(): boolean;
  canToggleWorkGraph?(): boolean;
  toggleWorkGraph?(): void;
  escape(): void;
}
export const windowFrameMenusKey: InjectionKey<
  Ref<WorkspaceWindowActions | null>
> = Symbol("window-frame-menus");

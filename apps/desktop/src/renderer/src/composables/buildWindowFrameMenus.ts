import { sidebarEntries } from "./sidebarControl";
import { createScopedTranslator } from "../i18n";
import type {
  WindowFrameMenuList,
  WorkspaceWindowActions
} from "./windowFrameMenus";

const navT = createScopedTranslator("components.leftSidebar");
const t = createScopedTranslator("workspace.buildWindowFrameMenus");
export function buildWindowFrameMenus(
  actions: WorkspaceWindowActions
): WindowFrameMenuList {
  return [
    {
      id: "file",
      label: t("file"),
      options: [
        {
          value: "create",
          label: t("newProject"),
          description: "Ctrl+N",
          disabled: actions.busy()
        },
        {
          value: "open",
          label: t("openProject"),
          disabled: actions.busy()
        },
        {
          value: "settings",
          label: t("settings")
        }
      ],
      run(value) {
        if (value === "create" && !actions.busy()) actions.create();
        if (value === "open" && !actions.busy()) return actions.open();
        if (value === "settings") return actions.settings();
        return undefined;
      }
    },
    {
      id: "view",
      label: t("view"),
      options: [
        {
          value: "left",
          label: actions.leftCollapsed()
            ? t("showDirectorySidebar")
            : t("hideDirectorySidebar")
        },
        {
          value: "right",
          label: actions.rightCollapsed()
            ? t("showManuscriptPanel")
            : t("hideManuscriptPanel"),
          disabled: !actions.canToggleRight()
        },
        ...sidebarEntries.map(({ id, label }) => ({
          value: id,
          label: navT(label),
          checked: actions.sidebar.isVisible(id)
        })),
        {
          value: "appearance",
          label: t("appearanceAndTheme")
        }
      ],
      run(value) {
        if (value === "left") actions.toggleLeft();
        if (value === "right" && actions.canToggleRight())
          actions.toggleRight();
        const entry = sidebarEntries.find(({ id }) => id === value);
        if (entry)
          actions.sidebar.setVisible(
            entry.id,
            !actions.sidebar.isVisible(entry.id)
          );
        if (value === "appearance")
          return actions.settings({ category: "appearance" });
        return undefined;
      }
    },
    {
      id: "help",
      label: t("help"),
      options: [],
      run() {
        return undefined;
      }
    }
  ];
}

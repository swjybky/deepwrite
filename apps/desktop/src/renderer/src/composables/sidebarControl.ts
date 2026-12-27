import type {
  GeneralSettings,
  MoreFeatureId,
  SidebarVisibility
} from "@deepwrite/contracts";
import { createDefaultGeneralSettings } from "@deepwrite/contracts/renderer";
import type { InjectionKey, Ref } from "vue";

export const sidebarEntries = [
  { id: "dwPresets", icon: "wand" },
  { id: "agentTeams", icon: "brain" },
  { id: "moreFeatures", icon: "more" }
] as const;

export type SidebarPatch = {
  sidebarVisibility?: Partial<SidebarVisibility>;
  moreFeatures?: GeneralSettings["moreFeatures"];
};

export function createSidebarControl(
  settings: Ref<GeneralSettings>,
  update: (patch: SidebarPatch) => void
) {
  return {
    get visibility() {
      return settings.value.sidebarVisibility;
    },
    setVisible(id: keyof SidebarVisibility | MoreFeatureId, visible: boolean) {
      if (sidebarEntries.some((entry) => entry.id === id)) {
        update({ sidebarVisibility: { [id]: visible } });
        return;
      }
      update({
        moreFeatures: settings.value.moreFeatures.map((entry) =>
          entry.id === id ||
          (id === "skill-marketplace" && entry.id === "agent-team-marketplace")
            ? { ...entry, visible }
            : entry
        )
      });
    },
    restoreDefaults() {
      const { sidebarVisibility, moreFeatures } =
        createDefaultGeneralSettings();
      update({ sidebarVisibility, moreFeatures });
    }
  };
}

export type SidebarControl = ReturnType<typeof createSidebarControl>;
export const sidebarControlKey: InjectionKey<SidebarControl> =
  Symbol("sidebarControl");

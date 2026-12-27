import type {
  GeneralSettings,
  MoreFeatureId,
  MoreFeaturesSettings,
  SidebarEntryId,
  SidebarVisibility
} from "@deepwrite/contracts";
import { createDefaultGeneralSettings } from "@deepwrite/contracts/renderer";
import type { InjectionKey, Ref } from "vue";

/** Entries the View menu and the account menu can bring back once hidden. */
export const sidebarEntries = [
  { id: "dw-preset-workbench", label: "dwPresets", icon: "wand" },
  { id: "agent-teams", label: "agentTeams", icon: "brain" },
  { id: "moreFeatures", label: "moreFeatures", icon: "more" }
] as const;

export type SidebarPatch = {
  sidebarVisibility?: Partial<SidebarVisibility>;
  moreFeatures?: MoreFeaturesSettings;
};

export function createSidebarControl(
  settings: Ref<GeneralSettings>,
  update: (patch: SidebarPatch) => void
) {
  function patchFeature(
    id: MoreFeatureId,
    patch: { visible: boolean } | { pinned: boolean }
  ): MoreFeaturesSettings {
    return settings.value.moreFeatures.map((entry) =>
      entry.id === id ||
      (id === "skill-marketplace" && entry.id === "agent-team-marketplace")
        ? { ...entry, ...patch }
        : entry
    );
  }
  return {
    isVisible(id: SidebarEntryId): boolean {
      return id === "moreFeatures"
        ? settings.value.sidebarVisibility.moreFeatures
        : settings.value.moreFeatures.some(
            (entry) => entry.id === id && entry.visible
          );
    },
    setVisible(id: SidebarEntryId, visible: boolean) {
      update(
        id === "moreFeatures"
          ? { sidebarVisibility: { moreFeatures: visible } }
          : { moreFeatures: patchFeature(id, { visible }) }
      );
    },
    setPinned(id: MoreFeatureId, pinned: boolean) {
      update({
        moreFeatures: patchFeature(id, { pinned }),
        // An unpinned feature must still have a list to land in.
        ...(!pinned && { sidebarVisibility: { moreFeatures: true } })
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

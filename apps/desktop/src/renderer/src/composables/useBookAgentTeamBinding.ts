import { computed, onMounted } from "vue";
import {
  boundAgentTeams,
  type AgentTeamBookBindingInput,
  type AgentTeamWorkspaceType
} from "@deepwrite/contracts/renderer";
import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { useSettingsStore } from "../stores/settingsStore";
import { uiMessage } from "../ui-feedback";
import { deepwriteApi } from "../api/deepwrite";
import { availableTeamRoster } from "../utils/agentTeamModeAvailability";

const t = createScopedTranslator("workspace.bookAgentTeamBinding");

/** Team catalog for the binding controls, which can open before any team page. */
export function useBookAgentTeamCatalog() {
  const settingsStore = useSettingsStore();
  const bindingT = createScopedTranslator("components.bookAgentTeamBindings");
  function teamSummary(
    workspaceType: AgentTeamWorkspaceType,
    ids: readonly string[],
    saved = false
  ): string {
    const active = boundAgentTeams(
      settingsStore.agentTeamCatalog?.teams ?? [],
      workspaceType,
      ids
    );
    const { members } = availableTeamRoster(
      active,
      workspaceType,
      settingsStore.generalSettings.experimentalDwPreset
    );
    return bindingT(saved ? "boundTeamSummary" : "selectedTeamSummary", {
      teams: ids.length,
      members: members.length
    });
  }
  onMounted(async () => {
    const api = deepwriteApi();
    if (!api) return;
    try {
      await settingsStore.ensureAgentTeamsLoaded(() => api.agentTeams.list());
    } catch (error: unknown) {
      uiMessage.error(formatError(error, t("failedToLoadAgentTeams")));
    }
  });
  return {
    teamSummary,
    catalog: computed(() => settingsStore.agentTeamCatalog),
    loaded: computed(() => settingsStore.agentTeamLoaded)
  };
}

export async function saveBookAgentTeamBinding(
  input: AgentTeamBookBindingInput
): Promise<void> {
  const api = deepwriteApi();
  if (!api) throw new Error(t("availableInTheDesktopAppOnly"));
  useSettingsStore().markLoaded(
    "agentTeams",
    await api.agentTeams.setBookBinding(input)
  );
}

/**
 * Binds a book that already exists on disk. Creation has succeeded by now, so
 * a failure here warns instead of reporting the book as not created.
 */
export async function bindCreatedBookAgentTeams(
  bookId: string,
  workspaceType: AgentTeamBookBindingInput["workspaceType"],
  teamIds: readonly string[] | undefined
): Promise<void> {
  if (!teamIds?.length) return;
  try {
    await saveBookAgentTeamBinding({
      bookId,
      workspaceType,
      teamIds: [...teamIds]
    });
  } catch (error: unknown) {
    uiMessage.warning(formatError(error, t("createdButTeamBindingFailed")));
  }
}

/** A copy keeps its source's team binding, like its library bindings. */
export async function copyBookAgentTeamBinding(
  sourceBookId: string,
  bookId: string,
  workspaceType: AgentTeamBookBindingInput["workspaceType"]
): Promise<void> {
  const api = deepwriteApi()?.agentTeams;
  if (!api) return;
  try {
    const catalog = await api.list();
    await bindCreatedBookAgentTeams(
      bookId,
      workspaceType,
      catalog.bookBindings?.[sourceBookId]
    );
  } catch (error: unknown) {
    uiMessage.warning(formatError(error, t("createdButTeamBindingFailed")));
  }
}

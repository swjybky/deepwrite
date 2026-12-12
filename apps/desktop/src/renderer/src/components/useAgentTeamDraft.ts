import { computed, ref, watch, type Ref } from "vue";
import type { ShortAgentSubagentDefinition } from "@deepwrite/contracts";
import { clonedDrawField } from "./agentTeamDrawDraft";
import {
  agentTeamDraftSignature,
  clonedSubagentModelFields
} from "./agentTeamSettingsEditorHelpers";

interface DraftTeam<ParentId extends string> {
  parentAgentId: ParentId;
  subagents: ShortAgentSubagentDefinition[];
}

interface TeamSettingsLike<ParentId extends string> {
  workspaceType: string;
  usageInstructions?: string | undefined;
  parallelSubagents?: boolean;
  teams: readonly {
    parentAgentId: ParentId;
    subagents: readonly ShortAgentSubagentDefinition[];
  }[];
}

export function removeDraftSubagent(
  team: DraftTeam<string> | undefined,
  editingSubagentId: Ref<string | null>,
  index: number
): boolean {
  const [removed] = team?.subagents.splice(index, 1) ?? [];
  if (!removed) return false;
  if (editingSubagentId.value === removed.id) editingSubagentId.value = null;
  return true;
}

/** An editable copy of saved teams, with every optional model field normalized. */
export function cloneAgentTeams<ParentId extends string>(
  teams: TeamSettingsLike<ParentId>["teams"]
): DraftTeam<ParentId>[] {
  return teams.map((team) => ({
    parentAgentId: team.parentAgentId,
    subagents: team.subagents.map((definition) => {
      const {
        modelMode: _modelMode,
        modelId: _modelId,
        thinkingLevel: _thinkingLevel,
        temperature: _temperature,
        modelOverrides: _modelOverrides,
        ...rest
      } = definition;
      return {
        ...rest,
        ...clonedDrawField(definition.draw),
        agentMode: definition.agentMode ?? "standard",
        ...clonedSubagentModelFields(definition)
      };
    })
  }));
}

/**
 * Draft state for a team settings panel. The draft is re-seeded only when the
 * saved settings really change, and never over unsaved edits.
 */
export function useAgentTeamDraft<ParentId extends string>(options: {
  settings: () => TeamSettingsLike<ParentId> | null | undefined;
  onReseed: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const draftTeams = ref([]) as Ref<DraftTeam<ParentId>[]>;
  const draftParallelSubagents = ref(false);
  const draftUsageInstructions = ref("");
  const savedOptions = computed(() => {
    const usageInstructions = draftUsageInstructions.value.trim();
    return {
      ...(usageInstructions ? { usageInstructions } : {}),
      parallelSubagents: draftParallelSubagents.value
    };
  });
  // Typing a usage note should not reserialize every member's system prompt.
  const baselineInstructions = ref("");
  const baselineSignature = ref("");
  const draftSignature = computed(() =>
    agentTeamDraftSignature(draftParallelSubagents.value, draftTeams.value)
  );

  function matchesDraft(signature: string, instructions: string): boolean {
    return (
      instructions === draftUsageInstructions.value.trim() &&
      signature === draftSignature.value
    );
  }

  const dirty = computed(
    () => !matchesDraft(baselineSignature.value, baselineInstructions.value)
  );

  function syncDraft(force = false): void {
    const settings = options.settings();
    const parallel = settings?.parallelSubagents ?? false;
    const instructions = settings?.usageInstructions?.trim() ?? "";
    const teams = settings ? cloneAgentTeams(settings.teams) : [];
    const signature = agentTeamDraftSignature(parallel, teams);
    if (!force && baselineSignature.value) {
      if (
        signature === baselineSignature.value &&
        instructions === baselineInstructions.value
      )
        return;
      if (dirty.value && !matchesDraft(signature, instructions)) return;
    }
    baselineInstructions.value = instructions;
    draftUsageInstructions.value = instructions;
    draftParallelSubagents.value = parallel;
    draftTeams.value = teams;
    baselineSignature.value = signature;
    options.onReseed();
  }

  watch(
    options.settings,
    (settings, previous) =>
      syncDraft(settings?.workspaceType !== previous?.workspaceType),
    { immediate: true, deep: true }
  );
  watch(
    [dirty, () => options.settings()?.workspaceType],
    ([value]) => options.onDirtyChange(value),
    { immediate: true }
  );

  return {
    draftTeams,
    draftParallelSubagents,
    draftUsageInstructions,
    savedOptions,
    dirty,
    discardChanges: () => syncDraft(true)
  };
}

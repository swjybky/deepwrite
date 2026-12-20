<script setup lang="ts">
import { wm } from "../i18n/weMedia";
import { removeDraftSubagent, useAgentTeamDraft } from "./useAgentTeamDraft";
import { registerFeatureMessages } from "../i18n";
import agentTeamSettingsPanelZh from "../i18n/messages/components/agentTeamSettingsPanel/zh-CN";
import agentTeamSettingsPanelEn from "../i18n/messages/components/agentTeamSettingsPanel/en-US";
import {
  ACADEMIC_AGENT_IDS,
  ACADEMIC_AGENT_SUBAGENT_MAX_COUNT,
  WEMEDIA_AGENT_SUBAGENT_MAX_COUNT,
  WeMediaAgentTeamSettingsInputSchema,
  type WeMediaAgentTeamSettings,
  type WeMediaAgentTeamSettingsInput,
  AcademicAgentTeamSettingsInputSchema,
  WorkspaceAgentTeamSettingsInputSchema,
  SHORT_AGENT_SUBAGENT_MAX_COUNT,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  SCRIPT_AGENT_SUBAGENT_MAX_COUNT,
  SCRIPT_WORKSPACE_AGENT_IDS,
  SHORT_WORKSPACE_AGENT_IDS,
  createDwPresetSubagent,
  type AcademicAgentId,
  type AcademicAgentTeamSettings,
  type AcademicAgentTeamSettingsInput,
  type AgentTeamWorkspaceType,
  type DwPresetSubagentInput,
  type WorkspaceAgentTeamSettings,
  type WorkspaceAgentTeamSettingsInput,
  type ModelConfig,
  type LongAgentTeamSettings,
  type LongAgentTeamSettingsInput,
  type MysteryAgentTeamSettings,
  type ShortAgentSubagentDefinition,
  type WorkspaceAgentId,
  type SkillLibrary,
  type SubagentAuthoringDraft,
  type SubagentAuthoringRuntimeContext
} from "@deepwrite/contracts/renderer";
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { mysteryLabels } from "../features/mystery/mysterySharedLabels";
import { uiMessage } from "../ui-feedback";
import { academicAgentT } from "./academic/academicAgentLabels";
import AgentTeamOptions from "./AgentTeamOptions.vue";
import AgentTeamSaveBar from "./AgentTeamSaveBar.vue";
import AgentTeamSubagentCard from "./AgentTeamSubagentCard.vue";
import AgentTeamSubagentEditor from "./AgentTeamSubagentEditor.vue";
import AgentTeamSubagentSection from "./AgentTeamSubagentSection.vue";
import LoadSubagentFromSkillDialog from "./LoadSubagentFromSkillDialog.vue";
import AddDwPresetMemberDialog from "./AddDwPresetMemberDialog.vue";
import DwPresetMemberEditor from "./DwPresetMemberEditor.vue";
import LongAgentTeamSettingsPanel from "./LongAgentTeamSettingsPanel.vue";

const MysteryAgentTeamSettingsPanel = defineAsyncComponent(
  () => import("../features/mystery/MysteryAgentTeamSettingsPanel.vue")
);
import {
  WEMEDIA_PARENT_AGENT,
  ACADEMIC_PARENT_AGENT,
  SCRIPT_PARENT_AGENTS,
  SHORT_PARENT_AGENT
} from "./agentTeamSettingsMeta";
import {
  createCopiedSubagent,
  savedSubagentModelFields,
  savedWebSearchField,
  validateAgentTeamDraft
} from "./agentTeamSettingsEditorHelpers";
import { savedDrawField } from "./agentTeamDrawDraft";
import { useAntigravityEnabled } from "./useAntigravityEnabled";
import { useDwPresetEnabled } from "./useDwPresetEnabled";
import { useSubagentModelConfig } from "./useSubagentModelConfig";

const t = registerFeatureMessages("components.agentTeamSettingsPanel", {
  "zh-CN": agentTeamSettingsPanelZh,
  "en-US": agentTeamSettingsPanelEn
});

const props = defineProps<{
  workspaceType?: AgentTeamWorkspaceType;
  readOnly?: boolean;
  settings: readonly (
    | WorkspaceAgentTeamSettings
    | AcademicAgentTeamSettings
    | WeMediaAgentTeamSettings
  )[];
  longSettings: LongAgentTeamSettings | null;
  mysterySettings?: MysteryAgentTeamSettings | null | undefined;
  models: readonly ModelConfig[];
  skills?: readonly SkillLibrary[];
  preferredModelId?: string | null | undefined;
  loading: boolean;
  saving: boolean;
  loadError?: string | null;
  longLoading: boolean;
  longSaving: boolean;
  longLoadError?: string | null;
  runtimeAvailable: boolean;
  authoringGenerating?: boolean;
  authoringDraft?: SubagentAuthoringDraft | null | undefined;
  authoringStatusText?: string | null | undefined;
  authoringError?: string | null | undefined;
}>();

const emit = defineEmits<{
  retry: [];
  save: [
    settings:
      | WorkspaceAgentTeamSettingsInput
      | AcademicAgentTeamSettingsInput
      | WeMediaAgentTeamSettingsInput
  ];
  saveLong: [settings: LongAgentTeamSettingsInput];
  saveMystery: [settings: MysteryAgentTeamSettings];
  dirtyChange: [dirty: boolean];
  authoringGenerate: [
    payload: {
      context: SubagentAuthoringRuntimeContext;
      modelId: string;
    }
  ];
  authoringStop: [];
  authoringReset: [];
}>();

const loadFromSkillOpen = ref(false);
const addFromPresetOpen = ref(false);
const dwPresetEnabled = useDwPresetEnabled();
const antigravityFeatureEnabled = useAntigravityEnabled();

type ParentId = WorkspaceAgentId | AcademicAgentId | "wemedia";

const activeParentAgentId = ref<ParentId>(SHORT_PARENT_AGENT.id);
const activeWorkspaceType = ref<AgentTeamWorkspaceType>(
  props.workspaceType ?? "short"
);
const editingSubagentId = ref<string | null>(null);
let generatedIdSequence = 0;

const formDisabled = computed(
  () => props.loading || props.saving || !props.runtimeAvailable
);

const activeParentMeta = computed(
  () =>
    visibleParentAgents.value.find(
      (agent) => agent.id === activeParentAgentId.value
    ) ?? visibleParentAgents.value[0]!
);

const visibleParentAgents = computed(() =>
  activeWorkspaceType.value === "script"
    ? SCRIPT_PARENT_AGENTS
    : activeWorkspaceType.value === "wemedia"
      ? [WEMEDIA_PARENT_AGENT]
      : activeWorkspaceType.value === "academic"
        ? [ACADEMIC_PARENT_AGENT]
        : [SHORT_PARENT_AGENT]
);

const activeSubagentLimit = computed(() =>
  activeWorkspaceType.value === "script"
    ? SCRIPT_AGENT_SUBAGENT_MAX_COUNT
    : activeWorkspaceType.value === "wemedia"
      ? WEMEDIA_AGENT_SUBAGENT_MAX_COUNT
      : activeWorkspaceType.value === "academic"
        ? ACADEMIC_AGENT_SUBAGENT_MAX_COUNT
        : SHORT_AGENT_SUBAGENT_MAX_COUNT
);

const activeSettings = computed(() =>
  activeWorkspaceType.value === "long" ||
  activeWorkspaceType.value === "mystery"
    ? undefined
    : props.settings.find(
        (settings) => settings.workspaceType === activeWorkspaceType.value
      )
);

const activeSkills = computed(() => props.skills ?? []);

const {
  draftTeams,
  draftParallelSubagents,
  draftUsageInstructions,
  savedOptions,
  dirty,
  discardChanges
} = useAgentTeamDraft<ParentId>({
  settings: () => activeSettings.value,
  onReseed: () => {
    const settings = activeSettings.value;
    if (
      settings &&
      !settings.teams.some(
        (team) => team.parentAgentId === activeParentAgentId.value
      )
    ) {
      activeParentAgentId.value = visibleParentAgents.value[0]!.id;
    }
    editingSubagentId.value = null;
  },
  onDirtyChange: (dirty) => {
    if (
      activeWorkspaceType.value !== "long" &&
      activeWorkspaceType.value !== "mystery"
    ) {
      emit("dirtyChange", dirty);
    }
  }
});

const activeTeam = computed(() =>
  draftTeams.value.find(
    (team) => team.parentAgentId === activeParentAgentId.value
  )
);

const antigravityChannelEnabled = computed(
  () =>
    antigravityFeatureEnabled.value &&
    (activeWorkspaceType.value === "short" ||
      activeWorkspaceType.value === "script" ||
      activeWorkspaceType.value === "wemedia")
);

const subagentModelConfig = useSubagentModelConfig({
  models: () => props.models,
  disabled: () => formDisabled.value || Boolean(props.readOnly)
});
const {
  modelOptions,
  thinkingOptionsFor,
  temperatureOptionsFor,
  setModelMode: setSubagentModelMode,
  setBaseSlotMode: setSubagentBaseModelMode,
  setModelId: setSubagentModelId,
  setThinkingLevel: setSubagentThinkingLevel,
  setTemperature: setSubagentTemperature,
  setAntigravityTier: setSubagentAntigravityTier,
  subagentModelSummary
} = subagentModelConfig;

watch(
  () => props.workspaceType,
  (workspaceType) => {
    if (workspaceType) {
      activeWorkspaceType.value = workspaceType;
      if (workspaceType === "short") {
        activeParentAgentId.value = SHORT_PARENT_AGENT.id;
      } else if (workspaceType === "wemedia") {
        activeParentAgentId.value = "wemedia";
      } else if (workspaceType === "academic") {
        activeParentAgentId.value = ACADEMIC_PARENT_AGENT.id;
      }
    }
  }
);

function selectParentAgent(parentAgentId: ParentId): void {
  activeParentAgentId.value = parentAgentId;
  editingSubagentId.value = null;
}

function nextSubagentId(): string {
  generatedIdSequence += 1;
  return `subagent_${Date.now().toString(36)}_${generatedIdSequence.toString(36)}`;
}

function addSubagent(
  draft?: Partial<
    Pick<ShortAgentSubagentDefinition, "name" | "description" | "systemPrompt">
  >
): void {
  const team = activeTeam.value;
  if (!team || formDisabled.value || props.readOnly) return;
  if (team.subagents.length >= activeSubagentLimit.value) {
    uiMessage.warning(
      t("thisTeamSupportsUpToValueSubagents", {
        arg0: activeSubagentLimit.value
      })
    );
    return;
  }
  const id = nextSubagentId();
  const index = team.subagents.length + 1;
  team.subagents.push({
    id,
    name: draft?.name?.trim() || t("newSubagentValue", { arg0: index }),
    description: draft?.description?.trim() || "",
    systemPrompt: draft?.systemPrompt?.trim() || "",
    enabled: true,
    agentMode: "standard",
    modelMode: "inherit"
  });
  editingSubagentId.value = id;
}

function duplicateSubagent(index: number): void {
  const team = activeTeam.value;
  if (!team || formDisabled.value || props.readOnly) return;
  const source = team.subagents[index];
  if (!source) return;
  if (team.subagents.length >= activeSubagentLimit.value) {
    uiMessage.warning(
      t("thisTeamSupportsUpToValueSubagents", {
        arg0: activeSubagentLimit.value
      })
    );
    return;
  }
  const copied = createCopiedSubagent(
    source,
    team.subagents,
    nextSubagentId(),
    SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH
  );
  team.subagents.splice(index + 1, 0, copied);
  uiMessage.info(t("copiedToTheCurrentDraftSaveTheAgentTeam"));
}

function openLoadFromSkill(): void {
  if (formDisabled.value || props.readOnly) return;
  if (!activeTeam.value) return;
  if (activeTeam.value.subagents.length >= activeSubagentLimit.value) {
    uiMessage.warning(
      t("thisTeamSupportsUpToValueSubagents", {
        arg0: activeSubagentLimit.value
      })
    );
    return;
  }
  if (!activeSkills.value.length) {
    uiMessage.warning(t("theSkillLibraryIsEmptyAddAnEntryIn"));
    return;
  }
  loadFromSkillOpen.value = true;
}

const showAddFromPreset = computed(
  () =>
    dwPresetEnabled.value &&
    !props.readOnly &&
    activeWorkspaceType.value !== "wemedia" &&
    activeWorkspaceType.value !== "academic"
);

function openAddFromPreset(): void {
  if (formDisabled.value || props.readOnly || !activeTeam.value) return;
  if (activeTeam.value.subagents.length >= activeSubagentLimit.value) {
    uiMessage.warning(
      t("thisTeamSupportsUpToValueSubagents", {
        arg0: activeSubagentLimit.value
      })
    );
    return;
  }
  addFromPresetOpen.value = true;
}

function confirmAddFromPreset(input: Omit<DwPresetSubagentInput, "id">): void {
  const team = activeTeam.value;
  if (!team || formDisabled.value || props.readOnly) return;
  if (team.subagents.length >= activeSubagentLimit.value) return;
  team.subagents.push(
    createDwPresetSubagent({ ...input, id: nextSubagentId() })
  );
  addFromPresetOpen.value = false;
  uiMessage.success(t("addedToThePrimaryAgentDraftSaveTheAgent"));
}

function closeLoadFromSkill(): void {
  if (props.authoringGenerating) return;
  loadFromSkillOpen.value = false;
  emit("authoringReset");
}

function confirmLoadFromSkill(draft: SubagentAuthoringDraft): void {
  addSubagent(draft);
  loadFromSkillOpen.value = false;
  emit("authoringReset");
  uiMessage.success(t("addedToThePrimaryAgentDraftSaveTheAgent"));
}

function editSubagent(id: string): void {
  editingSubagentId.value =
    props.readOnly && editingSubagentId.value === id ? null : id;
}

function finishEditing(): void {
  editingSubagentId.value = null;
}

function removeSubagent(index: number): void {
  if (
    !formDisabled.value &&
    !props.readOnly &&
    removeDraftSubagent(activeTeam.value, editingSubagentId, index)
  ) {
    uiMessage.info(t("removedFromTheCurrentDraftSaveTheAgentTeam"));
  }
}

function toggleSubagent(
  subagent: ShortAgentSubagentDefinition,
  enabled: boolean
): void {
  if (formDisabled.value || props.readOnly) return;
  subagent.enabled = enabled;
}

function saveSettings(): void {
  if (
    formDisabled.value ||
    props.readOnly ||
    activeWorkspaceType.value === "long" ||
    activeWorkspaceType.value === "mystery"
  ) {
    return;
  }
  const workspaceType = activeWorkspaceType.value;
  const parentAgentIds =
    workspaceType === "script"
      ? SCRIPT_WORKSPACE_AGENT_IDS
      : workspaceType === "wemedia"
        ? (["wemedia"] as const)
        : workspaceType === "academic"
          ? ACADEMIC_AGENT_IDS
          : SHORT_WORKSPACE_AGENT_IDS;
  const teams = parentAgentIds.map((parentAgentId) => {
    const team = draftTeams.value.find(
      (candidate) => candidate.parentAgentId === parentAgentId
    );
    return {
      parentAgentId,
      subagents: (team?.subagents ?? []).map((subagent) => ({
        id: subagent.id,
        name: subagent.name.trim(),
        description: subagent.description.trim(),
        systemPrompt: subagent.systemPrompt.trim(),
        enabled: subagent.enabled,
        agentMode: subagent.agentMode ?? "standard",
        ...savedWebSearchField(subagent.webSearchMode),
        ...savedDrawField(subagent.draw),
        ...(subagent.dwPreset ? { dwPreset: subagent.dwPreset } : {}),
        ...savedSubagentModelFields(subagent)
      }))
    };
  });
  const message = validateAgentTeamDraft(teams, props.models);
  if (message) {
    uiMessage.warning(message);
    return;
  }
  if (workspaceType === "academic" || workspaceType === "wemedia") {
    const parsed = (
      workspaceType === "wemedia"
        ? WeMediaAgentTeamSettingsInputSchema
        : AcademicAgentTeamSettingsInputSchema
    ).safeParse({
      workspaceType,
      ...savedOptions.value,
      teams
    });
    if (!parsed.success) {
      uiMessage.warning(t("agentTeamConfigurationIsIncomplete"));
      return;
    }
    emit("save", parsed.data);
    return;
  }
  const parsed = WorkspaceAgentTeamSettingsInputSchema.safeParse({
    workspaceType,
    ...savedOptions.value,
    teams
  });
  if (!parsed.success) {
    uiMessage.warning(t("agentTeamConfigurationIsIncomplete"));
    return;
  }
  emit("save", parsed.data);
}

defineExpose({
  wm,
  academicAgentT,
  AgentTeamOptions,
  AgentTeamSaveBar,
  AgentTeamSubagentCard,
  AgentTeamSubagentEditor,
  AgentTeamSubagentSection,
  draftParallelSubagents,
  draftUsageInstructions,
  AddDwPresetMemberDialog,
  DwPresetMemberEditor,
  showAddFromPreset,
  openAddFromPreset,
  confirmAddFromPreset,
  LoadSubagentFromSkillDialog,
  LongAgentTeamSettingsPanel,
  MysteryAgentTeamSettingsPanel,
  mysteryLabels,
  activeParentMeta,
  activeSubagentLimit,
  visibleParentAgents,
  dirty,
  antigravityChannelEnabled,
  modelOptions,
  subagentModelConfig,
  thinkingOptionsFor,
  temperatureOptionsFor,
  selectParentAgent,
  openLoadFromSkill,
  closeLoadFromSkill,
  confirmLoadFromSkill,
  addSubagent,
  setSubagentModelMode,
  setSubagentBaseModelMode,
  setSubagentModelId,
  setSubagentThinkingLevel,
  setSubagentTemperature,
  setSubagentAntigravityTier,
  subagentModelSummary,
  editSubagent,
  finishEditing,
  duplicateSubagent,
  removeSubagent,
  toggleSubagent,
  discardChanges,
  saveSettings
});
</script>

<template src="./AgentTeamSettingsPanel.template.html"></template>

<style scoped src="./AgentTeamSettingsPanel.css"></style>

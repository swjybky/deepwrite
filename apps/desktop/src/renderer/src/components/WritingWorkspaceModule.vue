<script setup lang="ts">
import { provide, ref } from "vue";
import {
  ANTIGRAVITY_PICKER_CONTEXT,
  useAntigravityPicker
} from "../composables/antigravityPickerContext";
import {
  OFFICIAL_AGENT_PICKER_CONTEXT,
  useOfficialAgentPicker
} from "../composables/officialAgentPickerContext";
import { useAntigravityWriteback } from "../composables/useAntigravityWriteback";
import { useSettingsStore } from "../stores/settingsStore";
import { useLayoutStore } from "../stores/layoutStore";
import { useManualRevisionChat } from "../composables/useManualRevisionChat";
import { useEditorAiQuickPromptAction } from "../composables/useEditorAiQuickPromptAction";
import AntigravityWritebackCard from "./AntigravityWritebackCard.vue";
import { provideBookImageContext } from "../composables/bookImageContext";
import type {
  AgentTeamRunMode,
  ThinkingLevel,
  UserPromptAttachment,
  WorkspacePaneLayout
} from "@deepwrite/contracts";
import type {
  AgentApprovalMode,
  EditorTextReference
} from "../types/conversation";
import type { AgentConversationController } from "../composables/useAgentConversation";
import type { DraftFileKind } from "../types/workspace";
import {
  AcademicWorkspaceDialogs,
  AgentConversation
} from "./lazyAppComponents";
import {
  academicDialogTarget,
  useAcademicDialogHostClaim
} from "../stores/academicWorkspaceDialog";
import RightEditorPane from "./RightEditorPane.vue";
import WorkspacePaneResizer from "./WorkspacePaneResizer.vue";
import type { EditorCompositionChange } from "../composables/useEditorComposition";

type AgentConversationPublicProps = InstanceType<
  typeof AgentConversation
>["$props"];
type RightEditorPanePublicProps = InstanceType<
  typeof RightEditorPane
>["$props"];

type WritingConversationContext = Readonly<
  Pick<
    AgentConversationPublicProps,
    | "runtimeAvailable"
    | "canRewriteHistory"
    | "submitEditedMessage"
    | "contextTitle"
    | "bookTitle"
    | "stageLabel"
    | "agentLabel"
    | "agentId"
    | "agentWorkspaceType"
    | "agentBookId"
    | "allowLiveEditReview"
    | "libraryDomain"
    | "welcomeShortcuts"
    | "availableSkills"
    | "availableMaterials"
    | "editorReferences"
    | "leftCollapsed"
    | "rightCollapsed"
  >
>;

type WritingEditorViewModel = Readonly<
  Pick<
    RightEditorPanePublicProps,
    | "resourceId"
    | "locateReference"
    | "locked"
    | "lockedLabel"
    | "saving"
    | "manualSaving"
    | "formatAllPending"
    | "autoSaveEnabled"
    | "defaultViewMode"
    | "boundToCurrentBook"
    | "sectionTabs"
    | "activeSectionId"
    | "sectionTabsLabel"
    | "canCreateSection"
    | "createSectionLabel"
    | "showDeleteSection"
    | "canDeleteSection"
    | "deleteSectionLabel"
    | "searchEntries"
  >
>;

const props = defineProps<{
  conversationController: AgentConversationController;
  conversationContext: WritingConversationContext;
  editor: WritingEditorViewModel;
  editorDocument: RightEditorPanePublicProps["document"];
  editorDraftState: RightEditorPanePublicProps["draftState"];
  paneLayout: WorkspacePaneLayout;
  rightCollapsed: boolean;
}>();

const writingWorkType = () =>
  props.conversationContext.agentWorkspaceType === "short" ||
  props.conversationContext.agentWorkspaceType === "script" ||
  props.conversationContext.agentWorkspaceType === "wemedia" ||
  props.conversationContext.agentWorkspaceType === "academic"
    ? props.conversationContext.agentWorkspaceType
    : undefined;
const writingWorkId = () =>
  writingWorkType() ? props.conversationContext.agentBookId : undefined;
const settings = useSettingsStore();
const antigravityPicker = useAntigravityPicker(
  writingWorkId,
  () => props.conversationController,
  () => settings.generalSettings.experimentalAntigravity,
  () => emit("openAntigravitySettings")
);
provide(ANTIGRAVITY_PICKER_CONTEXT, antigravityPicker);
const officialAgentPicker = useOfficialAgentPicker(
  writingWorkId,
  () => props.conversationController,
  writingWorkType
);
provide(OFFICIAL_AGENT_PICKER_CONTEXT, officialAgentPicker);
const writeback = useAntigravityWriteback(
  writingWorkId,
  () => props.conversationController.sessionId.value,
  () => props.conversationController.approvalMode.value === "auto-approve"
);

provideBookImageContext(() => {
  const document = props.editorDocument;
  return document.domain === "creation" &&
    document.workspaceType &&
    document.workspaceId
    ? {
        book: {
          projectType: document.workspaceType,
          projectId: document.workspaceId
        }
      }
    : undefined;
});

const emit = defineEmits<{
  "update:draft": [value: string];
  clearEditorReferences: [];
  removeEditorReference: [referenceId: string];
  locateEditorReference: [reference: EditorTextReference];
  newConversation: [];
  selectConversation: [sessionId: string];
  openAntigravitySettings: [];
  openBodyTextSettings: [];
  send: [attachments: UserPromptAttachment[]];
  stop: [];
  suggestion: [value: string];
  toggleLeft: [];
  toggleRight: [];
  selectModel: [modelId: string];
  selectThinking: [level: ThinkingLevel];
  selectTemperature: [temperature: number];
  selectApproval: [mode: AgentApprovalMode];
  selectAgentTeamMode: [mode: AgentTeamRunMode];
  reviewEdit: [
    payload: {
      runId: string;
      proposalId: string;
      decision: "accept" | "reject";
    }
  ];
  locateEditProposal: [payload: { runId: string; proposalId: string }];
  discardEditProposal: [payload: { runId: string; proposalId: string }];
  collapse: [];
  save: [payload: { id: string; title: string; content: string }];
  liveChange: [payload: { id: string; title: string; content: string }];
  compositionChange: [change: EditorCompositionChange];
  formatAllBodies: [done: () => void];
  insertSelection: [reference: EditorTextReference];
  selectSection: [sectionId: string];
  createSection: [];
  deleteSection: [];
  selectDraftFile: [fileKind: DraftFileKind];
  selectEntrySearchResult: [documentId: string];
  prepareEntrySearch: [];
}>();

const ownsAcademicDialogHost = useAcademicDialogHostClaim();
const layoutStore = useLayoutStore();
const conversationRef = ref<InstanceType<typeof AgentConversation> | null>(
  null
);
useManualRevisionChat({
  bookId: () => props.conversationContext.agentBookId,
  ready: () => Boolean(conversationRef.value),
  controller: () => props.conversationController,
  newConversation: () => emit("newConversation"),
  fill: (item) => triggerAiPrompt(item),
  attach: (attachment, send) =>
    conversationRef.value?.attachRevision(attachment, send)
});
const { triggerAiPrompt } = useEditorAiQuickPromptAction({
  conversation: () => props.conversationController,
  paneLayout: () => props.paneLayout,
  rightCollapsed: () => props.rightCollapsed,
  expandConversationPane: () => layoutStore.setPaneCollapsed("right", false),
  focusComposer: () => conversationRef.value?.focusInput?.(),
  setDraft: (value) => emit("update:draft", value),
  send: () => emit("send", [])
});
</script>

<template>
  <AgentConversation
    v-if="paneLayout === 'agent-editor' || !rightCollapsed"
    ref="conversationRef"
    v-bind="conversationContext"
    :right-pane="paneLayout === 'editor-agent'"
    :messages="conversationController.messages.value"
    :history-hydrating="conversationController.historyHydrating.value"
    :conversation-history="conversationController.history.value"
    :current-session-id="conversationController.sessionId.value"
    :draft="conversationController.draft.value"
    :responding="conversationController.isBusy.value"
    :can-send="conversationController.canSend.value"
    :can-send-attachments="conversationController.canSendAttachments.value"
    :can-stop="conversationController.canStop.value"
    :follow-ups="conversationController.followUps"
    :models="conversationController.configuredModels.value"
    :selected-model-id="conversationController.selectedModelId.value"
    :thinking-level="conversationController.thinkingLevel.value"
    :web-search-enabled="conversationController.webSearchEnabled.value"
    :temperature="conversationController.temperature.value"
    :approval-mode="conversationController.approvalMode.value"
    :agent-team-mode="conversationController.agentTeamMode.value"
    :user-input-request="conversationController.pendingUserInput.value"
    :user-input-submitting="conversationController.submittingUserInput.value"
    :write-approval-items="conversationController.writeApprovalItems.value"
    :write-approval-submit-failed="
      conversationController.writeApprovalSubmitFailed.value
    "
    @update:draft="emit('update:draft', $event)"
    @new-conversation="emit('newConversation')"
    @select-conversation="emit('selectConversation', $event)"
    @send="emit('send', $event)"
    @stop="emit('stop')"
    @suggestion="emit('suggestion', $event)"
    @toggle-left="emit('toggleLeft')"
    @toggle-right="emit('toggleRight')"
    @select-model="emit('selectModel', $event)"
    @select-thinking="emit('selectThinking', $event)"
    @toggle-web-search="conversationController.selectWebSearchEnabled($event)"
    @select-temperature="emit('selectTemperature', $event)"
    @select-approval="emit('selectApproval', $event)"
    @select-agent-team-mode="emit('selectAgentTeamMode', $event)"
    @review-edit="emit('reviewEdit', $event)"
    @locate-edit-proposal="emit('locateEditProposal', $event)"
    @discard-edit-proposal="emit('discardEditProposal', $event)"
    @clear-editor-references="emit('clearEditorReferences')"
    @remove-editor-reference="emit('removeEditorReference', $event)"
    @locate-editor-reference="emit('locateEditorReference', $event)"
    @submit-user-input="conversationController.submitUserInput($event)"
    @retry-write-approval="conversationController.retryWriteApproval()"
  >
    <template v-if="writeback.changes.value.length" #review>
      <AntigravityWritebackCard
        :changes="writeback.changes.value"
        :disabled="
          writeback.pending.value || conversationController.isBusy.value
        "
        @settle="writeback.settle"
      />
    </template>
  </AgentConversation>

  <RightEditorPane
    v-if="paneLayout === 'editor-agent' || !rightCollapsed"
    v-bind="editor"
    :document="editorDocument"
    :draft-state="editorDraftState"
    :right-pane="paneLayout === 'agent-editor'"
    :right-pane-collapsed="rightCollapsed"
    @collapse="emit('collapse')"
    @toggle-right="emit('toggleRight')"
    @save="emit('save', $event)"
    @live-change="emit('liveChange', $event)"
    @composition-change="emit('compositionChange', $event)"
    @format-all-bodies="emit('formatAllBodies', $event)"
    @insert-selection="emit('insertSelection', $event)"
    @select-section="emit('selectSection', $event)"
    @create-section="emit('createSection')"
    @delete-section="emit('deleteSection')"
    @select-draft-file="emit('selectDraftFile', $event)"
    @select-entry-search-result="emit('selectEntrySearchResult', $event)"
    @prepare-entry-search="emit('prepareEntrySearch')"
    @trigger-ai-prompt="triggerAiPrompt"
    @open-body-text-settings="emit('openBodyTextSettings')"
  />

  <WorkspacePaneResizer />
  <AcademicWorkspaceDialogs
    v-if="ownsAcademicDialogHost && academicDialogTarget"
  />
</template>

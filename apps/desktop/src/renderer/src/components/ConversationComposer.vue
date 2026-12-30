<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { computed, inject, nextTick, onUnmounted, ref, watch } from "vue";
import type {
  AcademicAgentId,
  AgentTeamRunMode,
  AgentTeamWorkspaceType,
  LibraryAgentDomain,
  LongAgentId,
  ModelConfig,
  MysteryAgentId,
  ThinkingLevel,
  UserPromptAttachment,
  WorkspaceAgentId
} from "@deepwrite/contracts";
import {
  matchWorkGraphBuiltinSkillCommand,
  maxTextAttachmentCharactersForBudget
} from "@deepwrite/contracts/renderer";
import type {
  AgentApprovalMode,
  ChatMessage,
  ComposerReferenceOption,
  EditorTextReference
} from "../types/conversation";
import type { IconName } from "../types/workspace";
import type { ModelSelectOption } from "../utils/modelSelectOptions";
import type { ComposerReferenceTrigger } from "../utils/composerReferences";
import { agentTeamMemberReferences } from "../utils/agentTeamMemberReferences";
import { resolveAgentTeamModeAvailability } from "../utils/agentTeamModeAvailability";
import { PROMPT_ATTACHMENT_ACCEPT } from "../utils/promptAttachments";
import { useConversationAttachments } from "../composables/useConversationAttachments";
import { useConversationComposer } from "../composables/useConversationComposer";
import { useAttachmentDrop } from "../composables/useAttachmentDrop";
import { countPendingEditReviews } from "../composables/agent-conversation/pending-review";
import { uiMessage } from "../ui-feedback";
import { useVoiceInput } from "../composables/useVoiceInput";
import { useComposerQueue } from "../composables/useComposerQueue";
import type { FollowUpQueueController } from "../composables/agent-conversation/follow-up-queue";
import { useSettingsStore } from "../stores/settingsStore";
import {
  ANTIGRAVITY_PICKER_CONTEXT,
  antigravityOptionId
} from "../composables/antigravityPickerContext";
import {
  OFFICIAL_AGENT_OPEN_SETTINGS_KEY,
  OFFICIAL_AGENT_PICKER_CONTEXT
} from "../composables/officialAgentPickerContext";
import { localAgentT, localNames } from "../composables/useLocalAgentSetup";
import { antigravityT } from "../composables/antigravityLabels";
import { officialAgentT } from "../composables/officialAgentLabels";
import AppIcon from "./AppIcon.vue";
import PromptAttachmentList from "./PromptAttachmentList.vue";
import AgentTeamModeSelect from "./AgentTeamModeSelect.vue";
import ContextCompactionButton from "./ContextCompactionButton.vue";
import ContextWindowIndicator from "./ContextWindowIndicator.vue";
import ConversationModelConfigSelect from "./ConversationModelConfigSelect.vue";
import PopupSelect from "./PopupSelect.vue";
import ComposerContextBar from "./ComposerContextBar.vue";
import ComposerQueuedMessages from "./ComposerQueuedMessages.vue";
import OfficialAgentQueueBanner from "./OfficialAgentQueueBanner.vue";
import VoiceInputBar from "./VoiceInputBar.vue";

const t = createScopedTranslator("components.conversationComposer");
const tTeam = createScopedTranslator("components.agentTeamModeSelect");

const settingsStore = useSettingsStore();
const textAttachmentsTotalMaxCharacters = () =>
  maxTextAttachmentCharactersForBudget(
    settingsStore.generalSettings.contextCompaction.budgetTokens
  );
const composerStack = ref<HTMLDivElement>();
const referenceMenuMaxHeight = ref<number>();

const props = defineProps<{
  draft: string;
  responding: boolean;
  canSend: boolean;
  canSendAttachments: boolean;
  canStop: boolean;
  runtimeAvailable: boolean;
  currentSessionId: string;
  messages: ChatMessage[];
  messagesEmpty: boolean;
  bookTitle: string;
  stageLabel: string;
  stageIcon?: IconName | undefined;
  selectedModelId: string;
  selectedModel: ModelConfig | undefined;
  thinkingLevel: ThinkingLevel;
  temperature: number;
  approvalMode: AgentApprovalMode;
  agentTeamMode: AgentTeamRunMode;
  agentId:
    | WorkspaceAgentId
    | LongAgentId
    | AcademicAgentId
    | "wemedia"
    | MysteryAgentId
    | undefined;
  agentWorkspaceType: AgentTeamWorkspaceType | undefined;
  agentBookId?: string | undefined;
  libraryDomain: LibraryAgentDomain | undefined;
  availableSkills: ComposerReferenceOption[];
  availableMaterials: ComposerReferenceOption[];
  editorReferences: EditorTextReference[];
  modelOptions: ModelSelectOption[];
  availableThinkingOptions: Array<{ value: ThinkingLevel; label: string }>;
  webSearchEnabled: boolean;
  webSearchAvailable: boolean;
  webSearchDisabledReason: string;
  showsTemperature: boolean;
  temperatureSelectOptions: Array<{ value: number; label: string }>;
  approvalOptions: Array<{
    value: AgentApprovalMode;
    label: string;
    description: string;
  }>;
  approvalModeIcon: IconName;
  /** Messages typed while the agent works; absent where queueing is off. */
  followUps?: FollowUpQueueController | undefined;
}>();

const emit = defineEmits<{
  "update:draft": [value: string];
  send: [attachments: UserPromptAttachment[]];
  reviewBlocked: [];
  stop: [];
  clearEditorReferences: [];
  removeEditorReference: [referenceId: string];
  locateEditorReference: [reference: EditorTextReference];
  selectModel: [modelId: string];
  selectThinking: [level: ThinkingLevel];
  toggleWebSearch: [enabled: boolean];
  selectTemperature: [temperature: number];
  selectApproval: [mode: AgentApprovalMode];
  selectAgentTeamMode: [mode: AgentTeamRunMode];
}>();

const antigravity = inject(ANTIGRAVITY_PICKER_CONTEXT, undefined);
const officialAgent = inject(OFFICIAL_AGENT_PICKER_CONTEXT, undefined);
const openOfficialAgentSettings = inject(
  OFFICIAL_AGENT_OPEN_SETTINGS_KEY,
  undefined
);
const stopButtonLabel = computed(() =>
  officialAgent?.pendingRemoteStopRunId.value
    ? officialAgentT("pendingRemoteStop")
    : t("stopGeneration")
);
const officialAgentQueue = computed(
  () => officialAgent?.queueStatus.value ?? null
);
const officialAgentErrorAction = computed(
  () => officialAgent?.errorAction.value ?? null
);
const officialAgentErrorActionLabel = computed(() => {
  if (officialAgentErrorAction.value === "transfer") {
    return officialAgentT("openQuotaTransfer");
  }
  if (officialAgentErrorAction.value === "agent_settings") {
    return officialAgentT("goToOfficialSiteAgent");
  }
  return "";
});
const enableAntigravity = computed(
  () =>
    props.agentWorkspaceType === "short" ||
    props.agentWorkspaceType === "script" ||
    props.agentWorkspaceType === "wemedia" ||
    props.agentWorkspaceType === "academic" ||
    props.agentWorkspaceType === "mystery" ||
    props.agentWorkspaceType === "long"
);
const antigravitySelected = computed(
  () =>
    enableAntigravity.value &&
    antigravity?.selection.value?.provider === "antigravity"
);
/** Shown in the context panel while Antigravity drives the conversation. */
const antigravityModelLabel = computed(() => {
  if (!antigravitySelected.value) return undefined;
  const model = antigravity?.selection.value?.model ?? "";
  const option = antigravity?.modelOptions.value.find(
    ({ value }) => value === antigravityOptionId(model)
  );
  return option?.label ?? model;
});
const antigravityDisabled = computed(
  () => antigravitySelected.value && !antigravity?.enabled.value
);
const officialAgentSelected = computed(
  () =>
    enableAntigravity.value &&
    officialAgent?.selection.value?.provider === "official-agent"
);
const officialAgentDisabled = computed(
  () =>
    officialAgentSelected.value &&
    (!officialAgent?.enabled.value ||
      !officialAgent.hasAvailableModels.value ||
      officialAgent.modelMissing.value)
);
// SDKs report aggregate usage, not the context window of the underlying
// chat model. They also handle their own conversation history.
const localSelection = computed(() =>
  enableAntigravity.value ? antigravity?.local?.selection.value : undefined
);
const managesOwnContext = computed(
  () =>
    Boolean(localSelection.value) ||
    (props.selectedModel?.executionMode === "official_agent" &&
      !antigravitySelected.value &&
      !officialAgentSelected.value)
);
const localBlocked = computed(() => {
  const selected = localSelection.value;
  if (selected && antigravity?.local?.loading.value)
    return antigravityT("fetching");
  return selected && antigravity?.local?.disabled.value
    ? localAgentT("blocked", { name: localNames[selected.provider] })
    : "";
});
const externalAgentDisabled = computed(
  () =>
    Boolean(localBlocked.value) ||
    antigravityDisabled.value ||
    officialAgentDisabled.value
);

// `#` follows the current book's team selection in team mode.
const teamMemberOptions = computed(() =>
  props.agentTeamMode === "team" && props.agentWorkspaceType && props.agentId
    ? agentTeamMemberReferences(
        settingsStore.agentTeamCatalog,
        props.agentWorkspaceType,
        props.agentId,
        props.agentBookId,
        settingsStore.generalSettings.experimentalDwPreset
      )
    : null
);
const REFERENCE_TRIGGER_ICONS: Record<ComposerReferenceTrigger, IconName> = {
  "/": "sparkles",
  "@": "archive",
  "#": "brain"
};

const closeReferenceMenuHolder = { run() {} };
const {
  attachmentInput,
  validateAttachmentCapacity,
  pendingAttachments,
  readingAttachments,
  openAttachmentPicker,
  addAttachmentFiles,
  handleAttachmentChange,
  handleComposerPaste,
  removePendingAttachment
} = useConversationAttachments({
  currentSessionId: () => props.currentSessionId,
  closeReferenceMenu: () => closeReferenceMenuHolder.run(),
  textAttachmentMaxCharacters: () =>
    settingsStore.generalSettings.textAttachmentMaxCharacters,
  textAttachmentsTotalMaxCharacters
});
const {
  composerInput,
  activeReference,
  activeReferenceIndex,
  canSubmit,
  hasContent,
  referenceOptions,
  referenceGroups,
  filteredReferenceOptions,
  referenceMenuTitle,
  referenceMenuHint,
  composerPlaceholder,
  updateActiveReference,
  handleInput,
  closeReferenceMenu,
  focusInput,
  selectReference,
  submitMessage,
  handleKeydown
} = useConversationComposer({
  draft: () => props.draft,
  canSend: () => !externalAgentDisabled.value && props.canSend,
  canSendAttachments: () =>
    !externalAgentDisabled.value && props.canSendAttachments,
  responding: () => props.responding,
  canQueue: () =>
    !externalAgentDisabled.value && (props.followUps?.canQueue.value ?? false),
  onSubmitBlocked: notifySendBlocked,
  runtimeAvailable: () => props.runtimeAvailable,
  libraryDomain: () => props.libraryDomain,
  availableSkills: () => props.availableSkills,
  availableMaterials: () => props.availableMaterials,
  availableTeamMembers: () => teamMemberOptions.value,
  editorReferences: () => props.editorReferences,
  textAttachmentMaxCharacters: () =>
    settingsStore.generalSettings.textAttachmentMaxCharacters,
  textAttachmentsTotalMaxCharacters,
  contextCompactionBudgetTokens: () =>
    settingsStore.generalSettings.contextCompaction.budgetTokens,
  pendingAttachments,
  readingAttachments,
  emitDraft: (value) => emit("update:draft", value),
  emitSend: (attachments) => emit("send", attachments),
  emitQueue: (attachments) => props.followUps?.enqueue(attachments) ?? false,
  emitClearEditorReferences: () => emit("clearEditorReferences")
});
closeReferenceMenuHolder.run = closeReferenceMenu;
const characterGraphInlineHint = computed(() => {
  if (props.draft.includes("\n")) return "";
  const match = matchWorkGraphBuiltinSkillCommand(props.draft.trimStart());
  if (match?.skillId !== "builtin.work_graph.character" || match.remainder) {
    return "";
  }
  if (
    !props.availableSkills.some(
      (skill) => skill.builtinSkillId === "builtin.work_graph.character"
    )
  ) {
    return "";
  }
  const text =
    props.agentWorkspaceType === "long"
      ? t("characterGraphInlineHintLong")
      : t("characterGraphInlineHint");
  return /\s$/u.test(props.draft) ? text : ` ${text}`;
});

const teamSummary = computed(() => {
  if (activeReference.value?.trigger !== "#") return "";
  const options = filteredReferenceOptions.value;
  if (!options.length) return "";
  const teams = referenceGroups.value.length;
  const members = new Set(options.map((option) => option.id)).size;
  return t(members < options.length ? "sharedTeamSummary" : "teamSummary", {
    teams,
    members
  });
});
const pendingReviewCount = computed(() =>
  countPendingEditReviews(props.messages)
);
const blockedByReview = computed(
  () =>
    !props.responding &&
    !canSubmit.value &&
    hasContent.value &&
    pendingReviewCount.value > 0
);
const sendBlockedText = computed(() =>
  localBlocked.value && hasContent.value
    ? localBlocked.value
    : antigravityDisabled.value && hasContent.value
      ? antigravityT("enableHelp")
      : officialAgentDisabled.value && hasContent.value
        ? officialAgentT("composerBlockedHint")
        : blockedByReview.value
          ? t("reviewBlocksSend", { count: pendingReviewCount.value })
          : ""
);
function notifySendBlocked(): void {
  if (blockedByReview.value) emit("reviewBlocked");
  if (sendBlockedText.value) uiMessage.warning(sendBlockedText.value);
}
const {
  draggingFiles,
  handleDragEnter,
  handleDragOver,
  handleDragLeave,
  handleDrop
} = useAttachmentDrop({
  canReceive: () =>
    props.runtimeAvailable &&
    !readingAttachments.value &&
    !(props.responding && !props.followUps),
  addFiles: (files) => addAttachmentFiles(files),
  closeReferenceMenu
});

function handleInputClick(event: MouseEvent): void {
  updateActiveReference(event.target as HTMLTextAreaElement);
}

function updateReferenceMenuHeight(): void {
  if (!activeReference.value || !composerStack.value) return;
  const body = composerStack.value.closest(".conversation-body");
  const bodyTop = body?.getBoundingClientRect().top ?? 0;
  const stackTop = composerStack.value.getBoundingClientRect().top;
  referenceMenuMaxHeight.value = Math.max(
    96,
    Math.floor(stackTop - bodyTop - 16)
  );
}

let referenceViewportListening = false;
function setReferenceViewportListeners(active: boolean): void {
  if (typeof window === "undefined" || referenceViewportListening === active) {
    return;
  }
  referenceViewportListening = active;
  if (active) {
    window.addEventListener("resize", updateReferenceMenuHeight);
    window.addEventListener("scroll", updateReferenceMenuHeight, true);
  } else {
    window.removeEventListener("resize", updateReferenceMenuHeight);
    window.removeEventListener("scroll", updateReferenceMenuHeight, true);
  }
}

watch(
  activeReference,
  (reference) => {
    setReferenceViewportListeners(Boolean(reference));
    if (reference) void nextTick(updateReferenceMenuHeight);
  },
  { immediate: true }
);

onUnmounted(() => {
  setReferenceViewportListeners(false);
});

const voice = useVoiceInput({
  sessionKey: () => props.currentSessionId,
  draft: () => props.draft,
  input: composerInput,
  updateDraft: (value) => emit("update:draft", value),
  canStart: () =>
    props.runtimeAvailable && !(props.responding && !props.followUps),
  canSend: () => canSubmit.value && props.runtimeAvailable,
  send: submitMessage
});

// Without a queue the composer keeps waiting for the run, as before.
const lockedWhileRunning = computed(() => props.responding && !props.followUps);
const queue = useComposerQueue({
  draft: () => props.draft,
  emitDraft: (value) => emit("update:draft", value),
  input: composerInput,
  pendingAttachments,
  take: (itemId) => props.followUps?.withdraw(itemId),
  tooManyAttachments: () => t("withdrawTooManyAttachments")
});

function startVoice(): void {
  closeReferenceMenu();
  void voice.start();
}

function editorReferenceTooltip(reference: EditorTextReference): string {
  const preview =
    reference.text.length > 1_000
      ? `${reference.text.slice(0, 1_000)}…`
      : reference.text;
  return t("valueLinesValueValueValue", {
    arg0: reference.documentPath.join(" / "),
    arg1: reference.startLine,
    arg2: reference.endLine,
    arg3: preview
  });
}
function handleApprovalChange(value: string | number): void {
  if (value === "request-approval" || value === "auto-approve")
    emit("selectApproval", value);
}

const teamAvailability = computed(() =>
  props.agentWorkspaceType && props.agentId
    ? resolveAgentTeamModeAvailability({
        catalog: settingsStore.agentTeamCatalog,
        workspaceType: props.agentWorkspaceType,
        parentAgentId: props.agentId,
        bookId: props.agentBookId,
        dwPresetEnabled: settingsStore.generalSettings.experimentalDwPreset,
        loaded: settingsStore.agentTeamLoaded,
        loading: settingsStore.agentTeamLoading,
        loadError: settingsStore.agentTeamLoadError
      })
    : null
);

watch(
  () =>
    [
      props.agentTeamMode,
      settingsStore.agentTeamLoaded && !settingsStore.agentTeamLoading,
      teamAvailability.value?.available ?? true
    ] as const,
  ([mode, settled, available]) => {
    if (
      props.agentWorkspaceType &&
      props.agentId &&
      mode === "team" &&
      settled &&
      !available
    ) {
      emit("selectAgentTeamMode", "normal");
    }
  },
  { immediate: true }
);

const approvalModeLabel = computed(
  () =>
    props.approvalOptions.find((option) => option.value === props.approvalMode)
      ?.label ?? ""
);

function attachRevision(attachment: UserPromptAttachment, send: boolean) {
  const warning = validateAttachmentCapacity(attachment);
  if (warning || readingAttachments.value) return false;
  pendingAttachments.value.push(attachment);
  if (send) {
    if (!canSubmit.value || !props.runtimeAvailable) return false;
    submitMessage();
    return !pendingAttachments.value.some((item) => item.id === attachment.id);
  }
  return true;
}
defineExpose({ focusInput, attachRevision });
</script>

<template>
  <footer
    class="composer-wrap"
    @dragenter="handleDragEnter"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    <div ref="composerStack" class="composer-stack">
      <slot name="above" />
      <div
        v-if="activeReference"
        id="composer-reference-menu"
        class="composer-reference-menu"
        role="listbox"
        :aria-label="referenceMenuTitle"
        :style="
          referenceMenuMaxHeight === undefined
            ? undefined
            : { maxHeight: `${referenceMenuMaxHeight}px` }
        "
      >
        <div class="composer-reference-heading">
          <span class="composer-reference-trigger">{{
            activeReference.trigger
          }}</span>
          <div>
            <strong>
              {{ referenceMenuTitle }}
              <span v-if="teamSummary" class="composer-team-summary">{{
                teamSummary
              }}</span>
            </strong>
            <span v-if="activeReference.trigger !== '/'">{{
              referenceMenuHint
            }}</span>
          </div>
          <kbd>Esc</kbd>
        </div>
        <div
          v-if="filteredReferenceOptions.length"
          :key="
            activeReference.trigger === '#'
              ? activeReference.query
              : activeReference.trigger
          "
          class="composer-reference-options"
          :class="{
            'has-team-groups':
              activeReference.trigger === '#' || activeReference.trigger === '/'
          }"
        >
          <div
            v-for="group in referenceGroups"
            :key="group.name"
            :role="group.name ? 'group' : undefined"
            :aria-label="group.name || undefined"
          >
            <div v-if="group.name" class="composer-team-heading">
              <strong :title="group.name">{{ group.name }}</strong>
              <span v-if="activeReference.trigger === '#'">{{
                t("teamMemberCount", { count: group.items.length })
              }}</span>
            </div>
            <template v-for="(option, index) in group.items" :key="option.id">
              <div
                v-if="
                  activeReference.trigger === '/' &&
                  group.items[index - 1]?.pinned &&
                  !option.pinned
                "
                class="composer-reference-divider"
                role="presentation"
              />
              <button
                :id="`composer-reference-option-${group.offset + index}`"
                type="button"
                role="option"
                :aria-selected="group.offset + index === activeReferenceIndex"
                :class="{
                  'is-selected': group.offset + index === activeReferenceIndex
                }"
                @mouseenter="activeReferenceIndex = group.offset + index"
                @mousedown.prevent="selectReference(option)"
              >
                <span class="composer-reference-icon">
                  <AppIcon
                    :name="REFERENCE_TRIGGER_ICONS[activeReference.trigger]"
                    :size="17"
                  />
                </span>
                <span class="composer-reference-copy">
                  <span class="composer-reference-label" :title="option.detail"
                    ><strong>{{ option.label }}</strong
                    ><span
                      v-if="option.isBuiltin"
                      class="composer-reference-builtin-badge"
                      >{{ t("builtinBadge") }}</span
                    ></span
                  >
                  <small
                    v-if="
                      (activeReference.trigger !== '/' || option.isBuiltin) &&
                      option.detail
                    "
                    >{{ option.detail }}</small
                  >
                </span>
                <span class="composer-reference-token">{{
                  activeReference.trigger
                }}</span>
              </button></template
            >
          </div>
        </div>
        <div v-else class="composer-reference-empty">
          {{
            referenceOptions.length
              ? t("noMatchingContent")
              : activeReference.trigger === "/"
                ? t("thisAgentHasNoAvailableSkills")
                : activeReference.trigger === "#"
                  ? t("thisTeamHasNoEnabledMembers")
                  : t("thisAgentHasNoAvailableMaterials")
          }}
        </div>
        <div class="composer-reference-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> {{ t("select") }}</span>
          <span><kbd>Enter</kbd> {{ t("insert") }}</span>
        </div>
      </div>

      <OfficialAgentQueueBanner
        v-if="
          officialAgentQueue && !officialAgent?.pendingRemoteStopRunId.value
        "
        :queue="officialAgentQueue"
        :cancelling="officialAgent?.stopping.value"
        @cancel="emit('stop')"
      />
      <div
        v-else-if="officialAgentErrorAction && openOfficialAgentSettings"
        class="official-agent-error-action-bar"
      >
        <button
          type="button"
          class="official-agent-error-action-btn"
          @click="openOfficialAgentSettings()"
        >
          {{ officialAgentErrorActionLabel }}
        </button>
      </div>
      <ComposerQueuedMessages
        v-if="followUps?.waitingItems.value.length"
        :items="followUps.waitingItems.value"
        :responding="responding"
        :has-pending-edit-review="followUps.reviewPending.value"
        :can-send-now="followUps.canSendNow.value"
        @withdraw="queue.withdraw"
        @send-now="followUps.sendNow"
      />
      <div class="composer" :class="{ 'is-disabled': lockedWhileRunning }">
        <ComposerContextBar
          v-if="messagesEmpty"
          :book-title="bookTitle"
          :stage-label="stageLabel"
          :stage-icon="stageIcon"
          :responding="responding"
        />
        <div
          class="composer-input-surface"
          :class="{ 'is-file-drag-over': draggingFiles }"
        >
          <div
            v-if="draggingFiles"
            class="composer-file-drop-hint"
            aria-hidden="true"
          >
            <AppIcon name="file" :size="20" />
            <span>{{ t("dropFilesToAttach") }}</span>
          </div>
          <input
            ref="attachmentInput"
            class="composer-file-input"
            type="file"
            multiple
            :accept="PROMPT_ATTACHMENT_ACCEPT"
            tabindex="-1"
            aria-hidden="true"
            @change="handleAttachmentChange"
          />
          <div
            v-if="editorReferences.length"
            class="composer-editor-reference-list"
            :aria-label="t('referencedManuscriptSelections')"
          >
            <div
              v-for="editorReference in editorReferences"
              :key="editorReference.id"
              class="composer-editor-reference"
            >
              <button
                class="composer-editor-reference-main"
                type="button"
                :title="editorReferenceTooltip(editorReference)"
                :aria-label="
                  t('goToValue', {
                    arg0: editorReference.label
                  })
                "
                @click="emit('locateEditorReference', editorReference)"
              >
                <AppIcon name="quote" :size="13" />
                <span>{{ editorReference.label }}</span>
              </button>
              <button
                class="composer-editor-reference-remove"
                type="button"
                :aria-label="
                  t('removeManuscriptReferenceValue', {
                    arg0: editorReference.label
                  })
                "
                @click="emit('removeEditorReference', editorReference.id)"
              >
                <AppIcon name="close" :size="11" />
              </button>
            </div>
          </div>
          <PromptAttachmentList
            :pending-attachments="pendingAttachments"
            :reading-attachments="readingAttachments"
            @remove="removePendingAttachment"
          />
          <div class="composer-textarea-wrap">
            <div
              v-if="characterGraphInlineHint"
              class="composer-inline-hint"
              aria-hidden="true"
              data-testid="composer-graph-inline-hint"
            >
              <span class="composer-inline-hint-spacer">{{ draft }}</span
              ><span class="composer-inline-hint-text">{{
                characterGraphInlineHint
              }}</span>
            </div>
            <textarea
              ref="composerInput"
              :value="draft"
              rows="1"
              :placeholder="composerPlaceholder"
              :aria-label="t('agentMessage')"
              aria-autocomplete="list"
              :aria-expanded="Boolean(activeReference)"
              :aria-controls="
                activeReference ? 'composer-reference-menu' : undefined
              "
              :aria-activedescendant="
                activeReference && filteredReferenceOptions.length
                  ? `composer-reference-option-${activeReferenceIndex}`
                  : undefined
              "
              :disabled="
                !runtimeAvailable || voice.active.value || lockedWhileRunning
              "
              @blur="closeReferenceMenu"
              @click="handleInputClick"
              @input="handleInput"
              @keydown="handleKeydown"
              @paste="handleComposerPaste"
            />
          </div>
          <VoiceInputBar
            v-if="voice.active.value"
            :state="voice.state.value"
            :elapsed-ms="voice.elapsedMs.value"
            :levels="voice.levels.value"
            :send-disabled="!runtimeAvailable"
            @cancel="voice.cancel"
            @stop="voice.stop"
            @send="voice.stopAndSend"
            @retry="voice.retry"
          />
          <div v-else class="composer-toolbar">
            <div class="composer-tools">
              <button
                class="round-tool-button"
                type="button"
                :aria-label="t('uploadAttachment')"
                :title="t('uploadTXTMDPDFWordDocxOrImages')"
                :disabled="
                  !runtimeAvailable || readingAttachments || lockedWhileRunning
                "
                @click="openAttachmentPicker"
              >
                <AppIcon name="plus" :size="18" />
              </button>
              <ConversationModelConfigSelect
                :selected-model-id="selectedModelId"
                :model-options="modelOptions"
                :enable-antigravity="enableAntigravity"
                :thinking-level="thinkingLevel"
                :thinking-options="availableThinkingOptions"
                :temperature="temperature"
                :temperature-options="temperatureSelectOptions"
                :shows-temperature="showsTemperature"
                :web-search-enabled="webSearchEnabled"
                :web-search-available="webSearchAvailable"
                :web-search-disabled-reason="webSearchDisabledReason"
                :responding="responding"
                :team-mode-active="
                  Boolean(
                    agentWorkspaceType && agentId && agentTeamMode === 'team'
                  )
                "
                :team-mode-label="tTeam('teamMode')"
                :approval-mode-icon="approvalModeIcon"
                :approval-mode-label="approvalModeLabel"
                @select-model="emit('selectModel', $event)"
                @select-thinking="emit('selectThinking', $event)"
                @select-temperature="emit('selectTemperature', $event)"
                @toggle-web-search="emit('toggleWebSearch', $event)"
              >
                <template #footer>
                  <AgentTeamModeSelect
                    v-if="agentWorkspaceType && agentId"
                    :model-value="agentTeamMode"
                    :workspace-type="agentWorkspaceType"
                    :parent-agent-id="agentId"
                    :book-id="agentBookId"
                    :menu-z-index="1150"
                    align="end"
                    @update:model-value="emit('selectAgentTeamMode', $event)"
                  />
                  <PopupSelect
                    :model-value="approvalMode"
                    :options="approvalOptions"
                    :accessible-label="t('selectManuscriptEditingPermission')"
                    variant="compact"
                    align="end"
                    :menu-min-width="300"
                    :menu-z-index="1150"
                    @update:model-value="handleApprovalChange"
                  >
                    <template #prefix
                      ><AppIcon :name="approvalModeIcon" :size="14"
                    /></template>
                  </PopupSelect>
                </template>
              </ConversationModelConfigSelect>
            </div>
            <div class="composer-actions">
              <ContextWindowIndicator
                v-if="
                  !managesOwnContext &&
                  settingsStore.generalSettings.showContextUsage
                "
                :messages="messages"
                :model="selectedModel"
                :antigravity-model="antigravityModelLabel"
              />
              <ContextCompactionButton
                v-if="
                  !managesOwnContext &&
                  settingsStore.generalSettings.contextCompaction
                    .showManualButton &&
                  !messagesEmpty
                "
                :session-id="currentSessionId"
                :disabled="responding"
              />
              <button
                class="round-tool-button"
                type="button"
                :aria-label="t('voiceInput')"
                :title="t('voiceInput')"
                :disabled="!runtimeAvailable || lockedWhileRunning"
                @click="startVoice"
              >
                <AppIcon name="mic" :size="18" />
              </button>
              <button
                v-if="!responding || (followUps && hasContent)"
                class="send-button"
                type="button"
                :class="{ 'is-blocked': sendBlockedText }"
                :aria-label="responding ? t('queueMessage') : t('sendMessage')"
                :aria-disabled="!canSubmit"
                :title="
                  sendBlockedText ||
                  (responding ? t('queueMessage') : undefined)
                "
                :disabled="!canSubmit && !sendBlockedText"
                @click="sendBlockedText ? notifySendBlocked() : submitMessage()"
              >
                <AppIcon name="arrow-up" :size="18" />
              </button>
              <button
                v-else
                class="send-button stop-button"
                type="button"
                :aria-label="stopButtonLabel"
                :title="stopButtonLabel"
                :disabled="!canStop"
                @click="emit('stop')"
              >
                <AppIcon name="stop" :size="15" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.official-agent-error-action-bar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 6px;
}

.official-agent-error-action-btn {
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--theme-line));
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 8%, var(--surface-raised));
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
}

.official-agent-error-action-btn:hover {
  background: color-mix(in srgb, var(--accent) 15%, var(--surface-raised));
}

.composer-textarea-wrap {
  position: relative;
}

.composer-inline-hint {
  position: absolute;
  inset: 0;
  padding: 16px 17px 7px;
  font-family: inherit;
  font-size: 0.928571rem;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
}

.composer-inline-hint-spacer {
  color: transparent;
}

.composer-inline-hint-text {
  padding-left: 4px;
  color: var(--text-tertiary);
}
</style>

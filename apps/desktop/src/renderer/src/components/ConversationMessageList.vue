<script setup lang="ts">
import { computed, ref } from "vue";
import { useConversationContentGroups } from "../composables/useConversationContentGroups";
import { useConversationLongProposals } from "../composables/useConversationLongProposals";
import { useConversationWindowPins } from "../composables/conversation-window/useConversationWindowPins";
import { useConversationMessageEditing } from "../composables/useConversationMessageEditing";
import { provideConversationDisclosureState } from "../composables/conversationDisclosureState";
import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import type { LongWorkspaceProposalItem } from "../composables/useLongWorkspaceProposals";
import type { QueuedComposerMessage } from "../composables/agent-conversation/follow-up-queue";
import { useConversationSelectionInsertion } from "../composables/useConversationSelectionInsertion";
import type { AgentWelcomeContent } from "../data/agentWelcome";
import type {
  ChatMessage,
  ConversationMessageRewriteRequest,
  EditorTextReference
} from "../types/conversation";
import AppIcon from "./AppIcon.vue";
import ConversationMessageItem from "./ConversationMessageItem.vue";
import ConversationSteeringNote from "./ConversationSteeringNote.vue";

const props = withDefaults(
  defineProps<{
    messages: ChatMessage[];
    responding: boolean;
    runtimeAvailable: boolean;
    deferHistoryRendering?: boolean;
    conversationSessionId?: string;
    allowLiveEditReview?: boolean;
    canRewriteHistory?: boolean;
    submitEditedMessage?:
      | ((request: ConversationMessageRewriteRequest) => Promise<boolean>)
      | undefined;
    longProposalItems?: readonly LongWorkspaceProposalItem[];
    longWorkspaceIndex?: LongWorkspaceIndexSnapshot | null;
    /** Sent while the agent works; each joins the reply once it lands. */
    pendingMessages?: readonly QueuedComposerMessage[] | undefined;
    welcomeContent?: AgentWelcomeContent;
    showWelcomeDetails?: boolean;
    handleConversationWheel?: (event: WheelEvent) => void;
    handleConversationScroll?: () => void;
    setScroller?: (el: unknown) => void;
    setMessageList?: (el: unknown) => void;
  }>(),
  {
    allowLiveEditReview: false,
    deferHistoryRendering: true,
    canRewriteHistory: false,
    longProposalItems: () => [],
    longWorkspaceIndex: null,
    pendingMessages: () => [],
    showWelcomeDetails: true,
    handleConversationWheel: () => undefined,
    handleConversationScroll: () => undefined,
    setScroller: () => undefined,
    setMessageList: () => undefined
  }
);

const emit = defineEmits<{
  suggestion: [value: string];
  reviewEdit: [
    payload: {
      runId: string;
      proposalId: string;
      decision: "accept" | "reject";
    }
  ];
  locateEditProposal: [payload: { runId: string; proposalId: string }];
  discardEditProposal: [payload: { runId: string; proposalId: string }];
  approveLongProposal: [eventId: string];
  rejectLongProposal: [eventId: string];
  retryLongProposalPreview: [eventId: string];
  locateLongProposal: [eventId: string];
  insertSelection: [reference: EditorTextReference];
}>();

provideConversationDisclosureState(() => props.conversationSessionId ?? "");
const { proposalsForRun } = useConversationLongProposals(
  () => props.longProposalItems
);
const { editingMessageId, messageIsEditable, requestEdit, cancelEdit } =
  useConversationMessageEditing({
    messages: () => props.messages,
    sessionId: () => props.conversationSessionId,
    responding: () => props.responding,
    canRewrite: () =>
      Boolean(props.canRewriteHistory && props.submitEditedMessage)
  });
const scroller = ref<HTMLElement>();
// CSS content-visibility: auto already keeps selected and focused subtrees
// relevant; avoid toggling deferral on selection/focus so remembered sizes
// and scroll anchoring stay intact.
const pinnedIds = useConversationWindowPins({
  container: scroller,
  editingIds: () => (editingMessageId.value ? [editingMessageId.value] : []),
  attribute: "data-conversation-message-id",
  trackSelection: false,
  trackFocus: false
});
const { groups, canDefer } = useConversationContentGroups({
  messages: () => props.messages,
  enabled: () => props.deferHistoryRendering,
  pinnedIds: () => pinnedIds.value
});
const NO_GROUP_PROPOSALS: readonly LongWorkspaceProposalItem[] = Object.freeze(
  []
);
const groupProposalMap = computed(
  (previous?: Map<string, readonly LongWorkspaceProposalItem[]>) => {
    const next = new Map<string, readonly LongWorkspaceProposalItem[]>();
    for (const group of groups.value) {
      let combined: LongWorkspaceProposalItem[] | undefined;
      for (const message of group.messages) {
        const items = proposalsForRun(message.runId);
        if (items.length === 0) continue;
        if (!combined) combined = [...items];
        else combined.push(...items);
      }
      if (!combined) {
        next.set(group.id, NO_GROUP_PROPOSALS);
        continue;
      }
      const retained = previous?.get(group.id);
      next.set(
        group.id,
        retained &&
          retained.length === combined.length &&
          retained.every((item, index) => item === combined[index])
          ? retained
          : combined
      );
    }
    return next;
  }
);

function groupProposals(groupId: string): readonly LongWorkspaceProposalItem[] {
  return groupProposalMap.value.get(groupId) ?? NO_GROUP_PROPOSALS;
}

function groupWorkspaceIndex(
  groupId: string
): LongWorkspaceIndexSnapshot | null {
  return groupProposals(groupId).length > 0 ? props.longWorkspaceIndex : null;
}

function groupEditingId(messages: readonly ChatMessage[]): string | null {
  const editing = editingMessageId.value;
  if (!editing) return null;
  return messages.some((message) => message.id === editing) ? editing : null;
}

function setConversationScroller(element: unknown): void {
  scroller.value = element instanceof HTMLElement ? element : undefined;
  props.setScroller(element);
}
const { handleConversationContextMenu } = useConversationSelectionInsertion({
  messages: () => props.messages,
  conversationSessionId: () => props.conversationSessionId,
  insert: (reference) => emit("insertSelection", reference)
});
</script>

<template>
  <section
    :ref="setConversationScroller"
    class="conversation-scroll transient-scrollbar"
    aria-live="polite"
    @wheel.passive="handleConversationWheel"
    @scroll.passive="handleConversationScroll"
    @contextmenu="handleConversationContextMenu"
  >
    <slot v-if="messages.length === 0 && !$slots.review" name="empty">
      <div v-if="welcomeContent" class="conversation-empty">
        <div class="conversation-empty-heading">
          <AppIcon class="empty-agent-mark" name="logo" :size="36" />
          <h1>{{ welcomeContent.title }}</h1>
        </div>
        <p v-if="showWelcomeDetails">{{ welcomeContent.description }}</p>
        <div v-if="showWelcomeDetails" class="empty-suggestions">
          <button
            v-for="item in welcomeContent.questions"
            :key="item"
            type="button"
            :disabled="!runtimeAvailable"
            @click="emit('suggestion', item)"
          >
            {{ item }}
          </button>
        </div>
      </div>
    </slot>

    <div v-else-if="messages.length" :ref="setMessageList" class="message-list">
      <div
        v-for="group in groups"
        :key="group.id"
        v-memo="[
          group,
          canDefer(group),
          groupEditingId(group.messages),
          responding,
          canRewriteHistory,
          submitEditedMessage,
          allowLiveEditReview,
          groupProposals(group.id),
          groupWorkspaceIndex(group.id)
        ]"
        class="conversation-message-group"
        :class="{
          'is-defer-eligible': group.eligible,
          'is-deferred': canDefer(group)
        }"
        :style="{
          '--conversation-group-estimate': `${group.messages.length * 12}lh`
        }"
      >
        <ConversationMessageItem
          v-for="message in group.messages"
          :key="message.id"
          :message="message"
          :editable="messageIsEditable(message)"
          :editing="editingMessageId === message.id"
          :submit-edited-message="submitEditedMessage"
          :allow-live-edit-review="allowLiveEditReview"
          :long-proposal-items="proposalsForRun(message.runId)"
          :long-workspace-index="groupWorkspaceIndex(group.id)"
          @review-edit="emit('reviewEdit', $event)"
          @locate-edit-proposal="emit('locateEditProposal', $event)"
          @discard-edit-proposal="emit('discardEditProposal', $event)"
          @approve-long-proposal="emit('approveLongProposal', $event)"
          @reject-long-proposal="emit('rejectLongProposal', $event)"
          @retry-long-proposal-preview="
            emit('retryLongProposalPreview', $event)
          "
          @locate-long-proposal="emit('locateLongProposal', $event)"
          @request-edit="requestEdit"
          @cancel-edit="cancelEdit"
        />
      </div>
      <div v-if="pendingMessages.length" class="conversation-pending-messages">
        <ConversationSteeringNote
          v-for="item in pendingMessages"
          :key="item.id"
          :content="item.content"
          :attachments="item.attachments"
        />
      </div>
    </div>
    <slot name="review" />
  </section>
</template>

<style scoped>
.conversation-message-group {
  display: flow-root;
}
/* Preserve auto-remembered block sizes while deferred rendering is eligible
   so temporary un-deferral (editing, streaming, focus) never resets height. */
.conversation-message-group.is-defer-eligible {
  contain-intrinsic-block-size: auto var(--conversation-group-estimate);
}
/* Never switch this on focus: auto already keeps a focused subtree rendered,
   and toggling it when a click drops focus crashes the renderer. */
.conversation-message-group.is-deferred {
  content-visibility: auto;
}
/* Sits where the reply's next step will appear, so landing does not jump. */
.conversation-pending-messages {
  margin-top: -42px;
}
</style>

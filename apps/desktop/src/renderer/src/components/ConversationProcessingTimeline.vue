<script setup lang="ts">
import { t } from "../i18n";
import { computed, inject } from "vue";
import { OFFICIAL_AGENT_PICKER_CONTEXT } from "../composables/officialAgentPickerContext";
import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import type { LongWorkspaceProposalItem } from "../composables/useLongWorkspaceProposals";
import type { ChatMessage } from "../types/conversation";
import {
  longProposalCreations,
  type LongProposalCreations
} from "../utils/longProposalChangePresentation";
import {
  conversationTimelineBlocks,
  type ConversationTimelineBlock
} from "./conversationTimelineBlocks";
import {
  processingLabel,
  processingSpanLabel
} from "./conversationToolPresentation";
import AppIcon from "./AppIcon.vue";
import ConversationContextCompactionNotice from "./ConversationContextCompactionNotice.vue";
import ConversationDetails from "./ConversationDetails.vue";
import ConversationRunClock from "./ConversationRunClock.vue";
import ConversationSteeringNote from "./ConversationSteeringNote.vue";
import ConversationProcessingItem from "./ConversationProcessingItem.vue";
import ConversationWorkGroup from "./ConversationWorkGroup.vue";
import SubagentRunList from "./SubagentRunList.vue";

const props = withDefaults(
  defineProps<{
    message: ChatMessage;
    allowLiveEditReview?: boolean;
    longProposalItems?: readonly LongWorkspaceProposalItem[];
    longWorkspaceIndex?: LongWorkspaceIndexSnapshot | null;
  }>(),
  {
    allowLiveEditReview: false,
    longProposalItems: () => [],
    longWorkspaceIndex: null
  }
);

const officialAgent = inject(OFFICIAL_AGENT_PICKER_CONTEXT, undefined);
const blocks = computed<ConversationTimelineBlock[]>((previous) =>
  conversationTimelineBlocks(props.message, props.longProposalItems, previous)
);
const creations = computed<LongProposalCreations>((previous) =>
  longProposalCreations(props.message.editProposals ?? [], previous)
);

const emit = defineEmits<{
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
}>();
</script>

<template>
  <template v-for="block in blocks" :key="block.id">
    <div
      v-if="block.live"
      class="processing-live-list"
      :aria-label="t('components.conversationProcessingTimeline.execution')"
    >
      <div
        class="processing-live-status"
        :aria-live="
          message.runId &&
          message.runId === officialAgent?.pendingRemoteStopRunId.value
            ? 'polite'
            : 'off'
        "
      >
        <ConversationRunClock
          v-slot="{ now }"
          :active="message.status === 'streaming' || Boolean(message.retry)"
        >
          {{
            processingLabel(
              message,
              now,
              officialAgent?.pendingRemoteStopRunId.value
            )
          }}
        </ConversationRunClock>
      </div>
      <template v-for="item in block.items" :key="item.id">
        <ConversationWorkGroup
          v-if="item.type === 'work-group'"
          :item="item"
          streaming
        />
        <SubagentRunList
          v-else-if="item.type === 'subagent'"
          :message="message"
          :runs="item.runs"
        />
        <ConversationContextCompactionNotice
          v-else-if="item.type === 'compaction'"
          :compactions="[item.compaction]"
        />
        <ConversationSteeringNote
          v-else-if="item.type === 'user_note'"
          :content="item.content"
          :attachments="item.attachments"
        />
        <ConversationProcessingItem
          v-else
          :item="item"
          streaming
          :message-status="message.status"
          :allow-live-edit-review="allowLiveEditReview"
          :long-workspace-index="longWorkspaceIndex"
          :creations="creations"
          @review-edit="emit('reviewEdit', $event)"
          @locate-edit-proposal="emit('locateEditProposal', $event)"
          @discard-edit-proposal="emit('discardEditProposal', $event)"
          @approve-long-proposal="emit('approveLongProposal', $event)"
          @reject-long-proposal="emit('rejectLongProposal', $event)"
          @retry-long-proposal-preview="
            emit('retryLongProposalPreview', $event)
          "
          @locate-long-proposal="emit('locateLongProposal', $event)"
        />
      </template>
    </div>

    <template v-else-if="block.kind === 'note'">
      <template v-for="item in block.items" :key="item.id">
        <ConversationSteeringNote
          v-if="item.type === 'user_note'"
          :content="item.content"
          :attachments="item.attachments"
        />
      </template>
    </template>

    <ConversationDetails
      v-else
      :detail-id="
        block.id === `processing:${message.id}`
          ? `${message.id}:processing`
          : `${message.id}:${block.id}`
      "
      class="processing-block"
    >
      <template #summary>
        <span v-if="block.segment">{{
          processingSpanLabel(block.startedAt, block.endedAt)
        }}</span>
        <span v-else
          ><ConversationRunClock v-slot="{ now }" :active="false">
            {{ processingLabel(message, now) }}
          </ConversationRunClock></span
        >
        <AppIcon name="chevron" :size="13" />
      </template>
      <div class="processing-content">
        <template v-for="item in block.items" :key="item.id">
          <ConversationWorkGroup
            v-if="item.type === 'work-group'"
            :item="item"
            :streaming="false"
          />
          <SubagentRunList
            v-else-if="item.type === 'subagent'"
            :message="message"
            :runs="item.runs"
          />
          <ConversationContextCompactionNotice
            v-else-if="item.type === 'compaction'"
            :compactions="[item.compaction]"
          />
          <ConversationSteeringNote
            v-else-if="item.type === 'user_note'"
            :content="item.content"
            :attachments="item.attachments"
          />
          <ConversationProcessingItem
            v-else
            :item="item"
            :streaming="false"
            :message-status="message.status"
            :allow-live-edit-review="allowLiveEditReview"
            :long-workspace-index="longWorkspaceIndex"
            :creations="creations"
            @review-edit="emit('reviewEdit', $event)"
            @locate-edit-proposal="emit('locateEditProposal', $event)"
            @discard-edit-proposal="emit('discardEditProposal', $event)"
            @approve-long-proposal="emit('approveLongProposal', $event)"
            @reject-long-proposal="emit('rejectLongProposal', $event)"
            @retry-long-proposal-preview="
              emit('retryLongProposalPreview', $event)
            "
            @locate-long-proposal="emit('locateLongProposal', $event)"
          />
        </template>
      </div>
    </ConversationDetails>
  </template>
</template>

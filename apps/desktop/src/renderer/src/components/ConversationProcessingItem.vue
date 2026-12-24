<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { createScopedTranslator, locale } from "../i18n";
import type { AgentToolTrace } from "../types/conversation";
import type { LongProposalCreations } from "../utils/longProposalChangePresentation";
import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import type { ProcessingDisplayItem } from "./conversationToolPresentation";
import {
  formatToolPayload,
  hasWebSources,
  isWriteTool,
  toolDetail,
  toolGroupIsRunning,
  toolGroupLabel,
  toolIcon,
  toolLabel,
  visibleToolArguments,
  writeToolContentLabel,
  writeToolTarget
} from "./conversationToolPresentation";
import { createIncrementalWriteToolPreview } from "../utils/agentWriteToolPreview";
import { manualRevisionToolLabel } from "./conversationToolStatus";
import AppIcon from "./AppIcon.vue";
import ConversationDetails from "./ConversationDetails.vue";
import ConversationStatusIcon from "./ConversationStatusIcon.vue";
import AgentEditProposalCard from "./AgentEditProposalCard.vue";
import LongProposalReview from "./LongProposalReview.vue";
import StreamedContent from "./StreamedContent.vue";
import WebSearchSources from "./WebSearchSources.vue";

const t = createScopedTranslator("components.conversationProcessingItem");

const props = withDefaults(
  defineProps<{
    item: Exclude<
      ProcessingDisplayItem,
      { type: "subagent" | "work-group" | "compaction" | "user_note" }
    >;
    streaming: boolean;
    messageStatus?: "streaming" | "completed" | "stopped" | "error" | undefined;
    allowLiveEditReview?: boolean;
    longWorkspaceIndex?: LongWorkspaceIndexSnapshot | null;
    detailIdPrefix?: string;
    creations?: LongProposalCreations;
  }>(),
  {
    allowLiveEditReview: false,
    longWorkspaceIndex: null,
    detailIdPrefix: "",
    creations: () => []
  }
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

function writeToolFallback(tool: AgentToolTrace): string {
  return tool.status === "preparing" || tool.status === "running"
    ? t("waitingForContentToWrite")
    : t("noContentToWrite");
}

function detailId(id: string): string {
  return props.detailIdPrefix ? `${props.detailIdPrefix}:${id}` : id;
}

const WRITE_PREVIEW_THROTTLE_MS = 100;
const writePreviewDecoder = createIncrementalWriteToolPreview();
const currentToolWriteText = ref("");
let writePreviewTimer: ReturnType<typeof setTimeout> | undefined;
let lastWritePreviewAt = 0;

function clearWritePreviewTimer(): void {
  if (writePreviewTimer !== undefined) {
    clearTimeout(writePreviewTimer);
    writePreviewTimer = undefined;
  }
}

function refreshWritePreview(): void {
  clearWritePreviewTimer();
  lastWritePreviewAt = Date.now();
  if (props.item.type === "tool" && isWriteTool(props.item.tool)) {
    currentToolWriteText.value = writePreviewDecoder.update(props.item.tool);
  } else {
    writePreviewDecoder.reset();
    currentToolWriteText.value = "";
  }
}

watch(
  () => {
    if (props.item.type !== "tool" || !isWriteTool(props.item.tool)) {
      return null;
    }
    return [
      props.item.tool.id,
      props.item.tool.status,
      props.item.tool.args,
      props.item.tool.argumentsText,
      props.streaming
    ] as const;
  },
  (next) => {
    if (!next) {
      refreshWritePreview();
      return;
    }
    const [, status, args, , isStreaming] = next;
    const shouldThrottle =
      isStreaming && status === "preparing" && args === undefined;
    if (!shouldThrottle) {
      refreshWritePreview();
      return;
    }
    const elapsed = Date.now() - lastWritePreviewAt;
    if (elapsed >= WRITE_PREVIEW_THROTTLE_MS) {
      refreshWritePreview();
    } else if (writePreviewTimer === undefined) {
      writePreviewTimer = setTimeout(
        refreshWritePreview,
        WRITE_PREVIEW_THROTTLE_MS - elapsed
      );
    }
  },
  { immediate: true }
);

onBeforeUnmount(clearWritePreviewTimer);

const currentToolPayload = computed(() =>
  props.item.type === "tool" && !isWriteTool(props.item.tool)
    ? formatToolPayload(visibleToolArguments(props.item.tool))
    : ""
);

const toolGroupEntries = computed(() =>
  props.item.type === "tool-group"
    ? props.item.tools.map((tool) => ({
        tool,
        icon: toolIcon(tool),
        label: toolLabel(tool),
        detail: toolDetail(tool),
        payload: formatToolPayload(visibleToolArguments(tool))
      }))
    : []
);
</script>

<template>
  <ConversationDetails
    v-if="item.type === 'thinking'"
    :detail-id="detailId(item.id)"
    class="processing-live-item processing-live-thinking"
  >
    <template #summary>
      <span class="processing-status-label">
        <ConversationStatusIcon kind="thinking" />
        <span>{{ streaming ? t("thinking") : t("reasoning") }}</span>
      </span>
      <AppIcon name="chevron" :size="13" />
    </template>
    <div class="processing-live-body processing-thinking">
      <StreamedContent
        :content="item.content"
        format="plain"
        :streaming="streaming"
      />
    </div>
  </ConversationDetails>

  <div
    v-else-if="item.type === 'response'"
    class="processing-step processing-response"
  >
    <StreamedContent
      :content="item.content"
      format="markdown"
      :streaming="streaming"
    />
  </div>

  <ConversationDetails
    v-else-if="item.type === 'tool'"
    :detail-id="detailId(item.id)"
    class="processing-live-item processing-live-tool"
  >
    <template #summary>
      <div
        class="tool-trace"
        :class="[
          `is-${item.tool.status}`,
          { 'is-write': isWriteTool(item.tool) }
        ]"
      >
        <AppIcon
          v-if="!isWriteTool(item.tool)"
          :name="toolIcon(item.tool)"
          :size="17"
        />
        <div>
          <div v-if="isWriteTool(item.tool)" class="write-tool-label">
            <strong>{{ toolLabel(item.tool) }}</strong>
            <AppIcon name="chevron" :size="13" />
          </div>
          <strong v-else>{{ toolLabel(item.tool) }}</strong>
          <span v-if="toolDetail(item.tool)">{{ toolDetail(item.tool) }}</span>
        </div>
      </div>
      <AppIcon v-if="!isWriteTool(item.tool)" name="chevron" :size="13" />
    </template>
    <div class="processing-live-body tool-detail">
      <p v-if="manualRevisionToolLabel(item.tool)">
        {{ manualRevisionToolLabel(item.tool) }}
      </p>
      <div v-else-if="isWriteTool(item.tool)" class="write-tool-detail">
        <div class="write-tool-output-heading">
          <span>{{ writeToolContentLabel(item.tool) }}</span>
          <small v-if="writeToolTarget(item.tool)">{{
            writeToolTarget(item.tool)
          }}</small>
          <small>{{
            t("charactersMessage", {
              arg0: currentToolWriteText.length.toLocaleString(locale) ?? ""
            })
          }}</small>
        </div>
        <pre
          class="write-tool-output"
          :class="{
            'is-streaming': streaming && item.tool.status === 'preparing'
          }"
          >{{ currentToolWriteText || writeToolFallback(item.tool) }}</pre>
      </div>
      <div v-else-if="currentToolPayload">
        <span>{{ t("arguments") }}</span>
        <pre>{{ currentToolPayload }}</pre>
      </div>
      <div
        v-if="item.tool.resultSummary && !manualRevisionToolLabel(item.tool)"
      >
        <span>{{ t("result") }}</span>
        <WebSearchSources
          v-if="hasWebSources(item.tool) && item.tool.status === 'completed'"
          :summary="item.tool.resultSummary"
        />
        <p v-else>{{ item.tool.resultSummary }}</p>
      </div>
    </div>
  </ConversationDetails>

  <AgentEditProposalCard
    v-else-if="item.type === 'edit-proposal'"
    class="approval-timeline-card"
    :proposal="item.proposal"
    :message-status="messageStatus"
    :allow-live-edit-review="allowLiveEditReview"
    :discardable="item.canDiscard"
    :remote-device="item.remoteDevice"
    :creations="creations"
    @review="emit('reviewEdit', $event)"
    @locate="emit('locateEditProposal', $event)"
    @discard="emit('discardEditProposal', $event)"
  />

  <LongProposalReview
    v-else-if="item.type === 'long-proposal'"
    class="approval-timeline-card"
    embedded
    conversation-card
    :items="[item.item]"
    :workspace-index="longWorkspaceIndex"
    @approve="emit('approveLongProposal', $event)"
    @reject="emit('rejectLongProposal', $event)"
    @retry-preview="emit('retryLongProposalPreview', $event)"
    @locate="emit('locateLongProposal', $event)"
  />

  <ConversationDetails
    v-else
    :detail-id="detailId(item.id)"
    class="processing-live-item processing-live-thinking processing-tool-group"
    :aria-busy="toolGroupIsRunning(item.tools)"
  >
    <template #summary>
      <span class="processing-status-label">
        <ConversationStatusIcon kind="execution" />
        <span>{{ toolGroupLabel(item.tools) }}</span>
      </span>
      <AppIcon name="chevron" :size="13" />
    </template>
    <div
      class="processing-live-body tool-call-list"
      :aria-label="t('toolCalls')"
    >
      <ConversationDetails
        v-for="entry in toolGroupEntries"
        :key="entry.tool.id"
        :detail-id="detailId(entry.tool.id)"
        class="processing-live-item processing-live-tool tool-call-list-item"
      >
        <template #summary>
          <div class="tool-trace" :class="`is-${entry.tool.status}`">
            <AppIcon :name="entry.icon" :size="17" />
            <div>
              <strong>{{ entry.label }}</strong>
              <span v-if="entry.detail">{{ entry.detail }}</span>
            </div>
          </div>
          <AppIcon name="chevron" :size="13" />
        </template>
        <div class="processing-live-body tool-detail">
          <div v-if="entry.payload">
            <span>{{ t("arguments") }}</span>
            <pre>{{ entry.payload }}</pre>
          </div>
          <div v-if="manualRevisionToolLabel(entry.tool)">
            {{ entry.label }}
          </div>
          <div v-else-if="entry.tool.resultSummary">
            <span>{{ t("result") }}</span>
            <WebSearchSources
              v-if="
                hasWebSources(entry.tool) && entry.tool.status === 'completed'
              "
              :summary="entry.tool.resultSummary"
            />
            <p v-else>{{ entry.tool.resultSummary }}</p>
          </div>
        </div>
      </ConversationDetails>
    </div>
  </ConversationDetails>
</template>

<style scoped>
.processing-status-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
</style>

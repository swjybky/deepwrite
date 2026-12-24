<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import { createScopedTranslator, t as translate } from "../i18n";
import { useConversationDisclosure } from "../composables/conversationDisclosureState";
import type { ChatMessage } from "../types/conversation";
import type { LongProposalCreations } from "../utils/longProposalChangePresentation";
import type { FileChangeRow } from "./conversationFileChanges";
import type { ApprovalCardItem } from "./conversationToolPresentation";
import {
  proposalStatusLabel,
  proposalVisualStatus
} from "./agentEditProposalPresentation";
import {
  contentProposalVisualStatus,
  longProposalStatusLabel,
  proposalTitle
} from "./longProposalPresentation";
import AgentEditProposalCard from "./AgentEditProposalCard.vue";
import AgentEditProposalDiff from "./AgentEditProposalDiff.vue";
import AppIcon from "./AppIcon.vue";
import ConversationDetails from "./ConversationDetails.vue";
import LongProposalReview from "./LongProposalReview.vue";
import PopupSelect from "./PopupSelect.vue";

const t = createScopedTranslator("components.conversationFileChanges");

const props = defineProps<{
  row: FileChangeRow;
  messageStatus: ChatMessage["status"];
  allowLiveEditReview: boolean;
  longWorkspaceIndex: LongWorkspaceIndexSnapshot | null;
  creations?: LongProposalCreations;
}>();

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

type EditWrite = Extract<ApprovalCardItem, { type: "edit-proposal" }>;

const bodyId = useId();
const open = useConversationDisclosure(() => `file-change:${props.row.key}`);
const current = computed(() => props.row.current);
const locateLabel = computed(() =>
  current.value.type === "edit-proposal" &&
  current.value.proposal.manualRevisionExperienceTarget
    ? translate("components.manualRevisions.viewExperience")
    : translate("components.agentEditProposalCard.goToTargetFile")
);
const showsEarlierWrite = computed(
  () => current.value.id !== props.row.writes.at(-1)?.id
);
const selectedHistoryId = ref<string>();
const historyOptions = computed(() => {
  const options = [];
  for (const [index, write] of props.row.writes.entries()) {
    if (write.type !== "edit-proposal" || write.id === current.value.id)
      continue;
    options.push({
      value: write.id,
      label: t("nth", { count: write.proposal.generation ?? index + 1 }),
      description: proposalStatusLabel(editView(write)),
      proposal: write.proposal
    });
  }
  return options.reverse();
});
const selectedHistory = computed(
  () =>
    historyOptions.value.find(
      (option) => option.value === selectedHistoryId.value
    ) ?? historyOptions.value[0]
);

// Open whatever newly needs the user; never close a row on its own, so a
// decision settling in place does not shift the rows below it.
watch(
  () => props.row.status === "action",
  (needsAction) => {
    if (needsAction) open.value = true;
  },
  { immediate: true }
);

function editView(write: EditWrite) {
  return {
    proposal: write.proposal,
    messageStatus: props.messageStatus,
    allowLiveEditReview: props.allowLiveEditReview,
    discardable: write.canDiscard,
    remoteDevice: write.remoteDevice
  };
}

function generation(write: EditWrite): number {
  return write.proposal.generation ?? props.row.writes.indexOf(write) + 1;
}

const title = computed(() =>
  current.value.type === "edit-proposal"
    ? current.value.proposal.title
    : proposalTitle(current.value.item, props.longWorkspaceIndex)
);

const detail = computed(() => {
  const write = current.value;
  if (write.type !== "edit-proposal") return "";
  if (write.remoteDevice) {
    return translate("components.conversationMessageItem.fromDevice", {
      device: write.remoteDevice
    });
  }
  const library = write.proposal.libraryTarget;
  if (!library) return "";
  const domain = translate(
    library.domain === "skill"
      ? "components.agentEditProposalCard.skillLibrary"
      : "components.agentEditProposalCard.materialLibrary"
  );
  const name = library.libraryTitle ?? "";
  return name ? `${domain} · ${name}` : domain;
});

const status = computed(() => {
  const write = current.value;
  return write.type === "edit-proposal"
    ? {
        label: proposalStatusLabel(editView(write)),
        visual: proposalVisualStatus(write.proposal)
      }
    : {
        label: longProposalStatusLabel(write.item),
        visual: contentProposalVisualStatus(write.item)
      };
});

const canLocate = computed(() => {
  const write = current.value;
  return write.type === "edit-proposal"
    ? write.proposal.status === "accepted" && !write.remoteDevice
    : write.item.status === "accepted";
});

function locate(): void {
  const write = current.value;
  if (write.type === "edit-proposal") {
    emit("locateEditProposal", {
      runId: write.proposal.runId,
      proposalId: write.proposal.id
    });
  } else {
    emit("locateLongProposal", write.item.event.id);
  }
}
</script>

<template>
  <section
    class="file-change-row"
    :class="{ 'is-open': open }"
    :data-file-change-key="row.key"
    :data-file-change-status="row.status"
  >
    <div class="file-change-row-header">
      <button
        class="file-change-row-toggle"
        type="button"
        :aria-expanded="open"
        :aria-controls="bodyId"
        @click="open = !open"
      >
        <AppIcon class="file-change-chevron" name="chevron" :size="13" />
        <span class="file-change-row-icon" aria-hidden="true">
          <AppIcon :name="row.kind === 'text' ? 'file' : 'wand'" :size="15" />
        </span>
        <span class="file-change-row-name">
          <strong>{{ title }}</strong>
          <small v-if="detail">{{ detail }}</small>
          <span v-if="row.creates" class="file-change-tag">{{
            t("create")
          }}</span>
          <span v-if="row.deletes" class="file-change-tag is-delete">{{
            t("delete")
          }}</span>
          <span v-if="row.writes.length > 1" class="file-change-tag">
            <template
              v-if="showsEarlierWrite && current.type === 'edit-proposal'"
            >
              {{ t("nth", { count: generation(current) }) }} ·
            </template>
            {{ t("writes", { count: row.writes.length }) }}
          </span>
        </span>
        <span
          v-if="row.additions !== undefined"
          class="file-change-stats"
          :aria-label="
            translate(
              'components.agentEditProposalCard.valueLinesAddedValueLinesRemoved',
              { arg0: row.additions, arg1: row.deletions ?? 0 }
            )
          "
        >
          <span class="is-addition">+{{ row.additions }}</span>
          <span class="is-deletion">−{{ row.deletions ?? 0 }}</span>
        </span>
        <span class="edit-proposal-status" :class="`is-${status.visual}`">
          {{ status.label }}
        </span>
      </button>
      <button
        v-if="canLocate"
        class="file-change-locate"
        type="button"
        :title="locateLabel"
        :aria-label="locateLabel"
        @click="locate"
      >
        <AppIcon name="external" :size="14" />
      </button>
    </div>

    <div v-if="open" :id="bodyId" class="file-change-row-body">
      <AgentEditProposalCard
        v-if="current.type === 'edit-proposal'"
        :key="current.id"
        variant="row"
        :proposal="current.proposal"
        :message-status="messageStatus"
        :allow-live-edit-review="allowLiveEditReview"
        :discardable="current.canDiscard"
        :remote-device="current.remoteDevice"
        :creations="creations ?? []"
        @review="emit('reviewEdit', $event)"
        @locate="emit('locateEditProposal', $event)"
        @discard="emit('discardEditProposal', $event)"
      />
      <LongProposalReview
        v-else
        embedded
        conversation-card
        row-body
        :items="[current.item]"
        :workspace-index="longWorkspaceIndex"
        @approve="emit('approveLongProposal', $event)"
        @reject="emit('rejectLongProposal', $event)"
        @retry-preview="emit('retryLongProposalPreview', $event)"
        @locate="emit('locateLongProposal', $event)"
      />
      <ConversationDetails
        v-if="row.writes.length > 1"
        :detail-id="`file-change-history:${row.key}`"
        class="file-change-history"
      >
        <template #summary>
          <AppIcon name="chevron" :size="12" />
          <span>{{
            t(showsEarlierWrite ? "otherWrites" : "earlier", {
              count: row.writes.length - 1
            })
          }}</span>
        </template>
        <section v-if="selectedHistory" class="file-change-history-item">
          <header>
            <PopupSelect
              v-if="historyOptions.length > 1"
              :model-value="selectedHistory.value"
              :options="historyOptions"
              :accessible-label="t('selectWrite')"
              variant="compact"
              size="small"
              @update:model-value="selectedHistoryId = String($event)"
            />
            <span v-else>{{ selectedHistory.label }}</span>
            <span
              class="edit-proposal-status"
              :class="`is-${proposalVisualStatus(selectedHistory.proposal)}`"
            >
              {{ selectedHistory.description }}
            </span>
            <span class="file-change-stats">
              <span class="is-addition"
                >+{{ selectedHistory.proposal.additions }}</span
              >
              <span class="is-deletion"
                >−{{ selectedHistory.proposal.deletions }}</span
              >
            </span>
          </header>
          <AgentEditProposalDiff
            :key="selectedHistory.value"
            :proposal="selectedHistory.proposal"
            inline
          />
        </section>
      </ConversationDetails>
    </div>
  </section>
</template>

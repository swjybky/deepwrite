import { storeToRefs } from "pinia";
import { computed, nextTick, onScopeDispose, ref, type Ref } from "vue";
import type {
  CreateMysteryBookInput,
  MysteryBookSummary,
  MysteryStageId,
  SystemEventEnvelope
} from "@deepwrite/contracts";
import type { BookAgentTeamChoice } from "../components/WorkspaceDialogLayer.types";
import type { ExternalControlBridgePorts } from "../extras/external-control/useExternalControlBridge";
import { externalTeamAvailable } from "../extras/external-control/team-availability";
import { formatError } from "../i18n/errors";
import type { useSettingsStore } from "../stores/settingsStore";
import {
  mysteryBookResourceId,
  mysteryDocumentResourceId,
  mysteryStageResourceId,
  mysteryConversationKey,
  useMysteryWorkspaceStore
} from "../stores/mysteryWorkspaceStore";
import { mysteryWorkspaceNavigation } from "../stores/mysteryWorkspaceNavigation";
import {
  clipWriteApprovalTitle,
  registerWriteApprovalSource
} from "./agent-conversation/write-approval";
import type { AgentConversationController } from "./useAgentConversation";
import { deepwriteApi } from "../api/deepwrite";

export interface MysteryShellBridgeOptions {
  createBookDialogOpen: Ref<boolean>;
  selectedResourceId: Ref<string>;
  deactivateLongBook?: () => void;
  saveLongEditor?: () => Promise<boolean>;
  showConversation(): void;
  fallbackResourceId(): string;
  conversationForKey(key: string, scope: string): AgentConversationController;
  findConversation(key: string): AgentConversationController | undefined;
  loadLongBooks(options?: { notify?: boolean }): Promise<unknown>;
  notifications: {
    error(message: string): void;
  };
}

export function useMysteryShellBridge(options: MysteryShellBridgeOptions) {
  const store = useMysteryWorkspaceStore();
  const {
    books,
    diagnostics,
    activeBookId,
    activeBook,
    activeWorkspaceIndex,
    selectedTarget,
    overviewStage,
    openLoading
  } = storeToRefs(store);
  const selectedDocumentId = computed(() =>
    activeBookId.value
      ? mysteryDocumentResourceId(activeBookId.value, selectedTarget.value)
      : null
  );
  const selectedMysteryResourceId = computed(() => {
    const bookId = activeBookId.value;
    return bookId && overviewStage.value
      ? mysteryStageResourceId(bookId, overviewStage.value)
      : selectedDocumentId.value;
  });
  const mutationPending = ref(false);
  onScopeDispose(
    registerWriteApprovalSource((request, automatic) => {
      const toolCallIds = new Set(request.writeApproval.toolCallIds);
      return Object.values(store.proposalsByBookId)
        .flat()
        .filter(
          (item) =>
            item.sessionId === request.sessionId &&
            item.runId === request.runId &&
            toolCallIds.has(item.toolCallId)
        )
        .map((item) => ({
          key: `mystery:${item.id}`,
          state:
            item.status === "accepted"
              ? "saved"
              : item.status === "rejected"
                ? "rejected"
                : automatic && item.errorMessage
                  ? "failed"
                  : "waiting",
          result: {
            title: clipWriteApprovalTitle(item.summary),
            toolCallIds: [item.toolCallId]
          }
        }));
    })
  );

  const activeConversation = computed<AgentConversationController | null>(() =>
    activeBookId.value
      ? options.conversationForKey(
          mysteryConversationKey(activeBookId.value),
          `mystery:${activeBookId.value}`
        )
      : null
  );

  const sendReady = computed(() =>
    Boolean(
      activeBook.value &&
      activeWorkspaceIndex.value &&
      !openLoading.value &&
      mysteryWorkspaceNavigation.value?.bookId() === activeBook.value.id &&
      !mysteryWorkspaceNavigation.value.busy()
    )
  );

  async function createMysteryBook(
    input: CreateMysteryBookInput & BookAgentTeamChoice
  ): Promise<void> {
    if (mutationPending.value) return;
    const { linkedAgentTeamIds, ...bookInput } = input;
    mutationPending.value = true;
    try {
      if (
        mysteryWorkspaceNavigation.value &&
        !(await mysteryWorkspaceNavigation.value.save())
      )
        return;
      if (options.saveLongEditor && !(await options.saveLongEditor())) return;
      const summary = await store.createBook(bookInput, linkedAgentTeamIds);
      if (!summary) return;
      options.deactivateLongBook?.();
      options.createBookDialogOpen.value = false;
      if (options.selectedResourceId.value !== selectedDocumentId.value)
        options.selectedResourceId.value = mysteryBookResourceId(summary.id);
      options.showConversation();
    } catch (error: unknown) {
      options.notifications.error(formatError(error, "Create mystery failed"));
    } finally {
      mutationPending.value = false;
    }
  }

  function onMysteryBookRemoved(): void {
    store.deactivateBook();
    options.selectedResourceId.value = options.fallbackResourceId();
    options.showConversation();
  }

  function loadAllBooks(notify = false): Promise<unknown> {
    return Promise.all([
      options.loadLongBooks(notify ? undefined : { notify: false }),
      store.loadBooks()
    ]);
  }

  function newMysteryConversation(): void {
    activeConversation.value?.newConversation();
  }

  async function handleMysteryProposalEvent(
    event: Extract<SystemEventEnvelope, { type: "mystery.mutation_proposal" }>
  ): Promise<void> {
    const { bookId, sessionId, runId } = event.payload;
    const conversation = options.findConversation(
      mysteryConversationKey(bookId)
    );
    if (!conversation) return;
    const approvalMode = conversation.approvalModeForRun(sessionId, runId);
    if (!approvalMode && !conversation.acceptsRunEvent(sessionId, runId))
      return;
    const port = mysteryWorkspaceNavigation.value;
    if (
      approvalMode === "auto-approve" &&
      port?.bookId() === bookId &&
      port.acceptProposal
    ) {
      const proposalId =
        sessionId + ":" + runId + ":" + event.payload.toolCallId;
      if (
        store.proposalsByBookId[bookId]?.some((item) => item.id === proposalId)
      )
        return;
      await store.handleProposalEvent(event.payload, false);
      await port.acceptProposal(proposalId);
      return;
    }
    await store.handleProposalEvent(
      event.payload,
      approvalMode === "auto-approve"
    );
  }

  /** Saves what the run still has waiting, oldest first. */
  async function adoptAutomaticApproval(run: {
    sessionId: string;
    runId: string;
  }): Promise<void> {
    const waiting = Object.values(store.proposalsByBookId)
      .flat()
      .filter(
        (item) =>
          item.sessionId === run.sessionId &&
          item.runId === run.runId &&
          item.status === "pending" &&
          !item.errorMessage
      )
      .reverse();
    for (const { bookId, id } of waiting) {
      const port = mysteryWorkspaceNavigation.value;
      try {
        if (port?.bookId() === bookId && port.acceptProposal)
          await port.acceptProposal(id);
        else await store.applyProposal(bookId, id);
      } catch (error: unknown) {
        // The card keeps the error; the remaining cards are still saved.
        options.notifications.error(formatError(error, "Apply failed"));
      }
    }
  }

  async function sendExternalMysteryMessage(): Promise<void> {
    const port = mysteryWorkspaceNavigation.value;
    if (port && port.bookId() === activeBookId.value) await port.send();
  }

  function externalControlPorts(ports: {
    open: ExternalControlBridgePorts["open"];
    settingsStore: ReturnType<typeof useSettingsStore>;
    isLong: () => boolean;
    isMystery: () => boolean;
    activeLongConversation: () => AgentConversationController | null;
    activeShortConversation: () => AgentConversationController;
    activeLongAgentId: () => string | undefined;
    longContextReady: () => boolean;
    sendLong: () => Promise<void>;
    sendShort: () => Promise<void>;
    conversationsRestored: ExternalControlBridgePorts["conversationsRestored"];
    longEditorHasUnsavedChanges: ExternalControlBridgePorts["longEditorHasUnsavedChanges"];
  }): ExternalControlBridgePorts {
    return {
      api: () => deepwriteApi(),
      open: ports.open,
      conversation: () =>
        ports.isLong()
          ? ports.activeLongConversation()
          : ports.isMystery()
            ? activeConversation.value
            : ports.activeShortConversation(),
      conversationsRestored: ports.conversationsRestored,
      teamAvailable: (target) =>
        externalTeamAvailable(
          ports.settingsStore,
          target,
          ports.activeLongAgentId()
        ),
      sendReady: () =>
        ports.isLong()
          ? ports.longContextReady()
          : ports.isMystery()
            ? sendReady.value
            : true,
      send: () =>
        ports.isLong()
          ? ports.sendLong()
          : ports.isMystery()
            ? sendExternalMysteryMessage()
            : ports.sendShort(),
      longEditorHasUnsavedChanges: ports.longEditorHasUnsavedChanges
    };
  }

  return {
    adoptAutomaticApproval,
    books,
    diagnostics,
    activeBookId,
    activeBook,
    activeWorkspaceIndex,
    openLoading,
    mutationPending,
    activeConversation,
    sendReady,
    async handleDocumentSaved(bookId: string, summary?: MysteryBookSummary) {
      if (summary) store.upsertSummary(summary);
      if (store.activeBookId === bookId) {
        await store.refreshActiveBook(bookId);
      }
    },
    externalControlPorts,
    treePorts: {
      mysteryBooks: books,
      mysteryDiagnostics: diagnostics,
      activeMysteryBookId: activeBookId,
      activeMysteryWorkspaceIndex: activeWorkspaceIndex,
      selectedMysteryResourceId: selectedMysteryResourceId
    },
    navigationPort: {
      activeBookId,
      openBook: (bookId: string, current: () => boolean) =>
        store.openBook(bookId, current),
      selectStage(stage: MysteryStageId) {
        overviewStage.value = stage;
      },
      async selectTarget(
        target: import("@deepwrite/contracts").MysteryDocumentTarget
      ) {
        await nextTick();
        const port = mysteryWorkspaceNavigation.value;
        return port?.bookId() === activeBookId.value
          ? port.selectTarget(target)
          : false;
      },
      saveActiveEditorBeforeLeaving: () =>
        mysteryWorkspaceNavigation.value?.save() ?? Promise.resolve(true),
      deactivateActiveBook: () => store.deactivateBook()
    },
    featureHostActions: {
      newMysteryConversation,
      resolveConversation: options.conversationForKey,
      onMysteryBookRemoved
    },
    loadBooks: () => store.loadBooks(),
    loadAllBooks,
    openBook: (bookId: string) => store.openBook(bookId),
    deactivateBook: () => store.deactivateBook(),
    createMysteryBook,
    onMysteryBookRemoved,
    newMysteryConversation,
    handleMysteryProposalEvent,
    sendExternalMysteryMessage
  };
}

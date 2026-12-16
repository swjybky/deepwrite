import { wm } from "../i18n/weMedia";
import { builtinAgentLabel } from "../i18n/builtinLabels";
import { academicTreeT } from "../components/academic/academicTreeLabels";
import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { useSettingsStore } from "../stores/settingsStore";
import {
  creationSkillReferences,
  creationMaterialReferences
} from "../utils/shortLibraryReferences";
import { createConversationHistorySelection } from "./conversationHistorySelection";
import { withoutMaterialBindings } from "../utils/library-attachments/sending";
import {
  ATTACHED_CONTEXT_MAX_ITEMS,
  resolveScriptWorkspaceAgentIdForStage,
  resolveShortWorkspaceAgentIdForStage,
  type AcademicAgentId,
  type Book,
  type AgentTeamRunMode,
  type CatalogIndexSnapshot,
  type CatalogSnapshot,
  type GeneralPermissionMode,
  type LibraryAgentDomain,
  type LibraryAgentSettings,
  type ThinkingLevel,
  type UserPromptAttachment,
  type WorkspaceAgentId,
  type WorkspaceAgentSettings
} from "@deepwrite/contracts";
import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import type {
  AgentConversationController,
  AgentRunSettings
} from "./useAgentConversation";
import type {
  ComposerReferenceOption,
  ConversationMessageRewriteRequest,
  EditorTextReference
} from "../types/conversation";
import type { WorkspaceDocument } from "../types/workspace";
import {
  agentConversationKeyForDocument,
  agentRunScopeForDocument
} from "../utils/agentRunPreferences";
import { buildLibraryAgentWorkspaceContext } from "../utils/libraryAgentContext";
import { buildLibraryAgentSkillAttachments } from "../utils/libraryAgentSkillAttachments";
import { buildLibraryAttachments } from "../utils/libraryAttachments";
import { createConversationHistoryRewriteDispatcher } from "./agent-conversation/history-rewrite-dispatcher";
import { deepwriteApi } from "../api/deepwrite";

const t = createScopedTranslator("workspace");

function composerStageLabel(
  descriptor: ShortConversationDocumentDescriptor
): string {
  if (descriptor.workspaceType === "wemedia") return descriptor.title;
  if (descriptor.workspaceType === "academic") {
    if (descriptor.academicZone === "foundation")
      return academicTreeT("zoneFoundation");
    if (descriptor.academicZone === "framework")
      return academicTreeT("zoneFramework");
    if (descriptor.academicZone === "manuscript")
      return academicTreeT("zoneManuscript");
    return academicTreeT("academicWork");
  }
  if (descriptor.stageId === "character_design")
    return t("catalogWorkspace.characterConcepts");
  if (descriptor.stageId === "draft") return t("catalogWorkspace.manuscript");
  if (descriptor.stageId) return t("catalogWorkspace.plot");
  if (descriptor.domain === "skill") return t("catalogWorkspace.skillLibrary");
  if (descriptor.domain === "material")
    return t("catalogWorkspace.materialLibrary");
  return t("shortConversationCoordinator.noStageSelected");
}

interface ShortConversationNotifications {
  info(message: string): void;
  warning(message: string): void;
  error(message: string): void;
}

interface ShortConversationQueuedEdit {
  conversation: AgentConversationController;
  sessionId: string;
}

interface ShortConversationDocumentDescriptor {
  id: string;
  domain: WorkspaceDocument["domain"];
  title: string;
  pathRoot: string;
  workspaceTitle?: string;
  workspaceType?: WorkspaceDocument["workspaceType"];
  workspaceId?: string;
  stageId?: string;
  academicZone?: WorkspaceDocument["academicZone"];
  shortAgentId?: WorkspaceAgentId;
  libraryId?: string;
  catalogEntryId?: string;
}

interface ShortConversationSendTarget {
  requestId: number;
  conversation: AgentConversationController;
  conversationKey: string;
  sessionId: string;
  selectedResourceId: string;
  activeCreationResourceId: string;
  documentId: string;
  workspaceId?: string;
  stageId?: string;
  draft: string;
}

export interface ShortConversationCoordinatorOptions {
  runtime: {
    conversationForKey(
      key: string,
      scope?: string
    ): AgentConversationController;
    synchronizeSessionModelSelection(source: AgentConversationController): void;
    synchronizeRunPreferences(
      scope: string,
      source: AgentConversationController
    ): void;
  };
  resource: {
    selectedResourceId: Ref<string>;
    activeCreationResourceId: Ref<string>;
    activeAgentDocument: Readonly<Ref<WorkspaceDocument>>;
    activePromptDocument: Readonly<Ref<WorkspaceDocument>>;
    liveWorkspaceDocuments: Readonly<Ref<WorkspaceDocument[]>>;
    snapshotLiveWorkspaceDocuments?: () => WorkspaceDocument[];
    pendingEditorReferences: Readonly<Ref<EditorTextReference[]>>;
    leftCollapsed: Readonly<Ref<boolean>>;
    rightCollapsed: Readonly<Ref<boolean>>;
    clearEditorSelectionReferences(): void;
    flushBookDrafts?(id: string): Promise<boolean>;
    contextDocuments(): WorkspaceDocument[];
    ensureDocumentsLoaded(
      documents: readonly WorkspaceDocument[]
    ): Promise<boolean>;
    hydratedCatalogSnapshot(): CatalogSnapshot | null;
  };
  catalog: {
    snapshot: Readonly<Ref<CatalogIndexSnapshot | null>>;
    findBook(workspaceId: string): Book | undefined;
  };
  profiles: {
    workspaceAgents: Readonly<Ref<WorkspaceAgentSettings[]>>;
    libraryAgents: Readonly<Ref<LibraryAgentSettings>>;
  };
  edits: {
    acceptingDocumentIds: Readonly<Ref<Set<string>>>;
    acceptingWorkspaceIds: Readonly<Ref<Set<string>>>;
    hasQueued(): boolean;
    schedule(predicate: (queued: ShortConversationQueuedEdit) => boolean): void;
    resumeRecovered(
      conversations: readonly AgentConversationController[]
    ): void;
  };
  settings: {
    permissionMode(): GeneralPermissionMode;
    updatePermissionMode(mode: GeneralPermissionMode): void;
  };
  runtimeAvailable(): boolean;
  showConversation(): void;
  notifications: ShortConversationNotifications;
}

function descriptorFor(
  document: WorkspaceDocument
): ShortConversationDocumentDescriptor {
  return {
    id: document.id,
    domain: document.domain,
    title: document.title,
    pathRoot: document.path[0] ?? "",
    ...(document.workspaceTitle
      ? { workspaceTitle: document.workspaceTitle }
      : {}),
    ...(document.workspaceType
      ? { workspaceType: document.workspaceType }
      : {}),
    ...(document.workspaceId ? { workspaceId: document.workspaceId } : {}),
    ...(document.stageId ? { stageId: document.stageId } : {}),
    ...(document.academicZone ? { academicZone: document.academicZone } : {}),
    ...(document.shortAgentId ? { shortAgentId: document.shortAgentId } : {}),
    ...(document.libraryId ? { libraryId: document.libraryId } : {}),
    ...(document.catalogEntryId
      ? { catalogEntryId: document.catalogEntryId }
      : {})
  };
}

function descriptorSignature(
  descriptor: ShortConversationDocumentDescriptor
): string {
  return [
    descriptor.id,
    descriptor.domain,
    descriptor.title,
    descriptor.pathRoot,
    descriptor.workspaceTitle ?? "",
    descriptor.workspaceType ?? "",
    descriptor.workspaceId ?? "",
    descriptor.stageId ?? "",
    descriptor.academicZone ?? "",
    descriptor.shortAgentId ?? "",
    descriptor.libraryId ?? "",
    descriptor.catalogEntryId ?? ""
  ].join("\u0000");
}

function stableDocumentDescriptor(
  source: Readonly<Ref<WorkspaceDocument>>
): ComputedRef<ShortConversationDocumentDescriptor> {
  let previous: ShortConversationDocumentDescriptor | undefined;
  let previousSignature = "";
  return computed(() => {
    const next = descriptorFor(source.value);
    const signature = descriptorSignature(next);
    if (previous && signature === previousSignature) return previous;
    previous = next;
    previousSignature = signature;
    return next;
  });
}

function catalogDocumentId(
  domain: "material" | "skill",
  libraryId: string,
  entryId: string
): string {
  return ["catalog", `${domain}-entry`, libraryId, entryId]
    .map((part) => encodeURIComponent(part))
    .join(":");
}

function libraryEntryReferences(
  snapshot: CatalogIndexSnapshot | null,
  descriptor: ShortConversationDocumentDescriptor,
  domain: LibraryAgentDomain | undefined
): ComposerReferenceOption[] {
  if (!snapshot || !domain || !descriptor.libraryId) return [];
  const libraries =
    domain === "material" ? snapshot.materials : snapshot.skills;
  const groups =
    domain === "material" ? snapshot.materialGroups : snapshot.skillGroups;
  const current = libraries.find(({ id }) => id === descriptor.libraryId);
  if (!current) return [];
  const group = groups.find((candidate) =>
    candidate.memberIds.includes(current.id)
  );
  const memberIds = group
    ? [
        current.id,
        ...group.memberIds.filter(
          (id): id is string => Boolean(id) && id !== current.id
        )
      ]
    : [current.id];
  const references: ComposerReferenceOption[] = [];
  for (const libraryId of memberIds) {
    const library = libraries.find(({ id }) => id === libraryId);
    if (!library) continue;
    for (const entry of library.entries) {
      if (library.id === current.id && entry.id === descriptor.catalogEntryId) {
        continue;
      }
      references.push({
        id: catalogDocumentId(domain, library.id, entry.id),
        label: entry.title,
        detail:
          library.id === current.id
            ? group
              ? t("shortConversationCoordinator.currentLibrary", {
                  value:
                    domain === "skill"
                      ? t("catalogWorkspace.skill")
                      : t("catalogWorkspace.material"),
                  title: group.title
                })
              : t("shortConversationCoordinator.currentLibrary2", {
                  value:
                    domain === "skill"
                      ? t("catalogWorkspace.skill")
                      : t("catalogWorkspace.material")
                })
            : t("shortConversationCoordinator.group", {
                title: library.title
              })
      });
    }
  }
  return references;
}

/** Owns short/script conversation presentation and command preflight. */
export function useShortConversationCoordinator(
  options: ShortConversationCoordinatorOptions
) {
  const settingsStore = useSettingsStore();
  const sendPreflightPending = ref(false);
  const activeDescriptor = stableDocumentDescriptor(
    options.resource.activeAgentDocument
  );
  const activeConversationKey = computed(() =>
    agentConversationKeyForDocument(options.resource.activeAgentDocument.value)
  );
  const activeConversationScope = computed(() =>
    agentRunScopeForDocument(options.resource.activeAgentDocument.value)
  );
  const activeConversation = computed(() =>
    options.runtime.conversationForKey(
      activeConversationKey.value,
      activeConversationScope.value
    )
  );
  const resendMessage = createConversationHistoryRewriteDispatcher({
    conversation: () => activeConversation.value,
    dispatch: (request) => sendMessage([], request)
  });
  const activeAgentId = computed<
    WorkspaceAgentId | AcademicAgentId | "wemedia" | undefined
  >(() => {
    const descriptor = activeDescriptor.value;
    if (descriptor.workspaceType === "wemedia") return "wemedia";
    if (descriptor.workspaceType === "academic") {
      return "academic";
    }
    if (!descriptor.stageId) return undefined;
    if (descriptor.workspaceType === "short") {
      return (
        descriptor.shortAgentId ??
        resolveShortWorkspaceAgentIdForStage(descriptor.stageId)
      );
    }
    if (descriptor.workspaceType === "script") {
      return (
        descriptor.shortAgentId ??
        resolveScriptWorkspaceAgentIdForStage(descriptor.stageId)
      );
    }
    return undefined;
  });
  const activeLibraryDomain = computed<LibraryAgentDomain | undefined>(() => {
    const domain = activeDescriptor.value.domain;
    return domain === "material" || domain === "skill" ? domain : undefined;
  });
  const activeShortAgentProfile = computed(() => {
    const descriptor = activeDescriptor.value;
    const agentId = activeAgentId.value;
    return agentId &&
      descriptor.workspaceType !== "wemedia" &&
      descriptor.workspaceType !== "academic"
      ? options.profiles.workspaceAgents.value
          .find(
            ({ workspaceType }) => workspaceType === descriptor.workspaceType
          )
          ?.agents.find(({ id }) => id === agentId)
      : undefined;
  });
  const activeAcademicAgentProfile = computed(() =>
    activeDescriptor.value.workspaceType === "wemedia"
      ? settingsStore.wemediaAgentSettings.agents[0]
      : activeDescriptor.value.workspaceType === "academic"
        ? settingsStore.academicAgentSettings.agents[0]
        : undefined
  );
  const activeLibraryAgentProfile = computed(() => {
    const domain = activeLibraryDomain.value;
    return domain
      ? options.profiles.libraryAgents.value.agents.find(
          (agent) => agent.domain === domain
        )
      : undefined;
  });
  const availableSkillReferences = computed<ComposerReferenceOption[]>(() => {
    if (activeLibraryDomain.value) {
      return (activeLibraryAgentProfile.value?.readAccess.skills ?? [])
        .slice(0, ATTACHED_CONTEXT_MAX_ITEMS)
        .map((skill) => ({
          id: `library-agent-skill:${skill.id}`,
          label: skill.name,
          detail: t("shortConversationCoordinator.methodsLoadedOnDemand")
        }));
    }
    const workspaceId = activeDescriptor.value.workspaceId;
    return creationSkillReferences(
      options.catalog.snapshot.value,
      workspaceId ? options.catalog.findBook(workspaceId) : undefined
    );
  });
  const availableMaterialReferences = computed<ComposerReferenceOption[]>(
    () => {
      if (activeLibraryDomain.value) {
        return libraryEntryReferences(
          options.catalog.snapshot.value,
          activeDescriptor.value,
          activeLibraryDomain.value
        );
      }
      const workspaceId = activeDescriptor.value.workspaceId;
      return creationMaterialReferences(
        options.catalog.snapshot.value,
        workspaceId ? options.catalog.findBook(workspaceId) : undefined
      );
    }
  );
  const conversationContext = computed(() => {
    const descriptor = activeDescriptor.value;
    const agentId = activeAgentId.value;
    return {
      runtimeAvailable: options.runtimeAvailable(),
      allowLiveEditReview: true,
      contextTitle: descriptor.title,
      bookTitle:
        descriptor.workspaceTitle ||
        descriptor.pathRoot ||
        t("shortConversationCoordinator.noResourceSelected"),
      stageLabel: composerStageLabel(descriptor),
      agentLabel: activeAcademicAgentProfile.value
        ? builtinAgentLabel(
            activeAcademicAgentProfile.value.workspaceType,
            activeAcademicAgentProfile.value.label
          )
        : activeShortAgentProfile.value
          ? builtinAgentLabel(
              descriptor.workspaceType === "script" ? "script" : "short",
              activeShortAgentProfile.value.label
            )
          : activeLibraryDomain.value
            ? builtinAgentLabel(
                activeLibraryDomain.value,
                activeLibraryAgentProfile.value?.label
              )
            : t("agentActivityDescriptors.agentConversation"),
      agentId,
      agentWorkspaceType:
        descriptor.workspaceType === "wemedia"
          ? ("wemedia" as const)
          : descriptor.workspaceType === "academic"
            ? ("academic" as const)
            : descriptor.workspaceType === "script"
              ? ("script" as const)
              : ("short" as const),
      agentBookId: descriptor.workspaceId,
      libraryDomain: activeLibraryDomain.value,
      librarySkills: activeLibraryAgentProfile.value?.readAccess.skills.map(
        (skill) => ({
          name: skill.name
        })
      ),
      welcomeShortcuts:
        activeAcademicAgentProfile.value?.welcomeShortcuts ??
        activeShortAgentProfile.value?.welcomeShortcuts,
      availableSkills: availableSkillReferences.value,
      availableMaterials: availableMaterialReferences.value,
      editorReferences: options.resource.pendingEditorReferences.value,
      leftCollapsed: options.resource.leftCollapsed.value,
      rightCollapsed: options.resource.rightCollapsed.value,
      canRewriteHistory:
        activeConversation.value.canRewriteHistory.value &&
        !sendPreflightPending.value &&
        options.edits.acceptingDocumentIds.value.size === 0 &&
        options.edits.acceptingWorkspaceIds.value.size === 0 &&
        !options.edits.hasQueued(),
      submitEditedMessage: resendMessage
    };
  });

  let disposed = false;
  let sendRequestId = 0;
  let activeSend: Promise<void> | null = null;
  let activeSendConversation: AgentConversationController | null = null;

  function invalidateSendTarget(): void {
    sendRequestId += 1;
  }

  const stopResourceInvalidation = watch(
    [
      options.resource.selectedResourceId,
      options.resource.activeCreationResourceId
    ],
    invalidateSendTarget,
    { flush: "sync" }
  );

  const stopConversationError = watch(
    () => activeConversation.value.conversationError.value,
    (message) => {
      if (!disposed && message) options.notifications.error(message);
    }
  );

  const stopWebSearchSync = watch(
    () => activeConversation.value.webSearchEnabled.value,
    () => {
      if (disposed) return;
      const conversation = activeConversation.value;
      options.runtime.synchronizeSessionModelSelection(conversation);
      synchronizeActiveRunPreferences(conversation);
    },
    { flush: "sync" }
  );

  // Queued follow-ups leave through the ordinary send path of the conversation
  // on screen; one in the background waits until it is shown again.
  const stopFollowUpDispatch = watch(
    activeConversation,
    (conversation, previous) => {
      if (previous && previous !== conversation)
        previous.followUps.setDispatcher(null);
      conversation.followUps.setDispatcher((attachments) =>
        sendMessage(attachments)
      );
    },
    { immediate: true, flush: "sync" }
  );

  function captureSendTarget(): ShortConversationSendTarget {
    const conversation = activeConversation.value;
    const document = options.resource.activeAgentDocument.value;
    return {
      requestId: ++sendRequestId,
      conversation,
      conversationKey: activeConversationKey.value,
      sessionId: conversation.sessionId.value,
      selectedResourceId: options.resource.selectedResourceId.value,
      activeCreationResourceId: options.resource.activeCreationResourceId.value,
      documentId: document.id,
      ...(document.workspaceId ? { workspaceId: document.workspaceId } : {}),
      ...(document.stageId ? { stageId: document.stageId } : {}),
      draft: conversation.draft.value
    };
  }

  function sendTargetIsCurrent(
    target: ShortConversationSendTarget,
    options_: { includeDraft?: boolean } = {}
  ): boolean {
    if (disposed || target.requestId !== sendRequestId) return false;
    const document = options.resource.activeAgentDocument.value;
    return (
      activeConversation.value === target.conversation &&
      activeConversationKey.value === target.conversationKey &&
      target.conversation.sessionId.value === target.sessionId &&
      options.resource.selectedResourceId.value === target.selectedResourceId &&
      options.resource.activeCreationResourceId.value ===
        target.activeCreationResourceId &&
      document.id === target.documentId &&
      document.workspaceId === target.workspaceId &&
      document.stageId === target.stageId &&
      (options_.includeDraft === false ||
        target.conversation.followUps.dispatching.value ||
        target.conversation.draft.value === target.draft)
    );
  }

  function notifyCanceledSend(): void {
    if (disposed) return;
    options.notifications.info(
      t(
        "shortConversationCoordinator.theCurrentResourceConversationOrInputChangedSendingWas"
      )
    );
  }

  function updateDraft(value: string): void {
    activeConversation.value.draft.value = value;
  }

  function newConversation(): void {
    invalidateSendTarget();
    const conversation = activeConversation.value;
    if (conversation.isBusy.value) {
      options.notifications.warning(
        t(
          "shortConversationCoordinator.stopTheCurrentResponseBeforeStartingANewConversation"
        )
      );
      return;
    }
    if (
      options.edits.acceptingDocumentIds.value.size > 0 ||
      options.edits.acceptingWorkspaceIds.value.size > 0 ||
      options.edits.hasQueued()
    ) {
      options.notifications.info(
        t(
          "shortConversationCoordinator.waitForAgentEditsToFinishSavingBeforeStarting"
        )
      );
      return;
    }
    options.showConversation();
    conversation.newConversation();
    options.resource.clearEditorSelectionReferences();
  }

  const selectConversation = createConversationHistorySelection({
    prepare() {
      invalidateSendTarget();
      if (
        options.edits.acceptingDocumentIds.value.size > 0 ||
        options.edits.acceptingWorkspaceIds.value.size > 0 ||
        options.edits.hasQueued()
      ) {
        options.notifications.info(
          t(
            "shortConversationCoordinator.waitForAgentEditsToFinishSavingBeforeSwitching"
          )
        );
        return false;
      }
      return !disposed;
    },
    current: () => activeConversation.value,
    warning: (message) => options.notifications.warning(message),
    busyMessage: t(
      "shortConversationCoordinator.stopTheCurrentResponseBeforeSwitchingConversations"
    ),
    unavailableMessage: t(
      "shortConversationCoordinator.thisConversationIsUnavailableReopenTheHistoryList"
    ),
    selected(conversation) {
      options.resource.clearEditorSelectionReferences();
      queueMicrotask(() => {
        if (!disposed) options.edits.resumeRecovered([conversation]);
      });
    }
  });

  function useSuggestion(value: string): void {
    activeConversation.value.useSuggestion(value);
  }

  function sendMessage(
    promptAttachments: UserPromptAttachment[] = [],
    rewriteRequest?: ConversationMessageRewriteRequest
  ): Promise<void> {
    if (disposed) return Promise.resolve();
    if (activeSend) {
      options.notifications.info(
        t(
          "shortConversationCoordinator.thePreviousMessageIsStillBeingPreparedPleaseWait"
        )
      );
      return Promise.resolve();
    }
    if (
      rewriteRequest &&
      (!activeConversation.value.canRewriteHistory.value ||
        options.edits.acceptingDocumentIds.value.size > 0 ||
        options.edits.acceptingWorkspaceIds.value.size > 0 ||
        options.edits.hasQueued())
    ) {
      options.notifications.info(
        t(
          "shortConversationCoordinator.waitForTheCurrentResponseApprovalsAndEditsTo"
        )
      );
      return Promise.resolve();
    }
    const target = captureSendTarget();
    sendPreflightPending.value = true;
    const operation = (async () => {
      try {
        if (
          options.resource.activeAgentDocument.value.workspaceType ===
            "academic" &&
          !settingsStore.academicAgentLoaded &&
          deepwriteApi()
        ) {
          await settingsStore
            .ensureAcademicAgentsLoaded(() =>
              deepwriteApi()!.academicAgents.list()
            )
            .catch(() => undefined);
        }
        const doc = options.resource.activeAgentDocument.value;
        if (doc.workspaceType === "wemedia" && doc.workspaceId) {
          const api = deepwriteApi();
          if (api && !settingsStore.wemediaAgentLoaded)
            await settingsStore.ensureWeMediaAgentsLoaded(() =>
              api.wemediaAgents.list()
            );
          if (
            options.resource.flushBookDrafts &&
            !(await options.resource.flushBookDrafts(doc.workspaceId))
          ) {
            options.notifications.warning(wm("conflict"));
            return;
          }
          if (!sendTargetIsCurrent(target)) {
            notifyCanceledSend();
            return;
          }
        }
        const readAccess = activeShortAgentProfile.value?.readAccess;
        const contextDocuments = options.resource.contextDocuments();
        const contextReady = await options.resource.ensureDocumentsLoaded(
          options.resource.activeAgentDocument.value.domain === "creation"
            ? contextDocuments.filter((document) => document.domain === "skill")
            : contextDocuments
        );
        if (!sendTargetIsCurrent(target)) {
          notifyCanceledSend();
          return;
        }
        if (!contextReady) return;

        const contextSnapshot = options.resource.hydratedCatalogSnapshot();
        const liveDocuments =
          options.resource.snapshotLiveWorkspaceDocuments?.() ??
          options.resource.liveWorkspaceDocuments.value;
        const agentDocument = options.resource.activeAgentDocument.value;
        const workspaceId =
          options.resource.activePromptDocument.value.workspaceId;
        const workspaceBook = workspaceId
          ? options.catalog.findBook(workspaceId)
          : undefined;
        const allAttachments =
          contextSnapshot &&
          agentDocument.domain === "creation" &&
          workspaceBook &&
          (readAccess ||
            workspaceBook.bookType === "wemedia" ||
            workspaceBook.bookType === "academic")
            ? buildLibraryAttachments(
                contextSnapshot,
                withoutMaterialBindings(workspaceBook)
              )
            : null;
        const attachments = allAttachments;
        const libraryProfile = activeLibraryAgentProfile.value;
        const librarySkillAttachments = libraryProfile
          ? buildLibraryAgentSkillAttachments(libraryProfile.readAccess.skills)
          : null;
        const libraryAgentContext = buildLibraryAgentWorkspaceContext(
          contextSnapshot,
          agentDocument,
          liveDocuments
        );
        if (!sendTargetIsCurrent(target)) {
          notifyCanceledSend();
          return;
        }
        if (
          (agentDocument.domain === "material" ||
            agentDocument.domain === "skill") &&
          !libraryAgentContext
        ) {
          options.notifications.warning(
            t(
              "shortConversationCoordinator.theLibraryContextIsNotReadySelectTheEntry"
            )
          );
          return;
        }
        const attachmentDiagnostics = attachments?.diagnostics ?? [];
        if (attachmentDiagnostics.length) {
          const first = attachmentDiagnostics[0]!;
          options.notifications.warning(
            attachmentDiagnostics.length === 1
              ? first.message
              : t("shortConversationCoordinator.additionalLibraryNotices", {
                  message: first.message,
                  value: attachmentDiagnostics.length - 1
                })
          );
        }
        const skillDiagnostics = librarySkillAttachments?.diagnostics ?? [];
        if (skillDiagnostics.length) {
          const first = skillDiagnostics[0]!;
          options.notifications.warning(
            skillDiagnostics.length === 1
              ? first.message
              : t("shortConversationCoordinator.additionalSkillNotices", {
                  message: first.message,
                  value: skillDiagnostics.length - 1
                })
          );
        }
        target.conversation.selectApprovalMode(
          options.settings.permissionMode()
        );
        const workspaceAttachments = {
          ...(attachments
            ? {
                attachedSkills: attachments.attachedSkills,
                attachedMaterials: attachments.attachedMaterials
              }
            : librarySkillAttachments
              ? { attachedSkills: librarySkillAttachments.attachedSkills }
              : {}),
          ...(libraryAgentContext
            ? { libraryWorkspace: libraryAgentContext }
            : {}),
          ...(workspaceBook?.bookType === "academic"
            ? { academicBook: workspaceBook }
            : {})
        };
        let rewriteStarted = true;
        if (rewriteRequest) {
          rewriteStarted = await target.conversation.resendMessage(
            rewriteRequest,
            agentDocument,
            liveDocuments,
            workspaceAttachments
          );
        } else {
          await target.conversation.sendMessage(
            agentDocument,
            liveDocuments,
            workspaceAttachments,
            promptAttachments
          );
        }
        if (!rewriteStarted) return;
        if (!sendTargetIsCurrent(target, { includeDraft: false })) return;
        options.edits.schedule(
          (queued) =>
            queued.conversation === target.conversation &&
            queued.sessionId === target.sessionId
        );
      } catch (error: unknown) {
        if (!disposed && sendTargetIsCurrent(target, { includeDraft: false })) {
          options.notifications.error(
            formatError(
              error,
              t(
                "shortConversationCoordinator.failedToSendMessagePleaseTryAgainShortly"
              )
            )
          );
        }
      }
    })().finally(() => {
      if (activeSend === operation) {
        activeSend = null;
        activeSendConversation = null;
        sendPreflightPending.value = false;
      }
    });
    activeSend = operation;
    activeSendConversation = target.conversation;
    return operation;
  }

  async function stopGeneration(): Promise<void> {
    const conversation = activeConversation.value;
    try {
      if (await conversation.stopGeneration()) {
        options.notifications.info(
          t("shortConversationCoordinator.generationStopped")
        );
      }
    } catch (error: unknown) {
      if (!disposed) {
        options.notifications.error(
          formatError(
            error,
            t(
              "shortConversationCoordinator.failedToStopGenerationPleaseTryAgainShortly"
            )
          )
        );
      }
    }
  }

  function synchronizeActiveRunPreferences(
    conversation = activeConversation.value
  ): void {
    options.runtime.synchronizeRunPreferences(
      activeConversationScope.value,
      conversation
    );
  }

  function selectModel(modelId: string): void {
    const conversation = activeConversation.value;
    conversation.selectModel(modelId);
    options.runtime.synchronizeSessionModelSelection(conversation);
    synchronizeActiveRunPreferences(conversation);
  }

  function selectThinking(level: ThinkingLevel): void {
    const conversation = activeConversation.value;
    conversation.selectThinkingLevel(level);
    options.runtime.synchronizeSessionModelSelection(conversation);
    synchronizeActiveRunPreferences(conversation);
  }

  function selectWebSearch(enabled: boolean): void {
    const conversation = activeConversation.value;
    conversation.selectWebSearchEnabled(enabled);
    options.runtime.synchronizeSessionModelSelection(conversation);
    synchronizeActiveRunPreferences(conversation);
  }

  function selectTemperature(value: number): void {
    activeConversation.value.selectTemperature(value);
    synchronizeActiveRunPreferences();
  }

  function selectApprovalMode(mode: AgentRunSettings["approvalMode"]): void {
    options.settings.updatePermissionMode(mode);
    activeConversation.value.selectApprovalMode(mode);
    synchronizeActiveRunPreferences();
  }

  function selectAgentTeamMode(mode: AgentTeamRunMode): void {
    const conversation = activeConversation.value;
    conversation.selectAgentTeamMode(mode);
    synchronizeActiveRunPreferences(conversation);
  }

  async function drain(): Promise<void> {
    const pending = activeSend;
    if (pending) await pending;
  }

  async function dispose(): Promise<void> {
    if (disposed) return;
    const pending = activeSend;
    const conversation = activeSendConversation;
    disposed = true;
    invalidateSendTarget();
    stopResourceInvalidation();
    stopConversationError();
    stopWebSearchSync();
    stopFollowUpDispatch();
    activeConversation.value.followUps.setDispatcher(null);
    if (pending && conversation?.isBusy.value) {
      try {
        await conversation.stopGeneration();
      } catch {
        // Disposal is best-effort; the pending send is still drained below.
      }
    }
    await drain();
  }

  return {
    activeConversation,
    activeConversationKey,
    conversationContext,
    dispose,
    drain,
    newConversation,
    selectAgentTeamMode,
    selectApprovalMode,
    selectConversation,
    selectModel,
    selectTemperature,
    selectThinking,
    selectWebSearch,
    resendMessage,
    sendMessage,
    sendPreflightPending,
    stopGeneration,
    updateDraft,
    useSuggestion
  };
}

export type ShortConversationCoordinator = ReturnType<
  typeof useShortConversationCoordinator
>;

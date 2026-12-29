import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  shallowRef,
  toRaw,
  watch
} from "vue";
import {
  isSupportedManualRevisionTarget,
  manualRevisionTargetKey,
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_WARN_THRESHOLD,
  type ActiveManualRevisionSession,
  type DocumentVersionTarget,
  type ManualRevisionActiveResult,
  type ManualRevisionChange,
  type ManualRevisionExperienceDocument,
  type ManualRevisionInput,
  type ManualRevisionRecord,
  type ManualRevisionRecordSummary,
  type ManualRevisionsApi,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts/renderer";
import {
  computeManualRevisionChanges,
  computeManualRevisionStats,
  computeRevisedParagraphIndices
} from "@deepwrite/shared";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";

const t = createScopedTranslator("components.manualRevisions");
export type ManualRevisionConflictKind =
  "ai_accept" | "version_restore" | "format_body";
export type ManualRevisionResolution =
  "save_first" | "reset_baseline" | "cancel";
export type ManualRevisionSaveDraft = Pick<
  ManualRevisionInput<"save">,
  "title" | "overallNote" | "changes"
>;
export type ManualRevisionMetaPatch = Omit<
  ManualRevisionInput<"updateMeta">,
  "workspace" | "bookId" | "recordId"
>;

export interface ManualRevisionSessionOptions {
  bookOnly?: boolean;
  workspace(): ManualRevisionWorkspace | null | undefined;
  bookId(): string | null | undefined;
  target(): DocumentVersionTarget | null | undefined;
  documentTitle(): string;
  documentPath(): readonly string[];
  currentText(): string;
  isComposing(): boolean;
  supported(): boolean;
  api(): { manualRevisions: ManualRevisionsApi } | null | undefined;
  onNavigateTarget?(target: DocumentVersionTarget): void;
  onOpenDistillConversation?(
    records: ManualRevisionRecord[]
  ): void | Promise<void>;
  onFillConversation?(records: ManualRevisionRecord[]): void | Promise<void>;
}

export function useManualRevisionSession(
  options: ManualRevisionSessionOptions
) {
  const activeSession = shallowRef<ActiveManualRevisionSession | null>(null);
  const otherActiveInBook = shallowRef<
    ManualRevisionActiveResult["otherActiveInBook"]
  >([]);
  const records = shallowRef<ManualRevisionRecordSummary[]>([]);
  const experienceDoc = shallowRef<ManualRevisionExperienceDocument | null>(
    null
  );
  const liveChanges = shallowRef<ManualRevisionChange[]>([]);
  const liveStats = computed(() =>
    computeManualRevisionStats(liveChanges.value)
  );
  const revisedParagraphIndices = shallowRef<number[]>([]);
  const review = shallowRef<Pick<
    ManualRevisionInput<"save">,
    "beforeText" | "afterText" | "documentTitle" | "documentPath" | "changes"
  > | null>(null);
  const conflictKind = ref<ManualRevisionConflictKind | null>(null);
  const busy = ref(false);
  const ready = ref(false);
  const state = computed(() => {
    if (conflictKind.value) return "conflict_gate";
    if (review.value) return "save_review";
    return activeSession.value ? "recording" : "idle";
  });
  let pendingResolution:
    ((choice: ManualRevisionResolution) => void) | undefined;
  let generation = 0;
  let bookRequest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const targetKey = computed(() => {
    const target = options.target();
    return options.supported() &&
      target &&
      target.bookId === options.bookId() &&
      isSupportedManualRevisionTarget(target)
      ? manualRevisionTargetKey(target)
      : null;
  });
  function context() {
    const workspace = options.workspace();
    const bookId = options.bookId();
    const target = options.target();
    const api = options.api()?.manualRevisions;
    if (!workspace || !bookId || !target || !targetKey.value || !api)
      return null;
    return {
      api,
      book: { workspace, bookId },
      document: { workspace, target: toRaw(target) },
      generation
    };
  }
  function currentBook() {
    const workspace = options.workspace(),
      bookId = options.bookId(),
      api = options.api()?.manualRevisions;
    if (
      !workspace ||
      !bookId ||
      !api ||
      (!options.bookOnly && !targetKey.value)
    )
      return null;
    return { api, book: { workspace, bookId }, generation };
  }
  function bookContext() {
    const current = currentBook();
    if (!current) throw new Error(t("unavailable"));
    return current;
  }
  function recompute() {
    clearTimeout(timer);
    const session = activeSession.value;
    if (!session) {
      liveChanges.value = [];
      revisedParagraphIndices.value = [];
      return;
    }
    if (options.isComposing()) return;
    const text = options.currentText();
    liveChanges.value = computeManualRevisionChanges(
      session.baselineText,
      text
    );
    revisedParagraphIndices.value = computeRevisedParagraphIndices(
      session.baselineText,
      text
    );
  }
  watch(
    [options.currentText, options.isComposing, state],
    () => {
      clearTimeout(timer);
      if (state.value === "recording" && !options.isComposing())
        timer = setTimeout(recompute, 800);
    },
    { flush: "sync" }
  );

  function settle(choice: ManualRevisionResolution) {
    conflictKind.value = null;
    pendingResolution?.(choice);
    pendingResolution = undefined;
  }
  function invalidate() {
    generation++;
    bookRequest++;
    settle("cancel");
    clearTimeout(timer);
  }
  if (getCurrentScope()) onScopeDispose(invalidate);

  let warnedBook = "";
  function setRecords(list: ManualRevisionRecordSummary[]) {
    records.value = list;
    const key = options.workspace() + ":" + options.bookId();
    if (list.length < MANUAL_REVISION_WARN_THRESHOLD) warnedBook = "";
    else if (key !== warnedBook) {
      warnedBook = key;
      uiMessage.warning(
        t("limitWarning", {
          count: list.length,
          limit: MANUAL_REVISION_MAX_RECORDS_PER_BOOK
        })
      );
    }
  }

  async function refreshBookData() {
    const current = currentBook();
    if (!current) return;
    const { api, book } = current;
    const request = ++bookRequest;
    // An in-flight refresh must not overwrite a newer save or metadata edit.
    const priorRecords = records.value;
    const priorExperience = experienceDoc.value;
    const [list, experience] = await Promise.allSettled([
      api.list(book),
      api.readExperience(book)
    ]);
    if (request !== bookRequest) return;
    if (list.status === "fulfilled" && priorRecords === records.value)
      setRecords(list.value);
    if (
      experience.status === "fulfilled" &&
      priorExperience === experienceDoc.value
    )
      experienceDoc.value = experience.value;
    if (list.status === "rejected" || experience.status === "rejected")
      uiMessage.error(t("loadFailed"));
  }

  watch(
    [
      options.workspace,
      options.bookId,
      targetKey,
      () => options.api()?.manualRevisions
    ],
    async () => {
      invalidate();
      busy.value = ready.value = false;
      activeSession.value = review.value = experienceDoc.value = null;
      otherActiveInBook.value = [];
      records.value = [];
      recompute();
      void refreshBookData();
      const current = context();
      if (!current) return;
      try {
        const result = await current.api.getActive(current.document);
        if (generation !== current.generation) return;
        activeSession.value = result.current;
        otherActiveInBook.value = result.otherActiveInBook;
        ready.value = true;
        recompute();
      } catch {
        if (generation === current.generation) uiMessage.error(t("loadFailed"));
      }
    },
    { immediate: true, flush: "sync" }
  );

  async function changeSession(
    action: "start" | "reset" | "discard",
    text = options.currentText()
  ) {
    const current = context();
    if (
      !current ||
      !ready.value ||
      busy.value ||
      options.isComposing() ||
      state.value !== (action === "start" ? "idle" : "recording")
    )
      return false;
    if (action === "start" && !text.trim()) {
      uiMessage.warning(t("emptyDocument"));
      return false;
    }
    busy.value = true;
    try {
      const next =
        action === "discard"
          ? await current.api.discard(current.document).then(() => null)
          : await current.api.start({
              ...current.document,
              documentTitle: options.documentTitle(),
              baselineText: text,
              resetBaseline: action === "reset"
            });
      if (current.generation !== generation) return false;
      activeSession.value = next;
      recompute();
      return true;
    } catch {
      if (current.generation === generation) uiMessage.error(t("writeFailed"));
      return false;
    } finally {
      if (current.generation === generation) busy.value = false;
    }
  }

  function openSaveReview() {
    if (
      !activeSession.value ||
      state.value !== "recording" ||
      busy.value ||
      options.isComposing()
    )
      return false;
    recompute();
    if (!liveChanges.value.length) return false;
    review.value = {
      beforeText: activeSession.value.baselineText,
      afterText: options.currentText(),
      documentTitle: options.documentTitle(),
      documentPath: [...options.documentPath()],
      changes: liveChanges.value.map((change) => ({ ...change }))
    };
    return true;
  }
  function cancelSaveReview() {
    if (busy.value) return;
    review.value = null;
    settle("cancel");
    recompute();
  }
  function requestConflictResolution(
    kind: ManualRevisionConflictKind
  ): Promise<ManualRevisionResolution> {
    if (
      !targetKey.value ||
      (ready.value && !busy.value && state.value === "idle")
    )
      return Promise.resolve("reset_baseline");
    if (
      busy.value ||
      state.value !== "recording" ||
      options.isComposing() ||
      pendingResolution
    )
      return Promise.resolve("cancel");
    recompute();
    conflictKind.value = kind;
    return new Promise((resolve) => {
      pendingResolution = resolve;
    });
  }
  function resolveConflict(choice: ManualRevisionResolution) {
    if (!conflictKind.value) return;
    if (choice !== "save_first") return settle(choice);
    // Keep the external writer suspended through review and any failed save.
    conflictKind.value = null;
    if (!openSaveReview()) settle("cancel");
  }

  async function confirmSave(
    input: ManualRevisionSaveDraft,
    andDistill = false
  ) {
    const current = context();
    const snapshot = review.value;
    if (
      !current ||
      !snapshot ||
      busy.value ||
      !input.title.trim() ||
      !input.changes.some((c) => c.included)
    )
      return;
    if (options.currentText() !== snapshot.afterText || options.isComposing()) {
      uiMessage.warning(t("changed"));
      return;
    }
    if (records.value.length >= MANUAL_REVISION_MAX_RECORDS_PER_BOOK) {
      uiMessage.warning(t("limitReached"));
      return;
    }
    busy.value = true;
    try {
      const summary = await current.api.save({
        ...current.document,
        ...snapshot,
        title: input.title.trim(),
        overallNote: input.overallNote,
        changes: input.changes.map((change) => ({ ...change }))
      });
      if (current.generation !== generation) return;
      activeSession.value = review.value = null;
      recompute();
      setRecords([
        summary,
        ...records.value.filter((item) => item.id !== summary.id)
      ]);
      uiMessage.success(t("saved"));
      settle("save_first");
      if (andDistill && options.onOpenDistillConversation) {
        try {
          const record = await loadRecord(summary.id, false);
          if (current.generation === generation)
            await options.onOpenDistillConversation([record]);
        } catch {
          if (current.generation === generation)
            uiMessage.error(t("chatFailed"));
        }
      }
      return summary;
    } catch {
      if (current.generation === generation) uiMessage.error(t("writeFailed"));
      return;
    } finally {
      if (current.generation === generation) busy.value = false;
    }
  }

  async function loadRecord(recordId: string, includeFullText = false) {
    const current = bookContext();
    const result = await current.api.read({
      ...current.book,
      recordId,
      includeFullText
    });
    if (generation !== current.generation) throw new Error(t("unavailable"));
    return result;
  }
  async function updateRecordMeta(
    recordId: string,
    patch: ManualRevisionMetaPatch
  ) {
    const current = bookContext();
    const result = await current.api.updateMeta({
      ...current.book,
      recordId,
      ...patch
    });
    if (generation === current.generation)
      records.value = records.value.map((record) =>
        record.id === recordId ? result : record
      );
    return result;
  }
  async function deleteRecord(recordId: string) {
    const current = bookContext();
    const result = await current.api.delete({ ...current.book, recordId });
    if (generation === current.generation)
      setRecords(records.value.filter((record) => record.id !== recordId));
    return result;
  }
  async function clearData(input: {
    recordIds?: string[];
    clearAllRecords?: boolean;
    clearExperience?: boolean;
  }) {
    const current = bookContext();
    const result = await current.api.clear({ ...current.book, ...input });
    if (generation === current.generation) {
      if (input.clearAllRecords) {
        setRecords([]);
      } else if (result.deletedRecordIds.length) {
        const removed = new Set(result.deletedRecordIds);
        setRecords(records.value.filter((record) => !removed.has(record.id)));
      }
      if (input.clearExperience) {
        experienceDoc.value = {
          workspace: current.book.workspace,
          bookId: current.book.bookId,
          fileName: "manual-revisions/distilled-experience.md",
          exists: false,
          content: ""
        };
      }
    }
    return result;
  }
  async function saveExperience(
    content: string,
    expectedUpdatedAt?: string | null
  ) {
    const current = bookContext();
    const result = await current.api.writeExperience({
      ...current.book,
      content,
      ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt })
    });
    if (generation === current.generation) experienceDoc.value = result;
    return result;
  }

  return {
    state,
    busy,
    ready,
    targetKey,
    activeSession,
    otherActiveInBook,
    liveChanges,
    liveStats,
    revisedParagraphIndices,
    review,
    conflictKind,
    records,
    experienceDoc,
    startRecording: () => changeSession("start"),
    discardRecording: () => changeSession("discard"),
    resetBaseline: (text: string) => changeSession("reset", text),
    openSaveReview,
    cancelSaveReview,
    confirmSave,
    requestConflictResolution,
    resolveConflict,
    refreshBookData,
    loadRecord,
    updateRecordMeta,
    deleteRecord,
    clearData,
    saveExperience,
    navigateTarget: (target: DocumentVersionTarget) =>
      options.onNavigateTarget?.(target),
    fillConversation: (selected: ManualRevisionRecord[]) =>
      options.onFillConversation?.(selected),
    openDistillConversation: (selected: ManualRevisionRecord[]) =>
      options.onOpenDistillConversation?.(selected)
  };
}

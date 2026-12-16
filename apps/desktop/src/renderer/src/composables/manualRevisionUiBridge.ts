import {
  computed,
  inject,
  nextTick,
  onScopeDispose,
  provide,
  shallowRef,
  type InjectionKey
} from "vue";
import {
  type LongWorkspaceOperationBatch,
  type DocumentVersionTarget,
  type ManualRevisionRecord,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts/renderer";
import type { AgentEditProposal } from "../types/conversation";
import type { AgentEditReviewRequest } from "./proposal-coordinator/types";
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import {
  useManualRevisionSession,
  type ManualRevisionConflictKind,
  type ManualRevisionSessionOptions
} from "./useManualRevisionSession";

const t = createScopedTranslator("components.manualRevisions");
type Book = { workspace: ManualRevisionWorkspace; bookId: string };
type HistoryOptions = {
  initialTab: "records" | "experience";
  initialRecordId?: string;
};
type Session = ReturnType<typeof useManualRevisionSession>;
type Editor = {
  session: Session;
  book: () => Book | null;
  documentId: () => string;
  currentText: () => string;
};
type Chat = (
  records: ManualRevisionRecord[],
  distill: boolean
) => Promise<void>;
export type ManualRevisionUiBridge = ReturnType<typeof provideManualRevisionUi>;
export const manualRevisionUiKey: InjectionKey<ManualRevisionUiBridge> =
  Symbol("manualRevisionUi");

export function provideManualRevisionUi(
  navigate: (target: DocumentVersionTarget) => void,
  review: (request: AgentEditReviewRequest) => void,
  locate: (input: { runId: string; proposalId: string }) => void
) {
  const editor = shallowRef<Editor>();
  const history = shallowRef<(HistoryOptions & Book) | null>(null);
  const chat = shallowRef<Chat>();
  // Keep record ids out of the visible prompt and attachment preview.
  const attachmentSources = new Map<string, readonly string[]>();
  function rememberAttachment(id: string, recordIds: readonly string[]) {
    attachmentSources.set(id, recordIds);
    if (attachmentSources.size > 200)
      attachmentSources.delete(attachmentSources.keys().next().value!);
  }
  function sessionFor(book: Book) {
    const active = editor.value?.book();
    if (
      active?.bookId === book.bookId &&
      active.workspace === book.workspace &&
      editor.value?.session.targetKey.value
    )
      return editor.value.session;
    return undefined;
  }
  async function send(records: ManualRevisionRecord[], distill: boolean) {
    try {
      if (!chat.value) throw new Error();
      await chat.value(records, distill);
      history.value = null;
    } catch {
      uiMessage.error(t("chatFailed"));
    }
  }
  function openHistory(book: Book, options: HistoryOptions) {
    history.value = { ...book, ...options };
  }
  async function beforeExternalWrite(
    targetKey: string,
    kind: ManualRevisionConflictKind
  ) {
    const active = editor.value;
    if (!active || !targetKey || active.session.targetKey.value !== targetKey)
      return {};
    const session = active.session;
    const recording = session.activeSession.value;
    const choice = await session.requestConflictResolution(kind);
    if (
      choice === "cancel" ||
      editor.value !== active ||
      session.targetKey.value !== targetKey
    )
      return null;
    if (!recording || choice !== "reset_baseline") return {};
    return {
      async reset(text?: string) {
        await nextTick();
        if (
          editor.value === active &&
          session.targetKey.value === targetKey &&
          session.activeSession.value === recording
        )
          await session.resetBaseline(text ?? active.currentText());
      }
    };
  }
  async function beforeLongBatch(
    bookId: string,
    batch: LongWorkspaceOperationBatch
  ) {
    const fileId = editor.value?.documentId();
    const write = batch.documentWrites?.find((item) => item.fileId === fileId);
    if (!write) return {};
    const gate = await beforeExternalWrite(
      "long:" + bookId + ":" + write.fileId,
      "ai_accept"
    );
    if (!gate) return null;
    return { reset: () => gate.reset?.(write.content) };
  }
  async function beforeProposal(proposal: AgentEditProposal) {
    const active = editor.value;
    const key = active?.session.targetKey.value;
    if (!active || !key || proposal.manualRevisionExperienceTarget) return {};
    const longTarget =
      proposal.longWorldbuildingTarget ??
      proposal.longCharacterTarget ??
      proposal.longDraftTarget ??
      proposal.longPlotDesignTarget;
    const batch = longTarget?.batch;
    const fileId = active.documentId();
    const write = batch?.documentWrites?.find((item) => item.fileId === fileId);
    if (
      active.book()?.bookId !== (longTarget?.bookId ?? proposal.workspaceId) ||
      (!write && proposal.documentId !== fileId)
    )
      return {};
    const gate = await beforeExternalWrite(key, "ai_accept");
    if (!gate) return null;
    return {
      reset: () => gate.reset?.(write?.content ?? proposal.proposedText)
    };
  }
  const bridge = {
    rememberAttachment,
    attachmentSources,
    beforeLongBatch,
    beforeProposal,
    review,
    locate,
    editor,
    history,
    chat,
    send,
    openHistory,
    sessionFor,
    navigate,
    beforeExternalWrite,
    async refreshBookData(book: Book) {
      await sessionFor(book)?.refreshBookData();
    }
  };
  provide(manualRevisionUiKey, bridge);
  return bridge;
}

export function useManualRevisionEditor(
  options: Pick<
    ManualRevisionSessionOptions,
    | "workspace"
    | "target"
    | "documentTitle"
    | "documentPath"
    | "currentText"
    | "isComposing"
    | "supported"
  > & { documentId(): string; disabled(): boolean; visible(): boolean }
) {
  const bridge = inject(manualRevisionUiKey, null);
  const bookId = () => options.target()?.bookId;
  function book() {
    const id = bookId(),
      workspace = options.workspace();
    return id && workspace ? { workspace, bookId: id } : null;
  }
  const session = useManualRevisionSession({
    ...options,
    bookId,
    api: deepwriteApi,
    onNavigateTarget: (target) => bridge?.navigate(target),
    onOpenDistillConversation: (records) => bridge?.send(records, true),
    onFillConversation: (records) => bridge?.send(records, false)
  });
  const editor = {
    session,
    book,
    documentId: options.documentId,
    currentText: options.currentText
  };
  if (bridge) {
    bridge.editor.value = editor;
    onScopeDispose(() => {
      if (bridge.editor.value === editor) bridge.editor.value = undefined;
    });
  }
  function openHistory(options: HistoryOptions) {
    const current = book();
    if (current) bridge?.openHistory(current, options);
  }
  const visible = computed(
    () =>
      !!session.targetKey.value &&
      options.visible() &&
      !options.disabled() &&
      (!!session.activeSession.value || !!options.currentText().trim())
  );
  const button = computed(() => ({
    recording: !!session.activeSession.value,
    changeCount: session.liveStats.value.changeCount,
    records: session.records.value,
    hasExperience: session.hasExperience.value,
    otherActiveInBook: session.otherActiveInBook.value,
    disabled:
      !session.ready.value || session.busy.value || options.isComposing(),
    onStart: session.startRecording,
    onSave: session.openSaveReview,
    onDiscard: session.discardRecording,
    onNavigateTarget: session.navigateTarget,
    onOpenHistory: openHistory
  }));
  const bar = computed(() => ({
    stats: session.liveStats.value,
    busy: session.busy.value || options.isComposing() || options.disabled(),
    onSave: session.openSaveReview,
    onDiscard: session.discardRecording,
    onOpenHistory: openHistory
  }));
  async function beforeWrite(kind: ManualRevisionConflictKind) {
    if (!bridge || !session.targetKey.value) return {};
    return bridge.beforeExternalWrite(session.targetKey.value, kind);
  }
  async function format(action: () => Promise<void>) {
    const gate = await beforeWrite("format_body");
    if (!gate) return;
    const previous = options.currentText();
    await action();
    await nextTick();
    if (options.currentText() !== previous) await gate.reset?.();
  }
  return {
    ...session,
    button,
    bar,
    visible,
    format,
    beforeRestore: () => beforeWrite("version_restore")
  };
}

import {
  computed,
  inject,
  nextTick,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  watch,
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
import type { ManualRevisionExperienceSource } from "../utils/manualRevisionPrompt";
import {
  useManualRevisionSession,
  type ManualRevisionConflictKind,
  type ManualRevisionSessionOptions
} from "./useManualRevisionSession";

const t = createScopedTranslator("components.manualRevisions");
type Book = { workspace: ManualRevisionWorkspace; bookId: string };
export type ManualRevisionBook = Book & { title: string; tag: string };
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
interface Chat {
  bookId(): string | undefined;
  ready(): boolean;
  send(records: ManualRevisionRecord[], distill: boolean): Promise<void>;
  merge(sources: readonly ManualRevisionExperienceSource[]): Promise<void>;
}
function waitUntil(check: () => boolean, timeoutMs = 10_000) {
  return new Promise<boolean>((resolve) => {
    const finish = (result: boolean) => {
      clearTimeout(timer);
      void Promise.resolve().then(() => stop());
      resolve(result);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const stop = watch(check, (ready) => ready && finish(true), {
      immediate: true,
      flush: "post"
    });
  });
}

export type ManualRevisionUiBridge = ReturnType<typeof provideManualRevisionUi>;
export const manualRevisionUiKey: InjectionKey<ManualRevisionUiBridge> =
  Symbol("manualRevisionUi");

export function provideManualRevisionUi(
  navigate: (target: DocumentVersionTarget) => void,
  review: (request: AgentEditReviewRequest) => void,
  locate: (input: { runId: string; proposalId: string }) => void,
  library: {
    books(): ManualRevisionBook[];
    /** Resolves to false when the book could not become the active one. */
    open(book: Book): Promise<boolean>;
  }
) {
  const editor = shallowRef<Editor>();
  const history = shallowRef<(HistoryOptions & Book) | null>(null);
  const chat = shallowRef<Chat>();
  const sentCount = ref(0);
  const bookSessions = new Set<{ book(): Book | null; session: Session }>();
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
  /** Management can be open for a book whose conversation is not. */
  async function inConversation(
    book: Book,
    run: (chat: Chat) => Promise<void>
  ) {
    const ready = () =>
      chat.value?.bookId() === book.bookId && chat.value.ready();
    try {
      if (!(await library.open(book)) || !(await waitUntil(ready)))
        throw new Error();
      await run(chat.value!);
      history.value = null;
      sentCount.value++;
    } catch {
      uiMessage.error(t("chatFailed"));
    }
  }
  const send = (
    book: Book,
    records: ManualRevisionRecord[],
    distill: boolean
  ) => inConversation(book, (chat) => chat.send(records, distill));
  const mergeExperience = (
    book: Book,
    sources: readonly ManualRevisionExperienceSource[]
  ) => inConversation(book, (chat) => chat.merge(sources));
  function openHistory(book: Book, options: HistoryOptions) {
    history.value = { ...book, ...options };
    void refreshBookData(book);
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
  async function refreshBookData(book: Book) {
    const open = [...bookSessions].filter((item) => {
      const current = item.book();
      return (
        current?.bookId === book.bookId && current.workspace === book.workspace
      );
    });
    const sessions = new Set(
      [sessionFor(book), ...open.map((item) => item.session)].filter(Boolean)
    );
    await Promise.all(
      [...sessions].map((session) => session?.refreshBookData())
    );
  }
  async function refreshBookById(bookId: string) {
    const active = editor.value?.book();
    const editorSession =
      active?.bookId === bookId && editor.value?.session.targetKey.value
        ? editor.value.session
        : undefined;
    const open = [...bookSessions]
      .filter((item) => item.book()?.bookId === bookId)
      .map((item) => item.session);
    const sessions = new Set([editorSession, ...open].filter(Boolean));
    await Promise.all(
      [...sessions].map((session) => session?.refreshBookData())
    );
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
    mergeExperience,
    sentCount,
    bookSessions,
    books: library.books,
    openHistory,
    sessionFor,
    navigate,
    beforeExternalWrite,
    refreshBookData,
    refreshBookById
  };
  provide(manualRevisionUiKey, bridge);
  return bridge;
}

/** One book's records and experience, shared with its editor when it is open. */
export function useManualRevisionBookSession(
  bridge: ManualRevisionUiBridge,
  book: () => Book | null
) {
  const shared = computed(() => {
    const current = book();
    return current && bridge.sessionFor(current);
  });
  const own = useManualRevisionSession({
    bookOnly: true,
    workspace: () => (shared.value ? null : book()?.workspace),
    bookId: () => book()?.bookId,
    target: () => null,
    documentTitle: () => "",
    documentPath: () => [],
    currentText: () => "",
    isComposing: () => false,
    supported: () => false,
    api: deepwriteApi
  });
  const entry = { book, session: own };
  bridge.bookSessions.add(entry);
  onScopeDispose(() => bridge.bookSessions.delete(entry));
  return computed(() => shared.value ?? own);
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
  async function sendRecords(
    records: ManualRevisionRecord[],
    distill: boolean
  ) {
    const current = book();
    if (current) await bridge?.send(current, records, distill);
  }
  const session = useManualRevisionSession({
    ...options,
    bookId,
    api: deepwriteApi,
    onNavigateTarget: (target) => bridge?.navigate(target),
    onOpenDistillConversation: (records) => sendRecords(records, true),
    onFillConversation: (records) => sendRecords(records, false)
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
    () => !!session.targetKey.value && options.visible()
  );
  const button = computed(() => ({
    recording: !!session.activeSession.value,
    changeCount: session.liveStats.value.changeCount,
    records: session.records.value,
    otherActiveInBook: session.otherActiveInBook.value,
    disabled:
      options.disabled() ||
      !session.ready.value ||
      session.busy.value ||
      options.isComposing(),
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

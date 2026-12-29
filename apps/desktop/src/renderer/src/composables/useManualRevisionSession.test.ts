import { effectScope, reactive } from "vue";
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  manualRevisionTargetKey,
  MANUAL_REVISION_WARN_THRESHOLD,
  type ActiveManualRevisionSession,
  type ManualRevisionActiveResult,
  type ManualRevisionRecordSummary,
  type ManualRevisionsApi
} from "@deepwrite/contracts/renderer";
import {
  computeManualRevisionChanges,
  computeManualRevisionStats
} from "@deepwrite/shared";
import { uiMessage } from "../ui-feedback";
import { useManualRevisionSession } from "./useManualRevisionSession";

const book = { workspace: "short", bookId: "book" } as const;
const target = {
  workspace: "catalog",
  bookId: "book",
  documentId: "doc"
} as const;
const now = "2026-12-15T12:00:00Z";
const active: ActiveManualRevisionSession = {
  target,
  targetKey: manualRevisionTargetKey(target),
  documentTitle: "Chapter",
  startedAt: now,
  updatedAt: now,
  baselineText: "old",
  baselineSha256: "a".repeat(64)
};
const changes = computeManualRevisionChanges("old", "new");
const summary: ManualRevisionRecordSummary = {
  ...book,
  target,
  targetKey: active.targetKey,
  documentTitle: "Chapter",
  documentPath: [],
  title: "Title",
  overallNote: "",
  id: "mr_test",
  fileName: "manual-revisions/mr_test.md",
  analysisLinks: [],
  startedAt: now,
  savedAt: now,
  stats: computeManualRevisionStats(changes)
};
const experience = {
  ...book,
  exists: true,
  content: "draft",
  fileName: "manual-revisions/distilled-experience.md"
} as const;
const scopes: ReturnType<typeof effectScope>[] = [];
function setup(initial: ActiveManualRevisionSession | null = active) {
  vi.useFakeTimers();
  const source = reactive({
    text: "old",
    doc: "doc",
    composing: false,
    supported: true
  });
  const api: ManualRevisionsApi = {
    getActive: vi.fn(async () => ({ current: initial, otherActiveInBook: [] })),
    list: vi.fn(async () => [summary]),
    readExperience: vi.fn(async () => experience),
    writeExperience: vi.fn(async ({ content }) => ({ ...experience, content })),
    start: vi.fn(async ({ baselineText }) => ({ ...active, baselineText })),
    discard: vi.fn(async () => ({ discarded: true })),
    save: vi.fn(async () => ({ ...summary, id: "mr_new1" })),
    read: vi.fn(async ({ recordId }) => ({
      ...summary,
      id: recordId,
      schemaVersion: 1 as const,
      changes,
      beforeSha256: active.baselineSha256,
      afterSha256: "b".repeat(64),
      fullTextAvailable: false
    })),
    delete: vi.fn(async () => ({ deleted: true })),
    clear: vi.fn(async () => ({
      deletedRecordIds: [],
      deletedRecords: 0,
      clearedExperience: false
    })),
    pickShareFiles: vi.fn(async () => ({ canceled: true, files: [] })),
    updateMeta: vi.fn(async () => ({ ...summary, title: "Updated" })),
    summarizeBooks: vi.fn(async () => []),
    exportRecords: vi.fn(async () => ({ records: [], invalid: 0 })),
    publicRecords: vi.fn(async () => ({ records: [], invalid: 0 })),
    importRecords: vi.fn(async () => ({ added: 0, skipped: 0, invalid: 0 }))
  };
  const distill = vi.fn();
  const scope = effectScope();
  scopes.push(scope);
  const session = scope.run(() =>
    useManualRevisionSession({
      workspace: () => book.workspace,
      bookId: () => book.bookId,
      target: () => ({ ...target, documentId: source.doc }),
      documentTitle: () => active.documentTitle,
      documentPath: () => ["Chapter"],
      currentText: () => source.text,
      isComposing: () => source.composing,
      supported: () => source.supported,
      api: () => ({ manualRevisions: api }),
      onOpenDistillConversation: distill
    })
  )!;
  return { api, source, session, distill, scope };
}
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe("manual revision sessions", () => {
  it("checks for blank text only when starting a new recording", async () => {
    const { source, session, api } = setup(null);
    const warning = vi.spyOn(uiMessage, "warning");
    source.text = " \n\t\u3000";
    await vi.advanceTimersByTimeAsync(0);
    expect(warning).not.toHaveBeenCalled();
    expect(await session.startRecording()).toBe(false);
    expect(warning).toHaveBeenCalledOnce();
    expect(api.start).not.toHaveBeenCalled();
    expect(session.state.value).toBe("idle");

    source.text = "  first draft  ";
    expect(await session.startRecording()).toBe(true);
    expect(session.activeSession.value?.baselineText).toBe(source.text);
    source.text = "";
    expect(session.openSaveReview()).toBe(true);
    expect(session.review.value?.afterText).toBe("");
  });
  it("hydrates book data, captures the baseline and pauses the 800ms debounce during composition", async () => {
    const { source, session, api } = setup(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.experienceDoc.value).toEqual(experience);
    expect(session.records.value).toEqual([summary]);
    expect(session.state.value).toBe("idle");
    await session.startRecording();
    expect(api.start).toHaveBeenCalledWith(
      expect.objectContaining({ target, baselineText: "old" })
    );
    expect(session.state.value).toBe("recording");
    source.text = "old\n\nnew";
    vi.advanceTimersByTime(799);
    expect(session.liveChanges.value).toHaveLength(0);
    source.composing = true;
    vi.advanceTimersByTime(2000);
    expect(session.openSaveReview()).toBe(false);
    expect(session.liveChanges.value).toHaveLength(0);
    source.composing = false;
    vi.advanceTimersByTime(800);
    expect(session.liveStats.value).toMatchObject({
      changeCount: 1,
      addedChars: 3
    });
    expect(session.revisedParagraphIndices.value).toEqual([1]);
    await session.discardRecording();
    expect(session.state.value).toBe("idle");
    expect(session.revisedParagraphIndices.value).toEqual([]);
  });
  it("freezes current text immediately, rejects stale reviews and saves only once before distilling", async () => {
    const { source, session, api, distill } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.openSaveReview()).toBe(false);
    source.text = "new";
    expect(session.openSaveReview()).toBe(true);
    const draft = {
      title: "Test",
      overallNote: "",
      changes: session.review.value!.changes
    };
    source.text = "late";
    await session.confirmSave(draft, true);
    expect(api.save).not.toHaveBeenCalled();
    expect(session.review.value?.afterText).toBe("new");
    session.cancelSaveReview();
    source.text = "new";
    session.openSaveReview();
    await Promise.all([
      session.confirmSave(draft, true),
      session.confirmSave(draft, true)
    ]);
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ beforeText: "old", afterText: "new", changes })
    );
    expect(session.state.value).toBe("idle");
    expect(distill).toHaveBeenCalledWith([
      expect.objectContaining({ id: "mr_new1" })
    ]);
  });
  it("suspends an external write through save review and only continues on success", async () => {
    const { source, session, api } = setup();
    await vi.advanceTimersByTimeAsync(0);
    source.text = "new";
    const resolved = vi.fn();
    const gate = session.requestConflictResolution("ai_accept").then(resolved);
    expect(session.state.value).toBe("conflict_gate");
    expect(await session.requestConflictResolution("format_body")).toBe(
      "cancel"
    );
    session.resolveConflict("save_first");
    expect(session.state.value).toBe("save_review");
    vi.mocked(api.save).mockRejectedValueOnce(new Error("failed"));
    const draft = { title: "Title", overallNote: "", changes };
    await session.confirmSave(draft);
    expect(resolved).not.toHaveBeenCalled();
    await session.confirmSave(draft);
    await gate;
    expect(resolved).toHaveBeenCalledWith("save_first");
    expect(session.state.value).toBe("idle");
  });
  it("cancels pending actions on review cancellation, navigation and disposal", async () => {
    const { source, session, scope } = setup();
    await vi.advanceTimersByTimeAsync(0);
    source.text = "new";
    const gate = session.requestConflictResolution("version_restore");
    session.resolveConflict("save_first");
    session.cancelSaveReview();
    expect(await gate).toBe("cancel");
    const next = session.requestConflictResolution("format_body");
    source.doc = "next";
    expect(await next).toBe("cancel");
    source.doc = "doc";
    await vi.advanceTimersByTimeAsync(0);
    const last = session.requestConflictResolution("ai_accept");
    scope.stop();
    expect(await last).toBe("cancel");
  });
  it("resets only after an external write, excluding its output from the next diff", async () => {
    const { source, session, api } = setup();
    await vi.advanceTimersByTimeAsync(0);
    source.text = "changed";
    const action = session.requestConflictResolution("format_body");
    session.resolveConflict("reset_baseline");
    expect(await action).toBe("reset_baseline");
    expect(api.start).not.toHaveBeenCalled();
    source.text = "formatted";
    await session.resetBaseline(source.text);
    expect(api.start).toHaveBeenCalledWith(
      expect.objectContaining({
        resetBaseline: true,
        baselineText: "formatted"
      })
    );
    expect(session.state.value).toBe("recording");
    expect(session.liveChanges.value).toEqual([]);
  });
  it("ignores late target hydration and never starts for an unsupported target", async () => {
    const { source, session, api } = setup();
    let resolve!: (result: ManualRevisionActiveResult) => void;
    const delayed = new Promise<ManualRevisionActiveResult>((done) => {
      resolve = done;
    });
    vi.mocked(api.getActive)
      .mockReturnValueOnce(delayed)
      .mockResolvedValueOnce({ current: null, otherActiveInBook: [active] });
    source.doc = "slow";
    source.doc = "current";
    await vi.advanceTimersByTimeAsync(0);
    resolve({ current: active, otherActiveInBook: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.activeSession.value).toBeNull();
    expect(session.otherActiveInBook.value).toHaveLength(1);
    source.doc = "agents.md";
    expect(await session.startRecording()).toBe(false);
    expect(api.start).not.toHaveBeenCalled();
  });
  it("keeps a newer experience save when an older refresh finishes", async () => {
    const { session, api } = setup();
    await vi.advanceTimersByTimeAsync(0);
    let resolve!: (doc: typeof experience) => void;
    vi.mocked(api.readExperience).mockReturnValueOnce(
      new Promise<typeof experience>((done) => {
        resolve = done;
      })
    );
    const refresh = session.refreshBookData();
    await session.saveExperience("revised");
    resolve(experience);
    await refresh;
    expect(session.experienceDoc.value?.content).toBe("revised");
  });
  it("updates book data and warns at the threshold without deleting records", async () => {
    const { session, api } = setup();
    const warning = vi.spyOn(uiMessage, "warning");
    await vi.advanceTimersByTimeAsync(0);
    await session.saveExperience("new experience");
    expect(session.experienceDoc.value?.content).toBe("new experience");
    await session.updateRecordMeta(summary.id, { title: "Updated" });
    expect(session.records.value[0]?.title).toBe("Updated");
    vi.mocked(api.list).mockResolvedValue(
      Array.from({ length: MANUAL_REVISION_WARN_THRESHOLD }, (_, i) => ({
        ...summary,
        id: "mr_test" + i
      }))
    );
    await session.refreshBookData();
    await session.refreshBookData();
    expect(warning).toHaveBeenCalledOnce();
    expect(api.delete).not.toHaveBeenCalled();
    await session.deleteRecord("mr_test1");
    expect(session.records.value).toHaveLength(
      MANUAL_REVISION_WARN_THRESHOLD - 1
    );
  });
});

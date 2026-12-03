import {
  computed,
  createRenderer,
  defineComponent,
  nextTick,
  reactive,
  ref
} from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LongFileId,
  LongReadDocumentInput,
  LongReadDocumentResult
} from "@deepwrite/contracts";
import {
  SELECTION_PREFETCH_DELAY_MS,
  useLongEditorDocumentSession,
  type LongDocumentState
} from "./useLongEditorDocumentSession";
import type { LongWorkspaceSelection } from "../types/longWorkspace";

const renderer = createRenderer({
  patchProp: () => {},
  insert: () => {},
  remove: () => {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  parentNode: () => null,
  nextSibling: () => null
});
const apps: Array<{ unmount: () => void }> = [];
afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function selection(key: string, items = 45): LongWorkspaceSelection {
  const files = Array.from({ length: items + 1 }, (_, index) => ({
    role: index === 0 ? ("overview" as const) : ("content" as const),
    label: `${key}-${index}`,
    file: {
      id: `file_${key}_${index}` as LongFileId,
      path: `long/worldbuilding/${key}/${index}.md`,
      updatedAt: "2026-01-01T00:00:00.000Z"
    }
  }));
  return {
    key,
    root: "worldbuilding",
    worldbuildingFormat: "list",
    title: key,
    breadcrumbs: [key],
    files,
    preferredRole: "overview",
    worldbuildingItems: files.slice(1).map(({ file }, index) => ({
      id: `${key}_${index}`,
      title: `${key} ${index}`,
      order: index + 1,
      file
    }))
  };
}

async function flush() {
  for (let index = 0; index < 16; index += 1) {
    await nextTick();
    await Promise.resolve();
  }
}

function setupEditor(
  initial = selection("rules"),
  extraOptions: {
    selectionPrefetchDelayMs?: number;
    maxCleanCachedDocuments?: number;
  } = {}
) {
  const props = reactive({
    bookId: "longbook_test",
    selection: initial,
    autoSaveEnabled: false,
    locked: false
  });
  const activeFileId = ref(initial.files[0]!.file.id);
  const pendingFileId = ref<string | null>(null);
  const emit = vi.fn();
  const documentStates = ref<Record<string, LongDocumentState>>({});
  const pending: Array<{
    input: LongReadDocumentInput;
    resolve: (result: LongReadDocumentResult) => void;
    reject: (error: Error) => void;
  }> = [];
  const readDocument = vi.fn(
    (input: LongReadDocumentInput) =>
      new Promise<LongReadDocumentResult>((resolve, reject) =>
        pending.push({ input, resolve, reject })
      )
  );
  vi.stubGlobal("window", { deepwrite: { long: { readDocument } } });
  let session!: ReturnType<typeof useLongEditorDocumentSession>;
  const app = renderer.createApp(
    defineComponent({
      setup() {
        session = useLongEditorDocumentSession({
          props,
          emit,
          pendingFileId,
          documentStates,
          volumeOutlineDrafts: ref({}),
          plotPointSummaryDrafts: ref({}),
          currentSelectionFile: computed(() =>
            props.selection.files.find(
              ({ file }) => file.id === activeFileId.value
            )
          ),
          currentReadOnly: computed(() => false),
          currentDirty: computed(() => false),
          currentIsStructuredText: computed(() => false),
          currentIsWorldbuildingList: computed(
            () => props.selection.worldbuildingFormat === "list"
          ),
          viewMode: ref("edit"),
          editorInput: ref(null),
          activeWorldbuildingItemId: ref(null),
          activeBookLineVolumeId: ref(null),
          activeBookLineContentTab: ref("outline"),
          activePlotPointTab: ref("summary"),
          activeStoryPlotId: ref(null),
          saveVolumeOutline: async () => true,
          savePlotPointContent: async () => true,
          readRecoveryRecord: () => null,
          clearRecoveryRecordForKey: () => {},
          persistRecoveryForKey: () => {},
          ...extraOptions
        });
        return () => null;
      }
    })
  );
  app.mount({});
  apps.push(app);

  function finish(fileId: string) {
    const index = pending.findIndex((entry) => entry.input.fileId === fileId);
    const job = pending.splice(index, 1)[0]!;
    expect(job).toBeDefined();
    job.resolve({
      bookId: job.input.bookId,
      file: {
        id: job.input.fileId,
        path: `long/worldbuilding/${fileId}.md`,
        updatedAt: "2026-01-01T00:00:00.000Z"
      },
      content: fileId,
      offset: 0,
      totalCharacters: fileId.length,
      nextOffset: null
    });
  }
  return {
    app,
    props,
    activeFileId,
    documentStates,
    pendingFileId,
    emit,
    session,
    readDocument,
    pending,
    finish
  };
}

describe("long editor document loading", () => {
  it("publishes chapter context only for the selected, loaded tab", async () => {
    const base = selection("chapter:chapter_one", 1);
    const [body, card] = base.files;
    const editor = setupEditor({
      key: base.key,
      root: "draft",
      chapterCardId: "chapter_one",
      title: "第一章",
      breadcrumbs: [],
      files: [
        { ...body!, role: "body" },
        { ...card!, role: "card" }
      ],
      preferredRole: "body"
    });
    const bodyId = body!.file.id;
    const cardId = card!.file.id;
    await flush();
    expect(editor.emit).toHaveBeenLastCalledWith("contextChange", null);
    editor.finish(bodyId);
    await flush();
    expect(editor.emit).toHaveBeenLastCalledWith("contextChange", {
      bookId: editor.props.bookId,
      fileId: bodyId
    });

    void editor.session.prefetchActiveSelectionFiles();
    await flush();
    editor.pendingFileId.value = cardId;
    await flush();
    expect(editor.emit).toHaveBeenLastCalledWith("contextChange", null);
    editor.finish(cardId);
    await flush();
    expect(editor.emit).toHaveBeenLastCalledWith("contextChange", null);

    editor.activeFileId.value = cardId;
    editor.pendingFileId.value = null;
    await flush();
    expect(editor.emit).toHaveBeenLastCalledWith("contextChange", {
      bookId: editor.props.bookId,
      fileId: cardId
    });
  });
  it("loads visible content first and bounds speculative reads for a large list", async () => {
    const editor = setupEditor();
    await flush();
    expect(
      editor.readDocument.mock.calls.map(([input]) => input.fileId)
    ).toEqual(["file_rules_0"]);
    editor.finish("file_rules_0");
    await flush();
    expect(editor.pending.map(({ input }) => input.fileId)).toEqual([
      "file_rules_1",
      "file_rules_2"
    ]);
    expect(
      editor.documentStates.value[editor.session.stateKey("file_rules_0")]
        ?.loaded
    ).toBe(true);
  });

  it("prioritizes a clicked late item while two prefetches are in flight", async () => {
    const editor = setupEditor();
    await flush();
    editor.finish("file_rules_0");
    await flush();
    editor.activeFileId.value = "file_rules_40" as LongFileId;
    await flush();
    expect(editor.pending.map(({ input }) => input.fileId)).toEqual([
      "file_rules_1",
      "file_rules_2",
      "file_rules_40"
    ]);
    editor.finish("file_rules_1");
    await flush();
    expect(
      editor.readDocument.mock.calls.map(([input]) => input.fileId)
    ).not.toContain("file_rules_3");
    editor.finish("file_rules_40");
    await flush();
    expect(editor.session.currentState.value?.content).toBe("file_rules_40");
    expect(editor.session.isDocumentSwitchPending.value).toBe(false);
  });

  it("drops unissued reads across rapid category changes without multiplying concurrency", async () => {
    const editor = setupEditor();
    await flush();
    editor.finish("file_rules_0");
    await flush();
    editor.props.selection = selection("history");
    editor.activeFileId.value = "file_history_0" as LongFileId;
    await flush();
    editor.props.selection = selection("terms", 98);
    editor.activeFileId.value = "file_terms_0" as LongFileId;
    await flush();
    expect(editor.pending).toHaveLength(3);
    editor.finish("file_history_0");
    await flush();
    expect(editor.pending.map(({ input }) => input.fileId)).toEqual([
      "file_rules_1",
      "file_rules_2",
      "file_terms_0"
    ]);
    editor.finish("file_terms_0");
    editor.finish("file_rules_1");
    editor.finish("file_rules_2");
    await flush();
    const issued = editor.readDocument.mock.calls.map(
      ([input]) => input.fileId
    );
    expect(issued).not.toContain("file_rules_3");
    expect(issued).not.toContain("file_history_1");
    expect(editor.pending).toHaveLength(2);
    expect(editor.session.currentState.value?.content).toBe("file_terms_0");
  });

  it("puts the latest click ahead of older queued foreground reads", async () => {
    const editor = setupEditor();
    await flush();
    editor.finish("file_rules_0");
    await flush();
    for (const index of [40, 41, 42]) {
      editor.activeFileId.value = `file_rules_${index}` as LongFileId;
      await flush();
    }
    expect(editor.pending.map(({ input }) => input.fileId)).toEqual([
      "file_rules_1",
      "file_rules_2",
      "file_rules_40"
    ]);
    editor.finish("file_rules_40");
    await flush();
    expect(editor.pending.map(({ input }) => input.fileId)).toEqual([
      "file_rules_1",
      "file_rules_2",
      "file_rules_42"
    ]);
    expect(
      editor.readDocument.mock.calls.map(([input]) => input.fileId)
    ).not.toContain("file_rules_41");
  });

  it("shares an in-flight item read with foreground demand and disposes queued work", async () => {
    const editor = setupEditor();
    await flush();
    editor.finish("file_rules_0");
    await flush();
    editor.activeFileId.value = "file_rules_1" as LongFileId;
    await flush();
    expect(
      editor.readDocument.mock.calls.filter(
        ([input]) => input.fileId === "file_rules_1"
      )
    ).toHaveLength(1);
    editor.finish("file_rules_1");
    await flush();
    expect(editor.session.currentState.value?.content).toBe("file_rules_1");
    const count = editor.readDocument.mock.calls.length;
    editor.app.unmount();
    apps.pop();
    editor.pending.slice().forEach(({ input }) => editor.finish(input.fileId));
    await flush();
    expect(editor.readDocument).toHaveBeenCalledTimes(count);
  });

  it("defers sibling chapter prefetches and cancels them across rapid chapter switches", async () => {
    vi.useFakeTimers();
    const chapterSelection = (chapterId: string): LongWorkspaceSelection => {
      const base = selection(`chapter_${chapterId}`, 2);
      const [body, card, state] = base.files;
      return {
        key: `chapter:${chapterId}`,
        root: "draft",
        chapterCardId: chapterId,
        title: chapterId,
        breadcrumbs: [],
        files: [
          { ...body!, role: "body" },
          { ...card!, role: "card" },
          { ...state!, role: "character-state" }
        ],
        preferredRole: "body"
      };
    };
    const ch1 = chapterSelection("c1");
    const ch2 = chapterSelection("c2");
    const editor = setupEditor(ch1);
    await flush();
    // Only the primary body file is requested immediately; sibling files wait.
    expect(
      editor.readDocument.mock.calls.map(([input]) => input.fileId)
    ).toEqual([ch1.files[0]!.file.id]);
    editor.finish(ch1.files[0]!.file.id);
    await flush();
    await vi.advanceTimersByTimeAsync(SELECTION_PREFETCH_DELAY_MS - 50);
    expect(editor.readDocument).toHaveBeenCalledTimes(1);

    // Rapid switch to chapter 2 before delay elapses cancels chapter 1 sibling prefetch.
    editor.props.selection = ch2;
    editor.activeFileId.value = ch2.files[0]!.file.id;
    await flush();
    expect(
      editor.readDocument.mock.calls.map(([input]) => input.fileId)
    ).toEqual([ch1.files[0]!.file.id, ch2.files[0]!.file.id]);
    editor.finish(ch2.files[0]!.file.id);
    await flush();

    // After settling for the prefetch delay, chapter 2 siblings warm without touching chapter 1 siblings.
    await vi.advanceTimersByTimeAsync(SELECTION_PREFETCH_DELAY_MS);
    await flush();
    const requested = editor.readDocument.mock.calls.map(
      ([input]) => input.fileId
    );
    expect(requested).not.toContain(ch1.files[1]!.file.id);
    expect(requested).toContain(ch2.files[1]!.file.id);
    expect(requested).toContain(ch2.files[2]!.file.id);
  });

  it("evicts oldest clean inactive documents beyond the LRU budget without evicting dirty or active files", async () => {
    const chapterSelection = (index: number): LongWorkspaceSelection => {
      const fileId = `file_lru_${index}` as LongFileId;
      return {
        key: `chapter:c_${index}`,
        root: "draft",
        chapterCardId: `c_${index}`,
        title: `第${index}章`,
        breadcrumbs: [],
        files: [
          {
            role: "body",
            label: "正文",
            file: {
              id: fileId,
              path: `chapters/c_${index}/body.md`,
              updatedAt: "2026-01-01T00:00:00.000Z"
            }
          }
        ],
        preferredRole: "body"
      };
    };
    const editor = setupEditor(chapterSelection(1), {
      selectionPrefetchDelayMs: 0,
      maxCleanCachedDocuments: 3
    });
    await flush();
    editor.finish("file_lru_1");
    await flush();
    // Mark chapter 1 dirty so it must NEVER be evicted.
    const key1 = editor.session.stateKey("file_lru_1");
    editor.documentStates.value[key1]!.content = "dirty draft";

    for (const index of [2, 3, 4, 5]) {
      const next = chapterSelection(index);
      editor.props.selection = next;
      editor.activeFileId.value = next.files[0]!.file.id;
      await flush();
      editor.finish(`file_lru_${index}`);
      await flush();
    }

    const cachedKeys = Object.keys(editor.documentStates.value);
    // Chapter 1 (dirty) and chapters 3, 4, 5 (3 most recent clean) stay; chapter 2 (oldest clean) is evicted.
    expect(cachedKeys).toContain(editor.session.stateKey("file_lru_1"));
    expect(cachedKeys).not.toContain(editor.session.stateKey("file_lru_2"));
    expect(cachedKeys).toContain(editor.session.stateKey("file_lru_3"));
    expect(cachedKeys).toContain(editor.session.stateKey("file_lru_4"));
    expect(cachedKeys).toContain(editor.session.stateKey("file_lru_5"));
  });
});

// @vitest-environment deepwrite-renderer
import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LongFileId } from "@deepwrite/contracts";
import type { LongDocumentState } from "./useLongEditorDocumentSession";
import { countDocumentCharacters } from "../utils/bookImageText";
import { useEditorComposition } from "./useEditorComposition";
import { useLongEditorHistory } from "./useLongEditorHistory";
import {
  RECOVERY_BEFOREUNLOAD_INDEX_KEY,
  RECOVERY_WRITE_DEBOUNCE_MS,
  useLongEditorRecovery,
  type LongEditorRecoveryAsyncStore
} from "./useLongEditorRecovery";

const prevLocalStorage = globalThis.localStorage;
const prevWindow = globalThis.window;

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(globalThis, "localStorage", {
    value: prevLocalStorage,
    configurable: true,
    writable: true
  });
  Object.defineProperty(globalThis, "window", {
    value: prevWindow,
    configurable: true,
    writable: true
  });
});

describe("useLongEditorHistory & useLongEditorRecovery", () => {
  it("tracks character count incrementally and reconciles image syntax transitions", () => {
    const initial = "第一章内容";
    const docKey = "longbook_wc\u0000file_body";
    const file = {
      id: "file_body" as LongFileId,
      path: "long/chapters/chapter_1/body.md",
      updatedAt: "2026-08-14T08:00:00.000Z"
    };
    const documentStates = ref<Record<string, LongDocumentState>>({
      [docKey]: {
        bookId: "longbook_wc",
        file,
        content: initial,
        savedContent: initial,
        loaded: true,
        loading: false,
        saving: false,
        loadError: null
      }
    });
    const currentVisibleContent = computed(
      () => documentStates.value[docKey]!.content
    );
    const characterCount = ref(countDocumentCharacters(initial));

    const history = useLongEditorHistory({
      documentStates,
      currentState: computed(() => documentStates.value[docKey]),
      currentSelectionFile: computed(() => ({
        role: "body" as const,
        label: "正文",
        file
      })),
      currentVisibleContent,
      currentReadOnly: computed(() => false),
      isDocumentContentBusy: computed(() => false),
      isDocumentSwitchPending: computed(() => false),
      canUseTextTools: computed(() => true),
      viewMode: ref("edit"),
      editorInput: ref(null),
      composition: useEditorComposition(),
      characterCount,
      stateKey: () => docKey,
      updateVisibleContent: (next) => {
        documentStates.value[docKey]!.content = next;
      },
      scrollEditorToRange: () => {},
      clearRecoveryRecordForKey: () => {},
      scheduleRecoveryWrite: () => {}
    });

    history.syncVisibleCharacterCount(initial);
    expect(characterCount.value).toBe(5);

    const next = `${initial}新增三字`;
    const delta = history.recordProgrammaticChange(next, {
      start: next.length,
      end: next.length
    });
    documentStates.value[docKey]!.content = next;
    history.updateVisibleCharacterCount(next, delta);
    expect(characterCount.value).toBe(9);
    // Subsequent post-flush sync for the same content is a no-op.
    history.syncVisibleCharacterCount(next);
    expect(characterCount.value).toBe(9);

    // Introducing book-image markdown syntax triggers accurate recount.
    const withImage = `${next}\n![插图](.deepwrite/images/book-img.png)`;
    documentStates.value[docKey]!.content = withImage;
    history.syncVisibleCharacterCount(withImage);
    expect(characterCount.value).toBe(countDocumentCharacters(withImage));
  });

  it("writes slim v3 recovery records without savedContent and still parses legacy v2 records", () => {
    expect(RECOVERY_WRITE_DEBOUNCE_MS).toBeGreaterThanOrEqual(1000);
    const backing = new Map<string, string>();
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value);
      },
      removeItem: (key: string) => {
        backing.delete(key);
      }
    };
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: storage },
      configurable: true,
      writable: true
    });

    const fileId = "file_chapter_1:body" as LongFileId;
    const docKey = `longbook_rec\u0000${fileId}`;
    const documentStates = ref({
      [docKey]: {
        bookId: "longbook_rec",
        file: {
          id: fileId,
          path: "long/chapters/chapter_1/body.md",
          updatedAt: "2026-08-14T08:00:00.000Z"
        },
        content: "未保存的新内容",
        savedContent: "旧的已保存内容".repeat(20),
        loaded: true
      }
    });

    const recovery = useLongEditorRecovery({
      documentStates,
      hasUnsavedChanges: computed(() => true)
    });

    recovery.persistRecoveryForKey(docKey);
    const raw = backing.get(
      recovery.recoveryStorageKey("longbook_rec", fileId)
    )!;
    const parsedJson = JSON.parse(raw) as Record<string, unknown>;
    expect(parsedJson.schemaVersion).toBe(3);
    expect(parsedJson).not.toHaveProperty("savedContent");
    expect(recovery.readRecoveryRecord("longbook_rec", fileId)).toMatchObject({
      schemaVersion: 3,
      content: "未保存的新内容"
    });

    const legacyV2 = JSON.stringify({
      schemaVersion: 2,
      bookId: "longbook_rec",
      fileId,
      filePath: "long/chapters/chapter_1/body.md",
      content: "旧版恢复内容",
      savedContent: "旧版基线",
      timestamp: Date.now()
    });
    expect(
      recovery.parseStoredRecovery(legacyV2, "longbook_rec", fileId)
    ).toMatchObject({
      schemaVersion: 2,
      content: "旧版恢复内容",
      savedContent: "旧版基线"
    });
  });

  it.each([
    "failed",
    "superseded",
    "superseded-success",
    "reordered",
    "second-failed",
    "cleared"
  ] as const)(
    "preserves the latest recoverable revision when an async write is %s",
    async (scenario) => {
      const backing = new Map<string, string>();
      const storage = {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => backing.set(key, value),
        removeItem: (key: string) => backing.delete(key)
      };
      vi.stubGlobal("window", { localStorage: storage });
      vi.stubGlobal("localStorage", storage);
      let releaseWrite!: () => void;
      let signalStarted!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      let asyncRecord: string | null = null;
      const asyncStore: LongEditorRecoveryAsyncStore = {
        get: async () => asyncRecord,
        set: async (_key, value) => {
          if (value.includes("first-large")) {
            signalStarted();
            await gate;
            if (scenario === "failed" || scenario === "superseded")
              throw new Error("quota");
          }
          if (scenario === "second-failed" && value.includes("second-large")) {
            throw new Error("quota");
          }
          asyncRecord = value;
        },
        remove: async () => {
          asyncRecord = null;
        }
      };
      const fileId = "file_chapter_1:body" as LongFileId;
      const key = "book\u0000" + fileId;
      const doc = ref({
        [key]: {
          bookId: "book",
          file: { id: fileId, path: "body.md", updatedAt: "" },
          content: "small backup",
          savedContent: "",
          loaded: true
        }
      });
      const recovery = useLongEditorRecovery({
        documentStates: doc,
        hasUnsavedChanges: computed(() => true),
        asyncStore,
        syncMaxCharacters: 8192
      });
      const save = (content: string) => {
        doc.value[key]!.content = content;
        recovery.persistRecoveryForKey(key);
      };
      const read = () => recovery.readRecoveryRecordAsync("book", fileId);
      save("small backup");
      await read();
      const firstLarge = "first-large" + "x".repeat(12000);
      save(firstLarge);
      await started;
      const secondLarge = "second-large" + "x".repeat(12000);
      if (scenario === "superseded" || scenario === "superseded-success")
        save("latest small");
      if (scenario === "reordered" || scenario === "second-failed")
        save(secondLarge);
      if (scenario === "cleared")
        recovery.clearRecoveryRecordForKey(key, "book", fileId);
      releaseWrite();
      expect((await read())?.content).toBe(
        {
          failed: "small backup",
          superseded: "latest small",
          "superseded-success": "latest small",
          reordered: secondLarge,
          "second-failed": firstLarge,
          cleared: undefined
        }[scenario]
      );
    }
  );

  it("offloads oversized recovery documents to async store, reads back legacy localStorage, and writes only a lightweight index on beforeunload", async () => {
    const syncBacking = new Map<string, string>();
    const setItem = vi.fn((key: string, value: string) => {
      syncBacking.set(key, value);
    });
    const storage = {
      getItem: (key: string) => syncBacking.get(key) ?? null,
      setItem,
      removeItem: (key: string) => {
        syncBacking.delete(key);
      }
    };
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: storage },
      configurable: true,
      writable: true
    });

    const asyncBacking = new Map<string, string>();
    const asyncStore: LongEditorRecoveryAsyncStore = {
      get: vi.fn(async (key) => asyncBacking.get(key) ?? null),
      set: vi.fn(async (key, value) => {
        asyncBacking.set(key, value);
      }),
      remove: vi.fn(async (key) => {
        asyncBacking.delete(key);
      })
    };

    const fileId = "file_chapter_big:body" as LongFileId;
    const docKey = `longbook_big\u0000${fileId}`;
    const largeContent = "正".repeat(12_000);
    const documentStates = ref({
      [docKey]: {
        bookId: "longbook_big",
        file: {
          id: fileId,
          path: "long/chapters/chapter_big/body.md",
          updatedAt: "2026-08-14T08:00:00.000Z"
        },
        content: largeContent,
        savedContent: "",
        loaded: true
      }
    });

    const recovery = useLongEditorRecovery({
      documentStates,
      hasUnsavedChanges: computed(() => true),
      asyncStore,
      syncMaxCharacters: 8_192
    });

    // Legacy localStorage record is still readable via readRecoveryRecordAsync.
    const storageKey = recovery.recoveryStorageKey("longbook_big", fileId);
    syncBacking.set(
      storageKey,
      JSON.stringify({
        schemaVersion: 2,
        bookId: "longbook_big",
        fileId,
        filePath: "long/chapters/chapter_big/body.md",
        content: "旧版同步恢复内容",
        savedContent: "",
        timestamp: Date.now() - 10_000
      })
    );
    expect(
      await recovery.readRecoveryRecordAsync("longbook_big", fileId)
    ).toMatchObject({
      schemaVersion: 2,
      content: "旧版同步恢复内容"
    });

    // Oversized write offloads to asyncStore and does NOT write the full body to sync localStorage.
    setItem.mockClear();
    recovery.persistRecoveryForKey(docKey);
    const persisted = await recovery.readRecoveryRecordAsync(
      "longbook_big",
      fileId
    );
    expect(setItem).not.toHaveBeenCalled();
    expect(syncBacking.has(storageKey)).toBe(false);
    expect(asyncBacking.has(storageKey)).toBe(true);
    expect(persisted).toMatchObject({
      schemaVersion: 3,
      content: largeContent
    });

    // beforeunload writes ONLY the compact dirty index, never serializing the large content into localStorage.
    setItem.mockClear();
    const unloadEvent = {
      preventDefault: vi.fn(),
      returnValue: undefined as unknown
    } as unknown as BeforeUnloadEvent;
    recovery.handleBeforeUnload(unloadEvent);
    expect(unloadEvent.preventDefault).toHaveBeenCalledOnce();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls[0]![0]).toBe(RECOVERY_BEFOREUNLOAD_INDEX_KEY);
    const indexPayload = JSON.parse(setItem.mock.calls[0]![1] as string);
    expect(indexPayload.entries).toEqual([
      {
        bookId: "longbook_big",
        fileId,
        filePath: "long/chapters/chapter_big/body.md",
        contentLength: largeContent.length
      }
    ]);
    expect(setItem.mock.calls[0]![1].length).toBeLessThan(512);
  });
});

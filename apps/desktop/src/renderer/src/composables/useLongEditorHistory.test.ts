// @vitest-environment deepwrite-renderer
import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LongFileId } from "@deepwrite/contracts";
import type { LongDocumentState } from "./useLongEditorDocumentSession";
import { countDocumentCharacters } from "../utils/bookImageText";
import { useEditorComposition } from "./useEditorComposition";
import { useLongEditorHistory } from "./useLongEditorHistory";
import {
  RECOVERY_WRITE_DEBOUNCE_MS,
  useLongEditorRecovery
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
});

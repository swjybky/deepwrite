// @vitest-environment deepwrite-renderer
import type {
  DeepWriteApi,
  LongFileId,
  LongWorkspaceFileReference,
  LongWriteDocumentResult,
  MysteryBookSummary,
  MysteryDocumentTarget
} from "@deepwrite/contracts";
import { createRenderer, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorDraftState, WorkspaceDocument } from "../types/workspace";
import {
  FLOATING_WINDOW_DEFAULT_HEIGHT,
  FLOATING_WINDOW_DEFAULT_WIDTH,
  type FloatingDocumentWindow
} from "./floatingDocuments";
import {
  createFloatingDocumentSync,
  longSyncKey,
  mysterySyncKey
} from "./floatingDocumentSync";
import {
  useFloatingDocumentSession,
  type FloatingCatalogHostPort,
  type FloatingLongHostPort,
  type FloatingMysteryHostPort,
  type UseFloatingDocumentSessionOptions
} from "./useFloatingDocumentSession";

function noop() {}

const { render } = createRenderer({
  createElement: (type) => ({ type }),
  createText: (text) => ({ text }),
  createComment: (text) => ({ text }),
  setText: noop,
  setElementText: noop,
  patchProp: noop,
  insert: noop,
  remove: noop,
  parentNode: () => null,
  nextSibling: () => null
});

function mountSession(options: UseFloatingDocumentSessionOptions) {
  let session!: ReturnType<typeof useFloatingDocumentSession>;
  const Comp = defineComponent({
    setup() {
      session = useFloatingDocumentSession(options);
      return () => h("div");
    }
  });
  const root = { type: "root" };
  render(h(Comp), root as never);
  return {
    session,
    unmount() {
      render(null, root as never);
    }
  };
}

function makeCatalogHost(overrides: Partial<FloatingCatalogHostPort> = {}) {
  const docs = ref<Record<string, WorkspaceDocument>>({
    "doc-1": {
      id: "doc-1",
      domain: "creation",
      workspaceType: "short",
      workspaceId: "book-1",
      title: "第一章",
      eyebrow: "测试短篇",
      path: ["测试短篇", "第一章"],
      content: "磁盘初稿",
      catalogDocumentId: "doc-1"
    }
  });
  const drafts = ref<Record<string, EditorDraftState>>({});
  const onLiveChange = vi.fn(
    (payload: { id: string; title: string; content: string }) => {
      drafts.value = {
        ...drafts.value,
        [payload.id]: {
          title: payload.title,
          content: payload.content,
          dirty: true
        }
      };
    }
  );
  const flushAutoSave = vi.fn(async () => {});
  const host: FloatingCatalogHostPort = {
    getDocument: (id) => docs.value[id],
    getDraft: (id) => drafts.value[id],
    isSaving: () => false,
    isLocked: () => false,
    ensureLoaded: async (doc) => doc,
    onLiveChange,
    onCompositionChange: vi.fn(),
    saveNow: vi.fn(),
    flushAutoSave,
    ...overrides
  };
  return { host, docs, drafts, onLiveChange, flushAutoSave };
}

const noopLongHost: FloatingLongHostPort = {
  isBookLocked: () => false,
  onDocumentSaved: async () => {}
};

const noopMysteryHost: FloatingMysteryHostPort = {
  isBookLocked: () => false,
  onDocumentSaved: async () => {}
};

const originalWindow = globalThis.window;

afterEach(() => {
  vi.useRealTimers();
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
  } else {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true
    });
  }
});

describe("useFloatingDocumentSession", () => {
  it("keeps catalog document synced bidirectionally with drafts and flushes on close", async () => {
    const { host, drafts, onLiveChange, flushAutoSave } = makeCatalogHost();
    const externalReplaced = vi.fn();
    const win: FloatingDocumentWindow = {
      key: "catalog:doc-1",
      source: { kind: "catalog", documentId: "doc-1" },
      title: "第一章",
      subtitle: "测试短篇",
      readOnly: false,
      rect: {
        x: 100,
        y: 100,
        width: FLOATING_WINDOW_DEFAULT_WIDTH,
        height: FLOATING_WINDOW_DEFAULT_HEIGHT
      },
      zIndex: 80
    };

    const mounted = mountSession({
      window: () => win,
      autoSaveEnabled: () => true,
      catalogHost: host,
      longHost: noopLongHost,
      mysteryHost: noopMysteryHost,
      isComposing: () => false,
      resetComposition: noop,
      onExternalContentReplaced: externalReplaced
    });

    try {
      await nextTick();
      expect(mounted.session.content.value).toBe("磁盘初稿");
      expect(mounted.session.isDirty.value).toBe(false);

      // Edit inside floating window -> updates host draft live
      mounted.session.applyContentUpdate("浮窗修改稿");
      expect(onLiveChange).toHaveBeenCalledWith({
        id: "doc-1",
        title: "第一章",
        content: "浮窗修改稿"
      });
      expect(mounted.session.isDirty.value).toBe(true);

      // Edit inside main editor -> updates floating window content
      drafts.value = {
        "doc-1": { title: "第一章", content: "主编辑器继续输入", dirty: true }
      };
      await nextTick();
      expect(mounted.session.content.value).toBe("主编辑器继续输入");
      expect(externalReplaced).toHaveBeenCalled();

      await mounted.session.flushBeforeClose();
      expect(flushAutoSave).toHaveBeenCalledWith("doc-1");
    } finally {
      mounted.unmount();
    }
  });

  it("debounces long writes, avoids duplicate writes when peer saved first, and flushes on close", async () => {
    vi.useFakeTimers();
    const sync = createFloatingDocumentSync();
    const fileId = "file_ch1:body" as LongFileId;
    const key = longSyncKey("long-1", fileId);
    const fileRef: LongWorkspaceFileReference = {
      id: fileId,
      path: "chapters/001.md",
      updatedAt: "2026-12-03T00:00:00Z"
    };

    let diskContent = "初始长篇内容";
    const writeDocument = vi.fn(
      async ({
        content
      }: {
        bookId: string;
        fileId: LongFileId;
        content: string;
      }) => {
        diskContent = content;
        return {
          bookId: "long-1",
          file: { ...fileRef, updatedAt: "2026-12-03T00:01:00Z" }
        } as unknown as LongWriteDocumentResult;
      }
    );
    const readDocument = vi.fn(async () => ({
      file: fileRef,
      content: diskContent,
      nextOffset: null,
      totalCharacters: diskContent.length
    }));
    Object.defineProperty(globalThis, "window", {
      value: {
        deepwrite: {
          long: { readDocument, writeDocument }
        } as unknown as DeepWriteApi
      },
      configurable: true,
      writable: true
    });

    const onDocumentSaved = vi.fn(async () => {});
    const { host } = makeCatalogHost();
    const win: FloatingDocumentWindow = {
      key: `long:${key}`,
      source: { kind: "long", bookId: "long-1", fileId },
      title: "第一章 正文",
      subtitle: "长篇书",
      readOnly: false,
      rect: {
        x: 100,
        y: 100,
        width: FLOATING_WINDOW_DEFAULT_WIDTH,
        height: FLOATING_WINDOW_DEFAULT_HEIGHT
      },
      zIndex: 80
    };

    const peerEvents: string[] = [];
    const unsubPeer = sync.subscribeLong(key, "main-peer", (event) => {
      if (event.type === "live") peerEvents.push(event.content);
    });

    const mounted = mountSession({
      window: () => win,
      autoSaveEnabled: () => true,
      catalogHost: host,
      longHost: { isBookLocked: () => false, onDocumentSaved },
      mysteryHost: noopMysteryHost,
      isComposing: () => false,
      resetComposition: noop,
      onExternalContentReplaced: noop,
      sync
    });

    try {
      await vi.waitFor(() => {
        expect(mounted.session.loaded.value).toBe(true);
      });
      expect(mounted.session.content.value).toBe("初始长篇内容");

      // Edit in float -> broadcasts live, auto-saves after 800ms
      mounted.session.applyContentUpdate("第一段改稿");
      expect(peerEvents).toEqual(["第一段改稿"]);
      expect(mounted.session.isDirty.value).toBe(true);

      await vi.advanceTimersByTimeAsync(800);
      expect(writeDocument).toHaveBeenCalledTimes(1);
      expect(onDocumentSaved).toHaveBeenCalledTimes(1);
      expect(mounted.session.isDirty.value).toBe(false);

      // Edit again, then peer saves identical content before float flush
      mounted.session.applyContentUpdate("第二段同步稿");
      sync.publishLongSaved({
        key,
        senderId: "main-peer",
        bookId: "long-1",
        fileId,
        content: "第二段同步稿",
        result: {
          bookId: "long-1",
          file: { ...fileRef, updatedAt: "2026-12-03T00:02:00Z" }
        } as unknown as LongWriteDocumentResult
      });
      await mounted.session.flushBeforeClose();
      expect(writeDocument).toHaveBeenCalledTimes(1);

      // Dirty content still unsaved when closing -> flushBeforeClose persists it
      mounted.session.applyContentUpdate("关闭前最后编辑");
      await mounted.session.flushBeforeClose();
      expect(writeDocument).toHaveBeenCalledTimes(2);
      expect(diskContent).toBe("关闭前最后编辑");
    } finally {
      unsubPeer();
      mounted.unmount();
    }
  });

  it("uses latest synced mystery revision across saves and flushes before close", async () => {
    const sync = createFloatingDocumentSync();
    const target: MysteryDocumentTarget = {
      kind: "truth_doc",
      docId: "core_truth"
    };
    const key = mysterySyncKey("mystery-1", target);
    const summary = { id: "mystery-1" } as MysteryBookSummary;

    let disk = { content: "真相初稿", revision: "rev-1" };
    const writeDocument = vi.fn(
      async ({
        content,
        expectedRevision
      }: {
        bookId: string;
        target: MysteryDocumentTarget;
        content: string;
        expectedRevision: string;
      }) => {
        if (expectedRevision !== disk.revision) {
          throw { code: "mystery.conflict", message: "conflict" };
        }
        disk = { content, revision: "rev-3" };
        return { revision: "rev-3", summary };
      }
    );
    Object.defineProperty(globalThis, "window", {
      value: {
        deepwrite: {
          mystery: {
            readDocument: vi.fn(async () => disk),
            writeDocument
          }
        } as unknown as DeepWriteApi
      },
      configurable: true,
      writable: true
    });

    const onDocumentSaved = vi.fn(async () => {});
    const { host } = makeCatalogHost();
    const win: FloatingDocumentWindow = {
      key: `mystery:${key}`,
      source: { kind: "mystery", bookId: "mystery-1", target },
      title: "核心真相",
      subtitle: "推理本",
      readOnly: false,
      rect: {
        x: 100,
        y: 100,
        width: FLOATING_WINDOW_DEFAULT_WIDTH,
        height: FLOATING_WINDOW_DEFAULT_HEIGHT
      },
      zIndex: 80
    };

    const mounted = mountSession({
      window: () => win,
      autoSaveEnabled: () => true,
      initialSeed: {
        loaded: true,
        content: "真相初稿",
        savedContent: "真相初稿",
        revision: "rev-1"
      },
      catalogHost: host,
      longHost: noopLongHost,
      mysteryHost: { isBookLocked: () => false, onDocumentSaved },
      isComposing: () => false,
      resetComposition: noop,
      onExternalContentReplaced: noop,
      sync
    });

    try {
      await nextTick();
      // Peer saves a new version -> disk advances to rev-2
      disk = { content: "主窗口保存稿", revision: "rev-2" };
      sync.publishMysterySaved({
        key,
        senderId: "main-peer",
        bookId: "mystery-1",
        target,
        content: "主窗口保存稿",
        revision: "rev-2",
        summary
      });

      mounted.session.applyContentUpdate("浮窗补充线索");
      await mounted.session.flushBeforeClose();

      expect(writeDocument).toHaveBeenCalledWith({
        bookId: "mystery-1",
        target,
        content: "浮窗补充线索",
        expectedRevision: "rev-2"
      });
      expect(disk).toEqual({ content: "浮窗补充线索", revision: "rev-3" });
      expect(onDocumentSaved).toHaveBeenCalledWith("mystery-1", summary);
    } finally {
      mounted.unmount();
    }
  });
});

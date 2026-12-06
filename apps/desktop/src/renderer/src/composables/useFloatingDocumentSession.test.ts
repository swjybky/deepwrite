// @vitest-environment deepwrite-renderer
import type {
  DeepWriteApi,
  LongFileId,
  LongWorkspaceFileReference,
  LongWriteDocumentResult,
  MysteryBookSummary,
  MysteryDocumentTarget,
  RendererBeforeCloseContext
} from "@deepwrite/contracts";
import { createRenderer, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { settleUiConfirm, uiConfirmRequest } from "../ui-confirm";
import {
  useFloatingDocuments,
  canCloseFloatingDocument
} from "./useFloatingDocuments";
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

function mountFloatingWindows() {
  let windows!: ReturnType<typeof useFloatingDocuments>;
  const root = { type: "root" };
  const owner = defineComponent({
    setup() {
      windows = useFloatingDocuments({
        viewport: () => ({ width: 1280, height: 800 })
      });
      return () => h("div");
    }
  });
  render(h(owner), root as never);
  return { windows, unmount: () => render(null, root as never) };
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
  const flushAutoSave = vi.fn(async (id: string) => {
    const draft = drafts.value[id];
    const document = docs.value[id];
    if (draft && document) {
      docs.value = {
        ...docs.value,
        [id]: { ...document, title: draft.title, content: draft.content }
      };
      drafts.value = { ...drafts.value, [id]: { ...draft, dirty: false } };
    }
  });
  const host: FloatingCatalogHostPort = {
    getDocument: (id) => docs.value[id],
    getDraft: (id) => drafts.value[id],
    isSaving: () => false,
    isLocked: () => false,
    ensureLoaded: async (doc) => doc,
    onLiveChange,
    onCompositionChange: vi.fn(),
    saveNow: vi.fn(async () => {}),
    drainSaves: async () => {},
    discardDraft: vi.fn(),
    isConflicted: () => false,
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
  vi.unstubAllGlobals();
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

function mysteryFixture(autoSave: boolean) {
  const target: MysteryDocumentTarget = {
    kind: "truth_doc",
    docId: "core_truth"
  };
  const bookId = "mystery-guard";
  const key = mysterySyncKey(bookId, target);
  const sync = createFloatingDocumentSync();
  let disk = { content: "original", revision: "rev1" };
  const write = vi.fn(
    async ({
      content,
      expectedRevision
    }: {
      content: string;
      expectedRevision: string;
    }) => {
      if (expectedRevision !== disk.revision)
        throw { code: "mystery.conflict", message: "conflict" };
      disk = { content, revision: "rev2" };
      return { revision: disk.revision };
    }
  );
  vi.stubGlobal("window", {
    deepwrite: {
      mystery: { writeDocument: write, readDocument: async () => disk }
    },
    addEventListener: noop,
    removeEventListener: noop
  });
  const win: FloatingDocumentWindow = {
    key,
    source: { kind: "mystery", bookId, target },
    title: "Truth",
    subtitle: "",
    readOnly: false,
    rect: { x: 0, y: 0, width: 400, height: 400 },
    zIndex: 80
  };
  function open() {
    return mountSession({
      window: () => win,
      autoSaveEnabled: () => autoSave,
      isComposing: () => false,
      onExternalContentReplaced: noop,
      longHost: noopLongHost,
      mysteryHost: noopMysteryHost,
      catalogHost: makeCatalogHost().host,
      sync
    });
  }
  return {
    open,
    write,
    key,
    sync,
    disk: () => disk,
    externalWrite() {
      disk = { content: "external", revision: "rev2" };
    }
  };
}

describe("useFloatingDocumentSession", () => {
  it.each(["confirm", "alternative"] as const)(
    "keeps manual drafts until an explicit %s decision and reopens from disk",
    async (decision) => {
      const f = mysteryFixture(false);
      const view = f.open();
      await nextTick();
      view.session.applyContentUpdate("latest draft");
      const first = view.session.flushBeforeClose();
      expect(view.session.flushBeforeClose()).toBe(first);
      expect(uiConfirmRequest.value?.alternativeLabel).toBeTruthy();
      settleUiConfirm("cancel");
      expect(await first).toBe("cancelled");
      expect(view.session.content.value).toBe("latest draft");
      expect(f.write).not.toHaveBeenCalled();

      const second = view.session.flushBeforeClose();
      settleUiConfirm(decision);
      const result = await second;
      expect(result).toBe(decision === "confirm" ? "saved" : "discarded");
      expect(canCloseFloatingDocument(result)).toBe(true);
      expect(view.session.hasPendingChanges()).toBe(false);
      expect(f.write).toHaveBeenCalledTimes(decision === "confirm" ? 1 : 0);
      view.unmount();
      expect(f.sync.getMysterySnapshot(f.key)).toBeUndefined();
      const reopened = f.open();
      await nextTick();
      expect(reopened.session.content.value).toBe(
        decision === "confirm" ? "latest draft" : "original"
      );
      reopened.unmount();
    }
  );

  it("reveals a manual-save confirmation, cancels it with the handshake, and keeps the draft editable", async () => {
    const f = mysteryFixture(false);
    const view = f.open();
    await nextTick();
    view.session.applyContentUpdate("latest draft");
    let cancelled = false;
    let notifyCancelled: (() => void) | undefined;
    const context: RendererBeforeCloseContext = {
      isCancelled: () => cancelled,
      onCancelled(listener) {
        notifyCancelled = listener;
        return () => {
          notifyCancelled = undefined;
        };
      },
      reveal: vi.fn(async () => undefined)
    };
    try {
      const first = view.session.flushBeforeClose(context);
      await vi.waitFor(() => expect(uiConfirmRequest.value).toBeTruthy());
      expect(context.reveal).toHaveBeenCalledOnce();
      cancelled = true;
      notifyCancelled?.();
      await expect(first).resolves.toBe("cancelled");
      expect(uiConfirmRequest.value).toBeNull();
      expect(f.write).not.toHaveBeenCalled();
      expect(view.session.content.value).toBe("latest draft");
      view.session.applyContentUpdate("edited after cancel");
      const second = view.session.flushBeforeClose();
      settleUiConfirm("confirm");
      await expect(second).resolves.toBe("saved");
      expect(f.disk().content).toBe("edited after cancel");
    } finally {
      view.unmount();
    }
  });

  it.each(["conflict", "failed"] as const)(
    "keeps the last draft editable and rejects application exit on %s",
    async (failure) => {
      const f = mysteryFixture(true);
      const view = f.open();
      await nextTick();
      view.session.applyContentUpdate("latest draft");
      if (failure === "conflict") f.externalWrite();
      else f.write.mockRejectedValue(new Error("disk full"));

      const result = await view.session.flushBeforeClose();
      expect(result).toBe(failure);
      expect(canCloseFloatingDocument(result)).toBe(false);
      const { windows, unmount } = mountFloatingWindows();
      windows.registerFlushHandler(f.key, view.session);
      try {
        await expect(windows.flushAll()).resolves.toBe(failure);
        expect(view.session.isDirty.value).toBe(true);
        expect(f.sync.getMysterySnapshot(f.key)?.content).toBe("latest draft");
        expect(f.disk().content).toBe(
          failure === "conflict" ? "external" : "original"
        );
        view.session.applyContentUpdate("still editable");
        expect(view.session.content.value).toBe("still editable");
      } finally {
        unmount();
        view.unmount();
      }
    }
  );

  it("blocks closing when input changes before the save acknowledgement", async () => {
    const f = mysteryFixture(true);
    const view = f.open();
    await nextTick();
    view.session.applyContentUpdate("submitted");
    let acknowledge!: () => void;
    f.write.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        acknowledge = resolve;
      });
      return { revision: "rev2" };
    });
    const closing = view.session.flushBeforeClose();
    await vi.waitFor(() => expect(f.write).toHaveBeenCalledOnce());
    view.session.applyContentUpdate("newer");
    acknowledge();
    expect(await closing).toBe("changed");
    expect(view.session.content.value).toBe("newer");
    expect(view.session.hasPendingChanges()).toBe(true);
    view.unmount();
  });

  it.each([true, false])(
    "preserves a removed catalog document after its host also drops the draft (autosave %s)",
    async (autoSave) => {
      const { host, docs, drafts } = makeCatalogHost();
      const { windows, unmount } = mountFloatingWindows();
      const opened = windows.openFloating({
        source: { kind: "catalog", documentId: "doc-1" },
        title: "draft"
      });
      if (opened.status !== "opened")
        throw new Error("expected floating document");
      const view = mountSession({
        window: () => opened.window,
        autoSaveEnabled: () => autoSave,
        isComposing: () => false,
        onExternalContentReplaced: noop,
        longHost: noopLongHost,
        mysteryHost: noopMysteryHost,
        catalogHost: host
      });
      windows.registerFlushHandler(opened.window.key, view.session);
      await nextTick();
      view.session.applyContentUpdate("copy this draft");
      // A catalog reload prunes the host draft and the resource together.
      drafts.value = {};
      docs.value = {};
      windows.closeWhere(() => true);
      await nextTick();
      expect(windows.windows.value).toHaveLength(1);
      expect(view.session.content.value).toBe("copy this draft");
      expect(view.session.effectiveReadOnly.value).toBe(true);
      const cancel = view.session.flushBeforeClose();
      await vi.waitFor(() => expect(uiConfirmRequest.value).toBeTruthy());
      settleUiConfirm("cancel");
      expect(await cancel).toBe("cancelled");
      windows.closeFloating(opened.window.key);
      expect(windows.windows.value).toHaveLength(1);
      const discard = view.session.flushBeforeClose();
      await vi.waitFor(() => expect(uiConfirmRequest.value).toBeTruthy());
      settleUiConfirm("confirm");
      expect(await discard).toBe("discarded");
      windows.closeFloating(opened.window.key);
      expect(windows.windows.value).toHaveLength(0);
      expect(host.saveNow).not.toHaveBeenCalled();
      expect(host.flushAutoSave).not.toHaveBeenCalled();
      view.unmount();
      unmount();
    }
  );

  it("closes an unmodified removed source when its view registers", async () => {
    const f = mysteryFixture(true);
    const view = f.open();
    const { windows, unmount } = mountFloatingWindows();
    const opened = windows.openFloating({
      source: {
        kind: "mystery",
        bookId: "mystery-guard",
        target: { kind: "truth_doc", docId: "core_truth" }
      },
      title: "Truth"
    });
    if (opened.status !== "opened")
      throw new Error("expected floating document");
    windows.closeWhere(() => true);
    windows.registerFlushHandler(opened.window.key, view.session);
    expect(windows.windows.value).toHaveLength(0);
    expect(uiConfirmRequest.value).toBeNull();
    view.unmount();
    unmount();
  });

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

      expect(await mounted.session.flushBeforeClose()).toBe("saved");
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

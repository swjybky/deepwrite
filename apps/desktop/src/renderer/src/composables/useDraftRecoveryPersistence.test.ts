import type { CatalogDraftRecovery } from "@deepwrite/contracts";
import { shallowRef } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorDraftState } from "../types/workspace";
import { useDraftRecoveryPersistence } from "./useDraftRecoveryPersistence";

const NOW = Date.parse("2026-08-14T08:00:00.000Z");

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function draft(
  title: string,
  recoveryUpdatedAt = "2026-08-14T07:00:00.000Z"
): EditorDraftState {
  return {
    title,
    content: `${title}正文`,
    dirty: true,
    recoveryUpdatedAt
  };
}

function recovery(
  title: string,
  recoveryUpdatedAt = "2026-08-14T07:00:00.000Z"
): CatalogDraftRecovery[string] {
  return {
    title,
    content: `${title}正文`,
    dirty: true,
    recoveryUpdatedAt
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("draft recovery persistence", () => {
  it("vetoes native unload for a draft edited after the last acknowledged flush", async () => {
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const saveDraftRecovery = vi.fn(async () => undefined);
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({ loadDraftRecovery: async () => ({}), saveDraftRecovery }),
      warning: vi.fn()
    });
    await persistence.load();
    await persistence.flush({ strict: true });
    drafts.value = { chapter: draft("new draft after close acknowledgement") };
    const event = { preventDefault: vi.fn(), returnValue: true };
    persistence.beforeUnload(event as unknown as BeforeUnloadEvent);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    await persistence.flush({ strict: true });
    event.preventDefault.mockClear();
    persistence.beforeUnload(event as unknown as BeforeUnloadEvent);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("keeps the close handshake pending for an in-flight draft save and rejects its failure", async () => {
    const pending = deferred<void>();
    const saveDraftRecovery = vi.fn(
      async (_drafts: CatalogDraftRecovery): Promise<void> => undefined
    );
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({ loadDraftRecovery: async () => ({}), saveDraftRecovery }),
      warning: vi.fn()
    });
    await persistence.load();
    await persistence.flush();
    saveDraftRecovery.mockImplementationOnce(() => pending.promise);
    drafts.value = { chapter: draft("尚未确认保存的正文") };
    await vi.advanceTimersByTimeAsync(800);
    let finished = false;
    const closing = persistence.flush({ strict: true });
    const result = expect(closing).rejects.toThrow("草稿尚未保存");
    void closing
      .finally(() => {
        finished = true;
      })
      .catch(() => undefined);
    await Promise.resolve();
    expect(finished).toBe(false);
    pending.reject(new Error("disk unavailable"));
    await result;
    expect(drafts.value.chapter?.dirty).toBe(true);
    await expect(persistence.flush({ strict: true })).resolves.toBeUndefined();
    expect(saveDraftRecovery).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chapter: expect.objectContaining({ content: "尚未确认保存的正文正文" })
      }),
      { incremental: true }
    );
  });

  it("refuses strict close when live drafts cannot be reconciled with disk", async () => {
    const drafts = shallowRef<Record<string, EditorDraftState>>({
      chapter: draft("窗口草稿")
    });
    const saveDraftRecovery = vi.fn(async () => undefined);
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: async () => {
          throw new Error("read failed");
        },
        saveDraftRecovery
      }),
      warning: vi.fn()
    });
    await persistence.load();
    await expect(persistence.flush({ strict: true })).rejects.toThrow(
      "草稿尚未保存"
    );
    expect(saveDraftRecovery).not.toHaveBeenCalled();
  });

  it("keeps startup typing in memory and reconciles it before enabling writes", async () => {
    const pendingLoad = deferred<CatalogDraftRecovery>();
    const saveDraftRecovery = vi.fn(async () => undefined);
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: () => pendingLoad.promise,
        saveDraftRecovery
      }),
      warning: vi.fn(),
      now: () => NOW
    });

    const loading = persistence.load();
    drafts.value = {
      shared: draft("窗口内较新", "2026-08-14T07:30:00.000Z")
    };
    await vi.advanceTimersByTimeAsync(1_000);
    expect(saveDraftRecovery).not.toHaveBeenCalled();

    pendingLoad.resolve({
      shared: recovery("磁盘较旧", "2026-08-14T07:00:00.000Z"),
      diskOnly: recovery("磁盘独有")
    });
    await expect(loading).resolves.toBe(2);

    expect(drafts.value.shared?.title).toBe("窗口内较新");
    expect(drafts.value.diskOnly?.title).toBe("磁盘独有");
    await vi.advanceTimersByTimeAsync(799);
    expect(saveDraftRecovery).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(saveDraftRecovery).toHaveBeenCalledOnce();
    expect(saveDraftRecovery).toHaveBeenLastCalledWith(
      {
        shared: expect.objectContaining({ title: "窗口内较新" })
      },
      { incremental: true }
    );
  });

  it("does not replace or persist live drafts after a recovery read failure", async () => {
    const saveDraftRecovery = vi.fn(async () => undefined);
    const warning = vi.fn();
    const drafts = shallowRef<Record<string, EditorDraftState>>({
      live: draft("保留的窗口草稿")
    });
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: () => Promise.reject(new Error("读取暂时失败")),
        saveDraftRecovery
      }),
      warning,
      now: () => NOW
    });

    await persistence.load();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(persistence.phase.value).toBe("failed");
    expect(drafts.value.live?.title).toBe("保留的窗口草稿");
    expect(saveDraftRecovery).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith("草稿恢复文件读取失败：读取暂时失败");
  });

  it("serializes a newer revision behind an in-flight save", async () => {
    const firstSave = deferred<void>();
    const saveDraftRecovery = vi
      .fn()
      .mockImplementationOnce(() => firstSave.promise)
      .mockResolvedValueOnce(undefined);
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: async () => ({}),
        saveDraftRecovery
      }),
      warning: vi.fn(),
      now: () => NOW
    });
    await persistence.load();
    await persistence.flush();
    saveDraftRecovery.mockClear();

    drafts.value = { chapter: draft("版本 A") };
    await vi.advanceTimersByTimeAsync(800);
    expect(saveDraftRecovery).toHaveBeenCalledOnce();
    expect(saveDraftRecovery.mock.calls[0]?.[0].chapter?.title).toBe("版本 A");

    drafts.value = { chapter: draft("版本 B") };
    await vi.advanceTimersByTimeAsync(800);
    expect(saveDraftRecovery).toHaveBeenCalledOnce();

    firstSave.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(saveDraftRecovery).toHaveBeenCalledTimes(2);
    expect(saveDraftRecovery.mock.calls[1]?.[0].chapter?.title).toBe("版本 B");
  });

  it("sends only changed dirty drafts and removed ids incrementally", async () => {
    const saveDraftRecovery = vi.fn(async () => undefined);
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: async () => ({
          unchanged: recovery("未修改草稿")
        }),
        saveDraftRecovery
      }),
      warning: vi.fn(),
      now: () => NOW
    });

    await persistence.load();
    await persistence.flush();
    expect(saveDraftRecovery).not.toHaveBeenCalled();

    drafts.value = {
      ...drafts.value,
      edited: draft("新增草稿")
    };
    await vi.advanceTimersByTimeAsync(800);
    expect(saveDraftRecovery).toHaveBeenCalledOnce();
    expect(saveDraftRecovery).toHaveBeenLastCalledWith(
      {
        edited: expect.objectContaining({ title: "新增草稿" })
      },
      { incremental: true }
    );

    drafts.value = {
      unchanged: drafts.value.unchanged!,
      edited: { ...drafts.value.edited!, dirty: false }
    };
    await vi.advanceTimersByTimeAsync(800);
    expect(saveDraftRecovery).toHaveBeenCalledTimes(2);
    expect(saveDraftRecovery).toHaveBeenLastCalledWith(
      {},
      { incremental: true, removedIds: ["edited"] }
    );
  });

  it("shares an in-flight flush between before-unload and disposal", async () => {
    const pendingSave = deferred<void>();
    const saveDraftRecovery = vi
      .fn()
      .mockImplementationOnce(() => pendingSave.promise);
    const drafts = shallowRef<Record<string, EditorDraftState>>({});
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: async () => ({}),
        saveDraftRecovery
      }),
      warning: vi.fn(),
      now: () => NOW
    });
    await persistence.load();
    await persistence.flush();
    saveDraftRecovery.mockClear();
    drafts.value = { chapter: draft("关闭前草稿") };

    persistence.beforeUnload();
    const disposing = persistence.dispose();
    expect(saveDraftRecovery).toHaveBeenCalledOnce();

    pendingSave.resolve();
    await disposing;
    expect(saveDraftRecovery).toHaveBeenCalledOnce();
    expect(persistence.phase.value).toBe("disposed");
  });

  it("ignores a late load after disposal", async () => {
    const pendingLoad = deferred<CatalogDraftRecovery>();
    const saveDraftRecovery = vi.fn(async () => undefined);
    const drafts = shallowRef<Record<string, EditorDraftState>>({
      live: draft("仍在窗口中的草稿")
    });
    const persistence = useDraftRecoveryPersistence({
      drafts,
      api: () => ({
        loadDraftRecovery: () => pendingLoad.promise,
        saveDraftRecovery
      }),
      warning: vi.fn(),
      now: () => NOW
    });

    const loading = persistence.load();
    await persistence.dispose();
    pendingLoad.resolve({ disk: recovery("迟到的磁盘草稿") });
    await loading;

    expect(drafts.value).toEqual({ live: draft("仍在窗口中的草稿") });
    expect(saveDraftRecovery).not.toHaveBeenCalled();
    expect(persistence.phase.value).toBe("disposed");
  });
});

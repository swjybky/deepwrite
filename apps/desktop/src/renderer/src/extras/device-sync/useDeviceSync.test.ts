import { useCatalogIndexStore } from "../../stores/catalogIndexStore";
import { createPinia, setActivePinia } from "pinia";
import { useLongWorkspaceStore } from "../../stores/longWorkspaceStore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onMounted, ref } from "vue";
import type {
  SyncCommand,
  SyncConfig,
  SyncRequest,
  SyncResponse,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../ui-feedback";
import { clearDeviceSyncCache, useDeviceSync } from "./useDeviceSync";
import { prepareDeviceSyncEditors } from "../../composables/deviceSyncEditorGate";

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: vi.fn(),
  onBeforeUnmount: vi.fn()
}));
vi.mock("../../ui-feedback", () => ({
  uiMessage: { error: vi.fn(), info: vi.fn(), success: vi.fn() }
}));

function config(): SyncConfig {
  return {
    schemaVersion: 1,
    provider: "webdav",
    endpoint: "https://example.test/dav/",
    username: "writer@example.test",
    directory: "DeepWriteSync",
    spaceId: null,
    deviceName: "测试电脑",
    excludedKeys: ["book:excluded"]
  };
}

// Fail on Vue proxies at the renderer boundary, before preload validation runs.
const bridgeRequest = vi.fn(
  async (input: SyncRequest): Promise<SyncResponse> => {
    structuredClone(input);
    return input.operation === "connect"
      ? { kind: "spaces", spaces: [] }
      : { kind: "cancelled" };
  }
);

beforeEach(() => {
  vi.clearAllMocks();
  clearDeviceSyncCache();
  vi.stubGlobal("window", {
    deepwrite: { deviceSync: { request: bridgeRequest } }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("device sync renderer bridge", () => {
  function initialStatus(): SyncStatus {
    return {
      config: config(),
      credentialSaved: true,
      deviceId: "test-device",
      firstSyncConfirmed: false,
      lastSuccessAt: null,
      lastCheckedAt: null,
      progress: { phase: "idle", completed: 0, total: 0, title: "" },
      items: [],
      issues: [],
      problems: [],
      otherSpaces: [],
      devices: [],
      history: []
    };
  }

  it.each<SyncCommand>([
    { kind: "overwrite", side: "local" },
    {
      kind: "resolve-all",
      items: ["long-book:longbook_old", "book:second"].map((key) => ({
        key,
        exit: { kind: "fetch-from-cloud" }
      }))
    },
    {
      kind: "resolve",
      key: "long-book:longbook_old",
      exit: { kind: "fetch-from-cloud" }
    }
  ])(
    "drops the old active long-book cache before reloading works that were replaced: $kind",
    async (command) => {
      setActivePinia(createPinia());
      const store = useLongWorkspaceStore();
      const clearCatalog = vi.spyOn(useCatalogIndexStore(), "clear");
      store.activateBook("longbook_old");
      bridgeRequest.mockResolvedValueOnce({
        kind: "status",
        status: initialStatus()
      });
      const changed = vi.fn(async () => {
        expect(store.activeBookId).toBeNull();
      });
      await useDeviceSync(changed, async () => true).run({
        operation: "run",
        command
      });
      expect(changed).toHaveBeenCalledOnce();
      expect(clearCatalog).toHaveBeenCalledOnce();
    }
  );

  it.each<SyncCommand>([
    { kind: "sync" },
    { kind: "pull" },
    { kind: "push" },
    { kind: "resolve", key: "book:example", exit: { kind: "use-local" } },
    {
      kind: "resolve-all",
      items: [
        {
          key: "book:example",
          exit: { kind: "use-version", deviceId: "phone" }
        }
      ]
    }
  ])(
    "does not touch works while drafts cannot be saved: $kind",
    async (command) => {
      const changed = vi.fn(async () => undefined);
      await useDeviceSync(changed, async () => false).run({
        operation: "run",
        command
      });
      expect(
        bridgeRequest.mock.calls.some(([input]) => input.operation === "run")
      ).toBe(false);
      expect(changed).not.toHaveBeenCalled();
      expect(uiMessage.info).toHaveBeenCalledWith(
        "请先保存正文并处理保存冲突。"
      );
    }
  );

  it("can skip a whole batch without saving or reloading works", async () => {
    const prepare = vi.fn(async () => false);
    const changed = vi.fn(async () => undefined);
    bridgeRequest.mockResolvedValueOnce({
      kind: "status",
      status: initialStatus()
    });
    const command: SyncCommand = {
      kind: "resolve-all",
      items: ["book:a", "book:b"].map((key) => ({
        key,
        exit: { kind: "skip" }
      }))
    };
    await useDeviceSync(changed, prepare).run({ operation: "run", command });
    expect(bridgeRequest).toHaveBeenCalledWith({ operation: "run", command });
    expect(prepare).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("skips an item without asking for drafts to be saved, and names it", async () => {
    const prepare = vi.fn(async () => false);
    const changed = vi.fn(async () => undefined);
    const sync = useDeviceSync(changed, prepare);
    sync.status.value = {
      ...initialStatus(),
      problems: [
        {
          key: "book:example",
          title: "长夜灯塔",
          reason: "local-unreadable",
          versions: [],
          exits: [{ kind: "skip" }]
        }
      ]
    };
    bridgeRequest.mockResolvedValueOnce({
      kind: "status",
      status: initialStatus()
    });
    await sync.run({
      operation: "run",
      command: { kind: "resolve", key: "book:example", exit: { kind: "skip" } }
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(uiMessage.success).toHaveBeenCalledWith(
      "已跳过《长夜灯塔》，可在“设置”里重新开启"
    );
  });

  it("allows a sync with an orphaned recovery draft in an empty workspace", async () => {
    const save = vi.fn();
    const changed = vi.fn(async () => undefined);
    const drafts = ref({
      "missing-document": {
        title: "旧草稿",
        content: "待恢复正文",
        dirty: true
      }
    });
    const before = { ...drafts.value["missing-document"] };
    const sync = useDeviceSync(changed, () =>
      prepareDeviceSyncEditors({
        documents: ref([]),
        drafts,
        drain: async () => undefined,
        save,
        saveLong: async () => true
      })
    );
    sync.status.value = initialStatus();

    await sync.run({ operation: "run", command: { kind: "sync" } });

    expect(bridgeRequest).toHaveBeenCalledWith({
      operation: "run",
      command: { kind: "sync" }
    });
    expect(save).not.toHaveBeenCalled();
    expect(drafts.value["missing-document"]).toEqual(before);
    expect(changed).toHaveBeenCalledOnce();
    expect(uiMessage.info).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "connects with a shallow-copied reactive form (excluded items: %s)",
    async (hasExcluded) => {
      const form = ref(config());
      if (!hasExcluded) form.value.excludedKeys = [];
      const input: SyncRequest = {
        operation: "connect",
        config: { ...form.value },
        password: "invalid-test-password"
      };
      expect(() => structuredClone(input)).toThrow();
      const sync = useDeviceSync(
        vi.fn(),
        vi.fn(async () => true)
      );

      await expect(sync.run(input)).resolves.toEqual({
        kind: "spaces",
        spaces: []
      });

      const sent = bridgeRequest.mock.calls[0]![0];
      expect(sent).toEqual(input);
      form.value.excludedKeys.push("book:later-edit");
      expect(sent.operation === "connect" && sent.config.excludedKeys).toEqual(
        hasExcluded ? ["book:excluded"] : []
      );
      expect(uiMessage.error).not.toHaveBeenCalled();
      expect(sync.pending.value).toBe(false);
    }
  );

  it("sends a detached snapshot when configuring reactive sync settings", async () => {
    const form = ref(config());
    const sync = useDeviceSync(
      vi.fn(),
      vi.fn(async () => true)
    );
    await sync.request({ operation: "configure", config: form.value });

    const sent = bridgeRequest.mock.calls[0]![0];
    expect(sent).toEqual({ operation: "configure", config: form.value });
    form.value.deviceName = "编辑后的名称";
    form.value.excludedKeys.push("book:later-edit");
    expect(sent).toEqual({ operation: "configure", config: config() });
  });

  it("rejects invalid form values before crossing the bridge without exposing them", async () => {
    const sync = useDeviceSync(
      vi.fn(),
      vi.fn(async () => true)
    );
    await expect(
      sync.request({
        operation: "connect",
        config: { ...config(), endpoint: "invalid-test-endpoint" },
        password: "invalid-test-password"
      })
    ).rejects.toThrow("请填写有效的 HTTPS 地址、账号和同步目录。");
    expect(bridgeRequest).not.toHaveBeenCalled();
  });
});

describe("device sync status refresh and scope", () => {
  const status = (): SyncStatus => ({
    config: { ...config(), spaceId: "space_test" },
    credentialSaved: true,
    deviceId: "test-device",
    firstSyncConfirmed: true,
    lastSuccessAt: null,
    lastCheckedAt: null,
    progress: { phase: "idle", completed: 0, total: 0, title: "" },
    items: [
      {
        key: "book:a",
        title: "测试作品",
        kind: "book",
        included: true,
        dirty: true,
        remoteDirty: false,
        remoteDevice: null,
        remoteAt: null
      }
    ],
    issues: [],
    problems: [],
    otherSpaces: [],
    devices: [],
    history: []
  });
  function deferred() {
    let resolve!: (value: SyncResponse) => void;
    const promise = new Promise<SyncResponse>((done) => (resolve = done));
    return { promise, resolve };
  }
  const calls = (operation: SyncRequest["operation"]) =>
    bridgeRequest.mock.calls.filter(([input]) => input.operation === operation)
      .length;
  const original = bridgeRequest.getMockImplementation()!;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    bridgeRequest.mockImplementation(original);
    vi.useRealTimers();
  });

  it("polls only while an operation reports progress, one read at a time", async () => {
    const sync = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    vi.mocked(onMounted).mock.calls.at(-1)![0]();
    await vi.advanceTimersByTimeAsync(0);
    sync.status.value = status();
    const restoring = deferred();
    const syncing = deferred();
    const polled = deferred();
    bridgeRequest.mockImplementation(async (input) =>
      input.operation === "restore"
        ? restoring.promise
        : input.operation === "run"
          ? syncing.promise
          : input.operation === "status"
            ? polled.promise
            : { kind: "cancelled" }
    );

    const restore = sync.run({ operation: "restore", historyId: "history_1" });
    await vi.advanceTimersByTimeAsync(4500);
    expect(calls("status")).toBe(1);
    restoring.resolve({ kind: "cancelled" });
    await restore;
    const before = calls("status");

    const run = sync.run({ operation: "run", command: { kind: "sync" } });
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls("status")).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(4500);
    expect(calls("status")).toBe(before + 1);
    polled.resolve({ kind: "status", status: status() });
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls("status")).toBe(before + 2);
    syncing.resolve({ kind: "status", status: status() });
    await run;
  });

  it("saves the scope just chosen before a sync starts, without blocking the page", async () => {
    const sync = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    sync.status.value = status();
    sync.scope.toggle(["book:a"], false);
    expect(sync.pending.value).toBe(false);
    expect(sync.scope.items.value[0]?.included).toBe(false);

    await sync.run({ operation: "run", command: { kind: "sync" } });

    const operations = bridgeRequest.mock.calls.map(
      ([input]) => input.operation
    );
    expect(operations.slice(0, 2)).toEqual(["configure", "run"]);
    const sent = bridgeRequest.mock.calls[0]![0];
    expect(sent.operation === "configure" && sent.config.excludedKeys).toEqual([
      "book:excluded",
      "book:a"
    ]);
  });

  it("does not sync when Main rejects the new scope", async () => {
    const sync = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    sync.status.value = status();
    bridgeRequest.mockRejectedValueOnce(new Error("同步正在进行，请稍候。"));
    sync.scope.toggle(["book:a"], false);

    await expect(
      sync.run({ operation: "run", command: { kind: "sync" } })
    ).resolves.toBeNull();

    expect(calls("run")).toBe(0);
    expect(uiMessage.error).toHaveBeenCalledWith(
      "没能保存，已恢复为之前的设置。同步正在进行，请稍候。"
    );
    expect(sync.scope.items.value[0]?.included).toBe(true);
    expect(sync.pending.value).toBe(false);
  });

  it("shows cached status first and runs full scan and cloud check in the background without locking the page", async () => {
    const cached = deferred();
    const localScan = deferred();
    const cloudCheck = deferred();
    const initial = status();
    const scanned: SyncStatus = {
      ...initial,
      items: [{ ...initial.items[0]!, dirty: true }]
    };
    const checked: SyncStatus = {
      ...scanned,
      lastCheckedAt: "2026-12-23T08:00:00.000Z"
    };
    bridgeRequest.mockImplementation(async (input) => {
      if (input.operation === "status" && input.cached) return cached.promise;
      if (input.operation === "status") return localScan.promise;
      if (input.operation === "check") return cloudCheck.promise;
      return { kind: "cancelled" };
    });

    const sync = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    vi.mocked(onMounted).mock.calls.at(-1)![0]();

    expect(sync.initialLoading.value).toBe(true);
    cached.resolve({ kind: "status", status: initial });
    await vi.advanceTimersByTimeAsync(0);

    expect(sync.initialLoading.value).toBe(false);
    expect(sync.status.value).toEqual(initial);
    expect(sync.pending.value).toBe(false);
    expect(sync.refreshPhase.value).toBe("local");

    localScan.resolve({ kind: "status", status: scanned });
    await vi.advanceTimersByTimeAsync(0);

    expect(sync.status.value).toEqual(scanned);
    expect(sync.pending.value).toBe(false);
    expect(sync.refreshPhase.value).toBe("cloud");

    cloudCheck.resolve({ kind: "status", status: checked });
    await vi.advanceTimersByTimeAsync(0);

    expect(sync.status.value).toEqual(checked);
    expect(sync.pending.value).toBe(false);
    expect(sync.refreshPhase.value).toBe("idle");

    // Reopening the page renders the cached status immediately and refreshes in the background.
    const nextLocal = deferred();
    const nextCheck = deferred();
    bridgeRequest.mockClear();
    bridgeRequest.mockImplementation(async (input) => {
      if (input.operation === "status") return nextLocal.promise;
      if (input.operation === "check") return nextCheck.promise;
      return { kind: "cancelled" };
    });

    const reopened = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    expect(reopened.initialLoading.value).toBe(false);
    expect(reopened.status.value).toEqual(checked);

    vi.mocked(onMounted).mock.calls.at(-1)![0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(bridgeRequest).toHaveBeenCalledWith({ operation: "status" });
    expect(reopened.refreshPhase.value).toBe("local");

    nextLocal.resolve({ kind: "status", status: checked });
    await vi.advanceTimersByTimeAsync(0);
    nextCheck.resolve({ kind: "status", status: checked });
    await vi.advanceTimersByTimeAsync(0);
    expect(reopened.refreshPhase.value).toBe("idle");
  });

  it("lets a user-initiated sync preempt background refresh without stale overwrite", async () => {
    const initial = status();
    const staleLocal = deferred();
    const manualDone: SyncStatus = {
      ...initial,
      lastSuccessAt: "2026-12-23T09:00:00.000Z"
    };
    let fullStatusCalls = 0;
    bridgeRequest.mockImplementation(async (input) => {
      if (input.operation === "status" && input.cached)
        return { kind: "status", status: initial };
      if (input.operation === "status") {
        fullStatusCalls++;
        return fullStatusCalls === 1
          ? staleLocal.promise
          : { kind: "status", status: manualDone };
      }
      if (input.operation === "run")
        return { kind: "status", status: manualDone };
      return { kind: "cancelled" };
    });

    const sync = useDeviceSync(
      vi.fn(async () => undefined),
      vi.fn(async () => true)
    );
    vi.mocked(onMounted).mock.calls.at(-1)![0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.refreshPhase.value).toBe("local");

    const manual = sync.run({ operation: "run", command: { kind: "sync" } });
    expect(sync.refreshPhase.value).toBe("idle");
    await manual;
    expect(sync.status.value?.lastSuccessAt).toBe("2026-12-23T09:00:00.000Z");

    // Stale background scan returning afterwards must not overwrite the manual sync result.
    staleLocal.resolve({ kind: "status", status: initial });
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.status.value?.lastSuccessAt).toBe("2026-12-23T09:00:00.000Z");
    expect(calls("check")).toBe(0);
  });
});

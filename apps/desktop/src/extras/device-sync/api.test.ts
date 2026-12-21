import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_SYNC_IPC_CHANNEL,
  DeviceSyncRequestEnvelopeSchema
} from "@deepwrite/contracts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke } }));
import { deviceSync } from "../../preload/device-sync-api";

describe("device sync preload and Main contract boundary", () => {
  beforeEach(() => invoke.mockReset());

  it("forwards requests and unwraps responses", async () => {
    invoke.mockResolvedValue({ ok: true, value: { kind: "cancelled" } });
    await expect(deviceSync.request({ operation: "cancel" })).resolves.toEqual({
      kind: "cancelled"
    });
    expect(invoke).toHaveBeenCalledWith(
      DEVICE_SYNC_IPC_CHANNEL,
      expect.objectContaining({
        type: "deviceSync.request",
        payload: { operation: "cancel" }
      })
    );
  });

  it("preserves a safe actionable error returned by main", async () => {
    invoke.mockResolvedValue({ ok: false, message: "请先连接网盘。" });
    await expect(deviceSync.request({ operation: "status" })).rejects.toThrow(
      "请先连接网盘。"
    );
  });

  it.each(["remote", "local"] as const)(
    "passes a selected %s version through the IPC envelope",
    async (side) => {
      invoke.mockResolvedValue({ ok: true, value: { kind: "cancelled" } });
      const input = {
        operation: "sync" as const,
        adoption: { side, keys: ["book:example"] }
      };
      await deviceSync.request(input);
      expect(invoke).toHaveBeenCalledWith(
        DEVICE_SYNC_IPC_CHANNEL,
        expect.objectContaining({ payload: input })
      );
      expect(
        DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
          .success
      ).toBe(true);
    }
  );

  it("forwards initialization preview and confirmation and rejects invalid tokens at Main", async () => {
    const preview = {
      token: "preview_test",
      deviceId: "phone_test",
      deviceName: "测试手机",
      remoteUpdatedAt: "2026-09-15T00:00:00.000Z",
      remoteHash: "a".repeat(64),
      itemCount: 3,
      fileCount: 8,
      localItemCount: 2,
      expiresAt: "2026-09-15T00:10:00.000Z"
    };
    invoke.mockResolvedValue({
      ok: true,
      value: { kind: "initialization-preview", preview }
    });
    await expect(
      deviceSync.request({
        operation: "preview-initialization",
        deviceId: "phone_test"
      })
    ).resolves.toEqual({ kind: "initialization-preview", preview });
    invoke.mockResolvedValue({ ok: true, value: { kind: "cancelled" } });
    await deviceSync.request({ operation: "initialize", token: preview.token });
    expect(invoke).toHaveBeenLastCalledWith(
      DEVICE_SYNC_IPC_CHANNEL,
      expect.objectContaining({
        payload: { operation: "initialize", token: preview.token }
      })
    );
    await deviceSync.request({ operation: "initialize", token: "" });
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(false);
  });

  it("rejects an empty adoption scope at the Main boundary", async () => {
    invoke.mockResolvedValue({ ok: true, value: { kind: "cancelled" } });
    await deviceSync.request({
      operation: "sync",
      adoption: { side: "remote", keys: [] }
    });
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(false);
  });

  it.each([
    "无法解析网盘服务器地址，请检查地址和 DNS 设置。",
    "网盘安全证书验证失败，请检查服务器证书和系统时间。",
    "无法通过代理连接网盘，请检查系统代理设置。",
    "网盘重定向地址不安全，请填写服务商提供的 HTTPS WebDAV 直连地址。",
    "网盘重定向次数过多，请检查服务器地址。"
  ])(
    "preserves connection diagnostics through preload: %s",
    async (message) => {
      invoke.mockResolvedValue({ ok: false, message });
      await expect(deviceSync.request({ operation: "status" })).rejects.toThrow(
        message
      );
    }
  );

  it("forwards official sync operations and forceFullSnapshot through the IPC envelope", async () => {
    invoke.mockResolvedValue({
      ok: true,
      value: {
        kind: "official-overview",
        overview: {
          available: true,
          signedIn: true,
          accountName: "测试用户",
          relayUrl: "https://sync.example.test",
          spaceId: "space_test",
          devices: [],
          limits: {
            maxDevices: 5,
            stagingTtlHours: 72,
            userQuotaBytes: 200 * 1024 * 1024,
            maxObjectBytes: 20 * 1024 * 1024,
            autoSyncIntervalMinutes: 30
          }
        }
      }
    });
    const ov = await deviceSync.request({ operation: "official-overview" });
    expect(ov.kind).toBe("official-overview");
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(true);

    invoke.mockResolvedValue({ ok: true, value: { kind: "cancelled" } });
    await deviceSync.request({
      operation: "official-enable",
      deviceName: "写作电脑",
      autoSyncOnline: true
    });
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(true);

    await deviceSync.request({
      operation: "official-revoke-device",
      deviceId: "dev_other"
    });
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(true);

    await deviceSync.request({
      operation: "sync",
      forceFullSnapshot: true
    });
    expect(
      DeviceSyncRequestEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1])
        .success
    ).toBe(true);
  });

  it.each([
    "请先登录官方小站账号后再开启官方同步。",
    "当前账号已达到免费官方同步设备上限（5 台），请先移除旧设备。",
    "其他设备 3 天前的临时中转已自动清除。请同时打开两台设备直传同步，或在源设备重新点一次同步。",
    "云端 3 天临时中转空间已达上限（200 MB），请同时打开另一台设备直传同步，或精简同步范围。",
    "对端设备正在写作或生成中，已切换为 3 天云端中转或请稍后重试。"
  ])(
    "preserves official sync error message through preload: %s",
    async (message) => {
      invoke.mockResolvedValue({ ok: false, message });
      await expect(deviceSync.request({ operation: "status" })).rejects.toThrow(
        message
      );
    }
  );

  it("sanitizes rejected IPC errors and malformed envelopes", async () => {
    invoke.mockRejectedValue(
      new Error(
        "https://invalid-user:invalid-password@example.test/dav?token=invalid-test-token"
      )
    );
    const error: unknown = await deviceSync
      .request({ operation: "status" })
      .catch((value: unknown) => value);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toMatch(
      /example\.test|invalid-password|invalid-test-token/
    );
    invoke.mockResolvedValue(null);
    await expect(deviceSync.request({ operation: "status" })).rejects.toThrow();
  });
});

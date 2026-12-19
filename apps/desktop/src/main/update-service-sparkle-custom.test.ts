import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manifestPayload = {
  schemaVersion: 1,
  enabled: true,
  channel: "stable",
  version: "1.2.0",
  title: "DeepWrite 1.2.0",
  publishedAt: "2026-12-18T00:00:00+08:00",
  releaseNotes: [],
  mandatory: false,
  releasePage: "https://example.com/releases/v1.2.0",
  feedUrl: "https://example.com/appcast-arm64.xml"
};

vi.mock("electron", () => ({
  app: {
    getVersion: () => "1.0.0",
    isPackaged: true
  },
  net: {
    fetch: vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => manifestPayload
    }))
  }
}));

vi.mock("electron-updater", () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: false,
    on: vi.fn(),
    currentVersion: { compare: () => -1 },
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn()
  }
}));

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UpdateService, type UpdateServiceOptions } from "./update-service";

type SparkleEvent = {
  type: string;
  version?: string;
  stage?: "not-downloaded" | "downloaded" | "installing";
  percent?: number;
  receivedBytes?: number;
  expectedBytes?: number;
};

function fakeSparkle() {
  const listeners = new Map<string, ((event: SparkleEvent) => void)[]>();
  return {
    available: true,
    acceptUpdate: vi.fn(() => true),
    cancelUpdate: vi.fn(() => true),
    checkForUpdates: vi.fn(() => true),
    canCheckForUpdates: vi.fn(() => true),
    on: (type: string, listener: (event: SparkleEvent) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    emit(type: string, event: SparkleEvent = { type }) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    }
  };
}

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "dw-update-sparkle-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function options(
  sparkle: ReturnType<typeof fakeSparkle>
): UpdateServiceOptions {
  return {
    installMarkerPath: join(directory, "marker"),
    confirmInstall: async () => true,
    sparkle: sparkle as unknown as NonNullable<UpdateServiceOptions["sparkle"]>
  };
}

describe("UpdateService custom Sparkle flow", () => {
  it("found 在下载中自动应答安装，进度事件写入状态", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    expect(sparkle.acceptUpdate).toHaveBeenCalled();

    sparkle.emit("download-progress", {
      type: "download-progress",
      percent: 42,
      receivedBytes: 420,
      expectedBytes: 1000
    });
    const state = service.getState();
    expect(state.status).toBe("downloading");
    expect(state.percent).toBe(42);
    expect(state.transferred).toBe(420);
    expect(state.total).toBe(1000);
  });

  it("下载中收到 installing 的 found 转为已就绪，不自动应答", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    // installing：上次安装在应用退出前没完成；此时应答“安装”会立即安装并退出。
    sparkle.emit("found", {
      type: "found",
      version: "1.2.0",
      stage: "installing"
    });
    expect(sparkle.acceptUpdate).not.toHaveBeenCalled();
    const state = service.getState();
    expect(state.status).toBe("downloaded");
    expect(state.canInstall).toBe(true);
  });

  it("非下载中的 found 只呈现新版本，不自动应答", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    expect(sparkle.acceptUpdate).not.toHaveBeenCalled();
    expect(service.getState().status).toBe("available");
    expect(service.getState().canDownload).toBe(true);
  });

  it("ready-to-install 后 install 命令转 acceptUpdate", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    sparkle.emit("ready-to-install", {
      type: "ready-to-install",
      version: "1.2.0"
    });
    const state = service.getState();
    expect(state.status).toBe("downloaded");
    expect(state.canInstall).toBe(true);
    await service.install();
    expect(sparkle.acceptUpdate).toHaveBeenCalledTimes(2);
  });

  it("extraction-progress 保持满格进度并提示解压阶段", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    sparkle.emit("extraction-progress", {
      type: "extraction-progress",
      percent: 50
    });
    const state = service.getState();
    expect(state.status).toBe("downloading");
    expect(state.percent).toBe(100);
    expect(state.message).toContain("解压");
  });
});

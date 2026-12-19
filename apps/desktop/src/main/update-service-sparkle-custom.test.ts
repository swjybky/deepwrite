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

import { existsSync } from "node:fs";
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
  message?: string;
  signature?: boolean;
};

function fakeSparkle() {
  const listeners = new Map<string, ((event: SparkleEvent) => void)[]>();
  return {
    available: true,
    acceptUpdate: vi.fn(() => true),
    cancelUpdate: vi.fn(() => true),
    checkForUpdates: vi.fn(() => true),
    canCheckForUpdates: vi.fn(() => true),
    on: vi.fn((type: string, listener: (event: SparkleEvent) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    }),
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
  it("binds every Sparkle event exactly once, in registration order", () => {
    const sparkle = fakeSparkle();
    new UpdateService(() => {}, options(sparkle));
    expect(sparkle.on.mock.calls.map(([type]) => type)).toEqual([
      "found",
      "download-progress",
      "extraction-progress",
      "not-found",
      "downloaded",
      "ready-to-install",
      "will-install",
      "cycle-finished"
    ]);
  });

  it("accepts automatically on found while downloading and tracks progress", async () => {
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

  it("turns a found event at the installing stage into ready without accepting", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    // installing: the previous install did not finish before the app quit;
    // accepting here would install and quit immediately.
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

  it("only offers the update on found outside a download, without accepting", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    expect(sparkle.acceptUpdate).not.toHaveBeenCalled();
    expect(service.getState().status).toBe("available");
    expect(service.getState().canDownload).toBe(true);
  });

  it("turns the install command into acceptUpdate once ready-to-install", async () => {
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

  it("keeps the bar full on extraction-progress and announces the phase", async () => {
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

  async function reachReadyToInstall(
    sparkle: ReturnType<typeof fakeSparkle>,
    service: UpdateService
  ) {
    await service.check();
    await service.download();
    sparkle.emit("found", { type: "found", version: "1.2.0" });
    sparkle.emit("ready-to-install", {
      type: "ready-to-install",
      version: "1.2.0"
    });
  }

  it("keeps the announced update retryable when the feed has nothing yet", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    sparkle.emit("not-found", { type: "not-found" });
    const offered = service.getState();
    expect(offered.status).toBe("available");
    expect(offered.canDownload).toBe(true);
    expect(offered.latestVersion).toBe("1.2.0");
    expect(offered.message).toBe("更新还没准备好，请稍后再试。");
    // Sparkle ends that very cycle with an error ("You're up to date!"),
    // which must not overwrite the outcome the app already rendered.
    sparkle.emit("cycle-finished", {
      type: "cycle-finished",
      message: "You’re up to date!"
    });
    expect(service.getState()).toEqual(offered);
  });

  it("stays installing when the cycle ends without an error", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await reachReadyToInstall(sparkle, service);
    await service.install();
    sparkle.emit("will-install", { type: "will-install", version: "1.2.0" });
    expect(service.getState().status).toBe("installing");
    expect(existsSync(join(directory, "marker"))).toBe(true);
    sparkle.emit("cycle-finished", { type: "cycle-finished" });
    expect(service.getState().status).toBe("installing");
  });

  it("recovers to a retryable error when the installer fails to take over", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await reachReadyToInstall(sparkle, service);
    await service.install();
    sparkle.emit("will-install", { type: "will-install", version: "1.2.0" });
    expect(existsSync(join(directory, "marker"))).toBe(true);
    sparkle.emit("cycle-finished", {
      type: "cycle-finished",
      message: "An error occurred while installing the update."
    });
    const state = service.getState();
    expect(state.status).toBe("error");
    expect(state.canDownload).toBe(true);
    expect(state.canInstall).toBe(false);
    expect(state.message).toBe(
      "An error occurred while installing the update."
    );
    // The failure is handled now, so the next launch must not report it again.
    expect(existsSync(join(directory, "marker"))).toBe(false);
  });

  it("drops the install marker when the app declines to quit", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await reachReadyToInstall(sparkle, service);
    await service.install();
    sparkle.emit("will-install", { type: "will-install", version: "1.2.0" });
    service.sparkleInstallCancelled();
    const state = service.getState();
    expect(state.status).toBe("available");
    expect(state.canDownload).toBe(true);
    expect(existsSync(join(directory, "marker"))).toBe(false);
  });

  it("leaves a declined quit alone outside the installing state", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    const before = service.getState();
    service.sparkleInstallCancelled();
    expect(service.getState()).toEqual(before);
  });

  it("rejects the update at the end of a cycle with a signature error", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await service.check();
    await service.download();
    sparkle.emit("cycle-finished", {
      type: "cycle-finished",
      message: "code failed to satisfy",
      signature: true
    });
    const state = service.getState();
    expect(state.status).toBe("error");
    expect(state.canDownload).toBe(true);
    expect(state.canInstall).toBe(false);
    expect(state.message).toBe(
      "更新包未通过签名校验，已拒绝安装。code failed to satisfy"
    );
  });

  it("returns to downloadable when the cycle ends without installing", async () => {
    const sparkle = fakeSparkle();
    const service = new UpdateService(() => {}, options(sparkle));
    await reachReadyToInstall(sparkle, service);
    expect(service.getState().status).toBe("downloaded");
    sparkle.emit("cycle-finished", { type: "cycle-finished" });
    const state = service.getState();
    expect(state.status).toBe("available");
    expect(state.canDownload).toBe(true);
    expect(state.canInstall).toBe(false);
  });
});

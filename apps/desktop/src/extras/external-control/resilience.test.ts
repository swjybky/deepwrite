import { ExternalControlStateFileSchema } from "@deepwrite/contracts/external-control";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { readFileMock, renameMock, createServerMock } = vi.hoisted(() => ({
  readFileMock: vi.fn(),
  renameMock: vi.fn(),
  createServerMock: vi.fn()
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  renameMock.mockImplementation(actual.rename);
  return { ...actual, readFile: readFileMock, rename: renameMock };
});

vi.mock("./control-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./control-server")>();
  return { ...actual, createExternalControlServer: createServerMock };
});

import { readPrivateJson } from "./control-state-file";
import { createExternalControl } from "./index";
import {
  TEST_TOKEN,
  createTestPaths,
  testAppState,
  testControlOptions
} from "./external-control.test-support";

describe("external control resilience", () => {
  beforeEach(() => {
    readFileMock.mockReset();
    createServerMock.mockReset();
  });

  it("retries transient EBUSY/EPERM errors when reading state json", async () => {
    const busy = Object.assign(new Error("busy"), { code: "EBUSY" });
    const perm = Object.assign(new Error("perm"), { code: "EPERM" });
    const sample = {
      status: "disabled" as const,
      protocolVersion: 1,
      appVersion: "1.0.0",
      pid: 4242
    };
    readFileMock
      .mockRejectedValueOnce(busy)
      .mockRejectedValueOnce(perm)
      .mockResolvedValueOnce(JSON.stringify(sample));

    await expect(
      readPrivateJson(
        join(tmpdir(), "example-state.json"),
        ExternalControlStateFileSchema
      )
    ).resolves.toEqual(sample);
    expect(readFileMock).toHaveBeenCalledTimes(3);
  });

  it("self-heals after an unexpected control server close and cancels recovery on stop", async () => {
    readFileMock.mockRejectedValue(
      Object.assign(new Error("missing"), { code: "ENOENT" })
    );
    const { paths, cleanup } = await createTestPaths();
    const handlers: Array<{ onUnexpectedClose?: () => void }> = [];
    const startMock = vi.fn(async () => undefined);
    const stopMock = vi.fn(async () => undefined);
    createServerMock.mockImplementation(
      (opts: { onUnexpectedClose?: () => void }) => {
        handlers.push(opts);
        return {
          start: startMock,
          stop: stopMock,
          disconnectClient: vi.fn()
        };
      }
    );

    const control = createExternalControl({
      ...testControlOptions(paths),
      app: testAppState({ dataDirectory: () => paths.directory }),
      pid: 4242,
      createToken: () => TEST_TOKEN,
      warn: vi.fn()
    });

    try {
      await control.sync(true);
      expect(startMock).toHaveBeenCalledTimes(1);

      handlers[0]?.onUnexpectedClose?.();
      await vi.waitFor(() => expect(startMock).toHaveBeenCalledTimes(2), {
        timeout: 2_000
      });

      handlers[1]?.onUnexpectedClose?.();
      await control.stop();
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(startMock).toHaveBeenCalledTimes(2);
    } finally {
      await control.stop();
      await cleanup();
    }
  });

  it("starts again when Windows keeps refusing to replace the state file", async () => {
    readFileMock.mockRejectedValue(
      Object.assign(new Error("missing"), { code: "ENOENT" })
    );
    createServerMock.mockImplementation(() => ({
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      disconnectClient: vi.fn()
    }));
    const { paths, cleanup } = await createTestPaths();
    const control = createExternalControl({
      ...testControlOptions(paths),
      app: testAppState({ dataDirectory: () => paths.directory }),
      pid: 4242,
      createToken: () => TEST_TOKEN,
      warn: vi.fn()
    });
    // A polling bridge holds the file open during every attempt of one start.
    for (let attempt = 0; attempt < 4; attempt += 1)
      renameMock.mockRejectedValueOnce(
        Object.assign(new Error("in use"), { code: "EPERM" })
      );

    try {
      await control.sync(true);
      await expect(stat(paths.stateFile)).rejects.toThrow();
      await vi.waitFor(() => stat(paths.stateFile), { timeout: 3_000 });
    } finally {
      await control.stop();
      await cleanup();
    }
  });
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { withCommandDeadline } from "./command-deadline";
import { FolderCatalogStore } from "./folder-catalog-store";
import { writeBoundedProjectJson } from "./folder-catalog-store/paths-io";

vi.mock("./folder-catalog-store/paths-io", async (original) => {
  const paths =
    await original<typeof import("./folder-catalog-store/paths-io")>();
  return {
    ...paths,
    writeBoundedProjectJson: vi.fn(paths.writeBoundedProjectJson)
  };
});

it("expires queued recovery reads and writes without abandoning an in-flight write", async () => {
  const userDataPath = await mkdtemp(
    join(tmpdir(), "deepwrite-recovery-deadline-")
  );
  const actual = await vi.importActual<
    typeof import("./folder-catalog-store/paths-io")
  >("./folder-catalog-store/paths-io");
  let allowWrite!: () => void;
  const holding = new Promise<void>((resolve) => {
    allowWrite = resolve;
  });
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  vi.mocked(writeBoundedProjectJson).mockImplementationOnce(async (...args) => {
    signalStarted();
    await holding;
    await actual.writeBoundedProjectJson(...args);
  });
  const store = new FolderCatalogStore({ userDataPath });
  const drafts = {
    document: { title: "fixture", content: "original", dirty: true as const }
  };
  const saving = store.saveDraftRecovery(drafts);
  try {
    await started;
    vi.useFakeTimers();
    const write = withCommandDeadline(Date.now() + 50, () =>
      store.saveDraftRecovery({})
    );
    const read = withCommandDeadline(Date.now() + 50, () =>
      store.loadDraftRecovery()
    );
    const results = Promise.allSettled([write, read]);
    await vi.advanceTimersByTimeAsync(50);
    for (const result of await results) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "command_timeout" }
      });
    }
    vi.useRealTimers();
    allowWrite();
    await saving;
    await expect(store.loadDraftRecovery()).resolves.toEqual(drafts);
    await store.saveDraftRecovery({});
    await expect(store.loadDraftRecovery()).resolves.toEqual({});
  } finally {
    vi.useRealTimers();
    allowWrite();
    await saving.catch(() => undefined);
    await rm(userDataPath, { recursive: true, force: true });
  }
});

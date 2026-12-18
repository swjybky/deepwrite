import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { fixture } from "./test-support";
import { FileQueueBridge } from "./file-queue-bridge";
import { BookFolder } from "./path-guard";
import { json } from "./projection";

it("retries only the receipt after restarting with an unavailable outbox", async () => {
  const f = await fixture();
  const folder = new BookFolder(join(f.root, "queue"));
  const dispatch = vi.fn(async () => ({ result: { id: "created" } }));
  const create = () =>
    new FileQueueBridge(folder, f.book, () => ({}), dispatch, f.userDataPath);
  const input = "tasks/inbox/create.json";
  const output = "tasks/outbox/create.json";
  const write = folder.write.bind(folder);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const blocked = vi
    .spyOn(folder, "write")
    .mockImplementation(async (path, text) => {
      if (path === output) throw Error("outbox busy");
      return write(path, text);
    });
  let bridge = create();
  try {
    await folder.write(
      input,
      json({ tool: "manage_document", args: { action: "create" } })
    );
    await bridge.start();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await bridge.stop();
    blocked.mockRestore();
    bridge = create();
    await bridge.start();
    await vi.waitFor(async () =>
      expect(await folder.read(output)).toContain("created")
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {
    blocked.mockRestore();
    warn.mockRestore();
    await bridge.stop();
    await f.cleanup();
  }
});

it("does not replay an interrupted request and preserves committed results during sync failures", async () => {
  const f = await fixture();
  const folder = new BookFolder(join(f.root, "queue"));
  const state = new BookFolder(f.userDataPath);
  const dispatch = vi.fn(async () => ({
    result: { id: "committed" },
    syncFlushed: false
  }));
  const bridge = new FileQueueBridge(
    folder,
    f.book,
    () => ({}),
    dispatch,
    f.userDataPath
  );
  try {
    await state.write(
      "receipts/interrupted.json",
      json({
        id: "interrupted",
        error: { code: "bridge.outcome_unknown" },
        syncFlushed: false
      })
    );
    for (const id of ["interrupted", "next"])
      await folder.write(
        "tasks/inbox/" + id + ".json",
        json({ tool: "manage_document" })
      );
    await bridge.start();
    await vi.waitFor(async () => {
      expect(await folder.read("tasks/outbox/interrupted.json")).toContain(
        "bridge.outcome_unknown"
      );
      expect(
        JSON.parse((await folder.read("tasks/outbox/next.json"))!)
      ).toMatchObject({ result: { id: "committed" }, syncFlushed: false });
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {
    await bridge.stop();
    await f.cleanup();
  }
});

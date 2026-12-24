import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syncKey, type SyncRevision } from "@deepwrite/contracts";
import { SyncRemote } from "./remote";
import { connect, device, item, MemoryDav } from "./sync-test-support";

const works = ["book_1", "book_2", "book_3"].map((id) => ({
  ...item(`${id} 的正文\n`, id),
  title: id
}));
const prefetch = vi.fn(
  async (_spaceId: string, _revisions: SyncRevision[]): Promise<void> => {}
);
const prototype = SyncRemote.prototype as {
  prefetch?: typeof prefetch | undefined;
};

beforeEach(() => {
  prefetch.mockReset();
  prototype.prefetch = prefetch;
});
afterEach(() => {
  delete prototype.prefetch;
});

async function uploaded() {
  const dav = new MemoryDav();
  const source = device("source", dav, works);
  const space = await connect(source);
  await source.service.run({ kind: "sync" });
  const phone = device("phone", dav);
  await connect(phone, space);
  prefetch.mockClear();
  return { source, phone };
}

it("asks for the files of all changed works at once, and only for those", async () => {
  const { source, phone } = await uploaded();
  await phone.service.run({ kind: "sync" });
  expect(prefetch).toHaveBeenCalledTimes(1);
  expect(prefetch.mock.calls[0]![1].map(({ id }) => id).sort()).toEqual([
    "book_1",
    "book_2",
    "book_3"
  ]);
  prefetch.mockClear();

  const changed = { ...works[1]!, title: "改名" };
  source.workspace.set(syncKey(changed), changed);
  await source.service.run({ kind: "sync" });
  expect(prefetch).not.toHaveBeenCalled();
  await phone.service.run({ kind: "sync" });
  expect(
    prefetch.mock.calls.map((call) => call[1].map(({ id }) => id))
  ).toEqual([["book_2"]]);
});

it("still syncs work by work when fetching them together fails", async () => {
  const { phone } = await uploaded();
  prefetch.mockRejectedValue(new Error("lost"));
  const status = await phone.service.run({ kind: "sync" });
  expect(status.issues).toEqual([]);
  expect(phone.workspace.size).toBe(3);
});

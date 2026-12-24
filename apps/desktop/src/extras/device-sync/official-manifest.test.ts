import { describe, expect, it } from "vitest";
import {
  NO_KNOWN_MANIFEST,
  stableSyncJson,
  SyncManifestHistory,
  type LoadedSyncDevice,
  type SyncCommit
} from "@deepwrite/contracts";
import { sha256Hex } from "./official-pack-stream";
import { OfficialSyncRemote } from "./official-remote";

function commit(
  sequence: number,
  books: Record<string, string | null>
): SyncCommit {
  return {
    schemaVersion: 1,
    spaceId: "sp-1",
    deviceId: "phone",
    deviceName: "手机",
    sequence,
    createdAt: "2026-12-20T12:00:00.000Z",
    receipts: {},
    items: Object.fromEntries(
      Object.entries(books).map(([id, text]) => [
        `book:${id}`,
        {
          kind: "book" as const,
          id,
          title: id,
          clock: { phone: 1 },
          files:
            text === null
              ? null
              : {
                  "draft.md": { hash: sha256Hex(text), pack: sha256Hex(text) }
                }
        }
      ])
    )
  };
}
const loaded = (value: SyncCommit): LoadedSyncDevice => ({
  hash: sha256Hex(stableSyncJson(value)),
  commit: value
});
const same = Object.fromEntries(
  Array.from({ length: 30 }, (_, index) => [`same_${index}`, `正文 ${index}`])
);
const before = commit(1, { ...same, changed: "旧", removed: "删掉的" });
const after = commit(2, { ...same, changed: "新", added: "新增", gone: null });

function desktop(answer: (hashes: string[]) => string) {
  const asked: string[][] = [];
  const sent: string[] = [];
  const remote = new OfficialSyncRemote({
    endpoint: "https://relay.example.test",
    spaceId: "sp-1",
    deviceId: "pc",
    token: "dws_tok.1",
    runtime: {
      id: () => "id-1",
      now: () => "2026-12-20T12:00:00.000Z",
      hash: sha256Hex
    },
    fetchImpl: (async (url: string, init: RequestInit) => {
      if (url.endsWith("/session"))
        return new Response(
          JSON.stringify({
            online_peers: [{ device_id: "phone", agent_running: false }],
            staging_peers: [],
            expired_peers: [],
            quota: {}
          })
        );
      if (url.endsWith("/relay/transfers")) {
        asked.push(JSON.parse(String(init.body)).hashes);
        return new Response('{"transfer_id":"tr-1"}');
      }
      sent.push(answer(asked.at(-1)!));
      return new Response(sent.at(-1));
    }) as unknown as typeof fetch
  });
  return { remote, asked, sent };
}

/** A device of this version that published `records`, the last one being current. */
function peer(...records: SyncCommit[]) {
  const history = new SyncManifestHistory(sha256Hex);
  for (const record of records) history.add(stableSyncJson(record));
  return (hashes: string[]) =>
    history.answer(stableSyncJson(records.at(-1)), hashes);
}

describe("official sync manifests", () => {
  it("keeps the known record when the peer says nothing changed", async () => {
    const f = desktop(peer(before));
    const known = loaded(before);
    expect(await f.remote.devices("sp-1", [known])).toEqual([known]);
    expect(f.asked).toEqual([[known.hash]]);
    expect(f.sent[0]!.length).toBeLessThan(250);
  });

  it("receives only the changed, added and removed works", async () => {
    const f = desktop(peer(before, after));
    expect(await f.remote.devices("sp-1", [loaded(before)])).toEqual([
      loaded(after)
    ]);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).not.toContain("same_1");
  });

  it.each([
    ["an earlier version", () => stableSyncJson(after), [loaded(before)]],
    ["a first sync", peer(before, after), []],
    ["a forgotten record", peer(after), [loaded(before)]]
  ])("takes the whole record for %s", async (_name, answer, known) => {
    const f = desktop(answer);
    expect(await f.remote.devices("sp-1", known)).toEqual([loaded(after)]);
    expect(f.asked).toEqual([[known[0]?.hash ?? NO_KNOWN_MANIFEST]]);
  });

  it("asks again for the whole record when the result does not match its hash", async () => {
    const f = desktop((hashes) =>
      hashes.length
        ? peer(
            before,
            after
          )(hashes).replace('"removed":["book:removed"]', '"removed":[]')
        : stableSyncJson(after)
    );
    expect(await f.remote.devices("sp-1", [loaded(before)])).toEqual([
      loaded(after)
    ]);
    expect(f.asked).toEqual([[loaded(before).hash], []]);
  });

  it("gives earlier versions, which name no record, the whole one", () => {
    expect(peer(before, after)([])).toBe(stableSyncJson(after));
  });
});

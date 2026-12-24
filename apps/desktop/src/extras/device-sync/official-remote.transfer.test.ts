import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { SyncCommit, SyncRevision } from "@deepwrite/contracts";
import { OfficialSyncRemote } from "./official-remote";
import {
  decodePackStream,
  encodePackStream,
  sha256Hex
} from "./official-pack-stream";

const bodies = (count: number) =>
  Array.from({ length: count }, (_, index) => `第${index}章正文`);

function revisionOf(contents: string[]): SyncRevision {
  return {
    kind: "book",
    id: "1",
    title: "雾港手记",
    clock: { "peer-1": 1 },
    files: Object.fromEntries(
      contents.map((content, index) => {
        const hash = sha256Hex(content);
        return [`${index}.md`, { hash, pack: hash }];
      })
    )
  };
}

function commitOf(deviceId: string, contents: string[]): SyncCommit {
  return {
    schemaVersion: 1,
    spaceId: "sp-1",
    deviceId,
    deviceName: "PC",
    sequence: 1,
    createdAt: "2026-12-20T10:00:00.000Z",
    items: { "book:1": revisionOf(contents) },
    receipts: {}
  };
}

const json = (value: unknown) => new Response(JSON.stringify(value));

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Holds requests until `count` are under way, however long each took to get ready. */
function together(count: number): () => Promise<void> {
  let started = 0;
  let open = () => {};
  // The pause lets a request beyond `count` show up too.
  const all = new Promise<void>((done) => (open = done)).then(() => pause(20));
  return () => {
    if (++started === count) open();
    return all;
  };
}

/** A relay holding `contents`, which the peer staged and, when online, also serves itself. */
function relay(
  options: {
    contents?: string[];
    online?: boolean;
    packUpload?: { max_raw_bytes: number; max_objects: number };
    intercept?(
      method: string,
      path: string,
      attempt: number
    ): Response | undefined | Promise<Response | undefined>;
  } = {}
) {
  const { contents = [], online = false, packUpload } = options;
  const stored = new Map(contents.map((value) => [sha256Hex(value), value]));
  const received = new Map<string, string>();
  const requests: string[] = [];
  const transfers: { kind: string; hashes: string[] }[] = [];
  const waits: number[] = [];
  let active = 0;
  let mostActive = 0;
  const pack = (hashes: string[]) =>
    new Response(
      new Uint8Array(
        encodePackStream(
          hashes.flatMap((hash) => {
            const content = stored.get(hash);
            return content === undefined ? [] : [{ hash, content }];
          })
        )
      )
    );
  const answer = (method: string, path: string, init: RequestInit) => {
    const body = () => JSON.parse(String(init.body));
    if (path.endsWith("/session"))
      return json({
        online_peers: online
          ? [{ device_id: "peer-1", agent_running: false }]
          : [],
        staging_peers: [
          {
            device_id: "peer-1",
            device_name: "手机",
            batch_id: "bt-peer",
            commit_hash: "x",
            expires_at: "2026-12-23T12:00:00Z"
          }
        ],
        expired_peers: [],
        quota: {}
      });
    if (path.endsWith("/manifest"))
      return json({
        commit_json: JSON.stringify(commitOf("peer-1", contents))
      });
    if (path.endsWith("/relay/transfers")) {
      transfers.push(body());
      return json({ transfer_id: `tr-${transfers.length - 1}` });
    }
    const transfer = /\/transfers\/tr-(\d+)\/download$/.exec(path);
    if (transfer) {
      const { kind, hashes } = transfers[Number(transfer[1])]!;
      return kind === "manifest"
        ? new Response(JSON.stringify(commitOf("peer-1", contents)))
        : pack(hashes);
    }
    if (path.endsWith("/objects/batch")) return pack(body().hashes);
    if (path.endsWith("/staging/batches"))
      return json({
        batch_id: "bt-own",
        missing_hashes: body().upload_hashes,
        reusable_hashes: [],
        quota_remaining_bytes: 1,
        ...(packUpload ? { pack_upload: packUpload } : {})
      });
    if (path.endsWith("/objects/pack")) {
      const raw = gunzipSync(init.body as Uint8Array);
      for (const { hash, content } of decodePackStream(raw))
        received.set(hash, content);
      return json({});
    }
    if (method === "PUT") {
      const content = gunzipSync(init.body as Uint8Array).toString("utf8");
      received.set(path.split("/").at(-1)!, content);
      return json({});
    }
    if (path.endsWith("/commit"))
      return json({ batch_id: "bt-own", expires_at: "", disk_bytes: 0 });
    return new Response("{}", { status: 404 });
  };
  const remote = new OfficialSyncRemote({
    endpoint: "https://relay.example.test",
    spaceId: "sp-1",
    deviceId: "dev-1",
    token: "dws_tok.1",
    runtime: {
      id: () => "id-1",
      now: () => "2026-12-20T12:00:00.000Z",
      hash: sha256Hex
    },
    wait: async (ms) => {
      waits.push(ms);
      await new Promise((resolve) => setTimeout(resolve, 1));
    },
    fetchImpl: (async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      const path = new URL(url).pathname;
      const request = `${method} ${path}`;
      requests.push(request);
      mostActive = Math.max(mostActive, ++active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        const attempt = requests.filter((entry) => entry === request).length;
        return (
          (await options.intercept?.(method, path, attempt)) ??
          answer(method, path, init)
        );
      } finally {
        active--;
      }
    }) as unknown as typeof fetch
  });
  const progress: [number, number][] = [];
  remote.setFileProgress((...entry) => progress.push(entry));
  return {
    remote,
    requests,
    transfers,
    received,
    waits,
    progress,
    count: (part: string) =>
      requests.filter((entry) => entry.includes(part)).length,
    mostActive: () => mostActive,
    publish: async (values: string[]) => {
      await remote.uploadContents("sp-1", values);
      return remote.publish(commitOf("dev-1", values));
    }
  };
}

describe("uploading to staging", () => {
  it("sends a thousand files in a handful of packs", async () => {
    const files = bodies(1_000);
    const f = relay({
      packUpload: { max_raw_bytes: 8 * 1024 * 1024, max_objects: 400 }
    });
    await f.publish(files);
    expect(f.count("/objects/pack")).toBe(3);
    expect(f.count("PUT ")).toBe(0);
    expect(new Set(f.received.values())).toEqual(new Set(files));
    expect(f.progress[0]).toEqual([0, 1_000]);
    expect(f.progress.at(-1)).toEqual([1_000, 1_000]);
  });

  it("keeps packs within the relay's size and sends a larger file alone", async () => {
    const files = ["a".repeat(60), "b".repeat(60), "c".repeat(200), "d"];
    const f = relay({ packUpload: { max_raw_bytes: 100, max_objects: 400 } });
    await f.publish(files);
    expect(f.count("/objects/pack")).toBe(2);
    expect(f.count("PUT ")).toBe(1);
    expect(new Set(f.received.values())).toEqual(new Set(files));
  });

  it("sends single files side by side to a relay without packs", async () => {
    const allBusy = together(16);
    const f = relay({
      intercept: async (method) => {
        if (method === "PUT") await allBusy();
        return undefined;
      }
    });
    await f.publish(bodies(50));
    expect(f.count("PUT ")).toBe(50);
    expect(f.received.size).toBe(50);
    expect(f.mostActive()).toBe(16);
  });

  it("never commits after a failed file and starts no further ones", async () => {
    // One file is refused once all lanes are busy; the others arrive after the upload has failed.
    const allBusy = together(16);
    let answerOthers = () => {};
    const failed = new Promise<void>((done) => (answerOthers = done));
    let refused = false;
    const f = relay({
      intercept: async (method) => {
        if (method !== "PUT") return undefined;
        await allBusy();
        if (!refused) {
          refused = true;
          return new Response('{"error":"SYNC_QUOTA_EXCEEDED"}', {
            status: 413
          });
        }
        await failed;
        return undefined;
      }
    });
    await expect(f.publish(bodies(50))).rejects.toThrow("200 MB");
    answerOthers();
    // Time for a wrongly started file to show up.
    await pause(50);
    expect(f.received.size).toBe(15);
    expect(f.count("PUT ")).toBe(16);
    expect(f.count("/commit")).toBe(0);
  });

  it("waits once for all transfers when the relay asks for a pause", async () => {
    const allBusy = together(16);
    const f = relay({
      intercept: async (method, _path, attempt) => {
        if (method !== "PUT" || attempt > 1) return undefined;
        await allBusy();
        return new Response("{}", { status: 429 });
      }
    });
    await f.publish(bodies(16));
    expect(f.received.size).toBe(16);
    expect(f.waits).toEqual([2_000]);
  });

  it("sends a file again after a lost connection, but not the commit", async () => {
    const lost = relay({
      intercept: (method, _path, attempt) => {
        if (method === "PUT" && attempt === 1) throw new TypeError("lost");
        return undefined;
      }
    });
    await lost.publish(bodies(1));
    expect(lost.received.size).toBe(1);

    const commitLost = relay({
      intercept: (_method, path) => {
        if (path.endsWith("/commit")) throw new TypeError("lost");
        return undefined;
      }
    });
    await expect(commitLost.publish(bodies(1))).rejects.toThrow("稍后重试");
    expect(commitLost.count("/commit")).toBe(1);
  });
});

describe("downloading", () => {
  it.each([true, false])(
    "fetches many files in packs, peer online: %s",
    async (online) => {
      const contents = bodies(450);
      const f = relay({ contents, online });
      await f.remote.devices("sp-1");
      const revision = revisionOf(contents);
      await f.remote.prefetch("sp-1", [revision]);
      const sent = f.requests.length;
      const objects = f.transfers.filter(({ kind }) => kind === "objects");
      // One control frame to the peer holds at most 16 KB.
      expect(objects.map(({ hashes }) => hashes.length)).toEqual(
        online ? [200, 200, 50] : []
      );
      expect(f.count("/objects/batch")).toBe(online ? 0 : 3);
      const read = await Promise.all(
        Object.values(revision.files!).map((ref) =>
          f.remote.readContent("sp-1", ref)
        )
      );
      expect(read).toEqual(contents);
      expect(f.requests).toHaveLength(sent);
    }
  );

  it("reads the staged copy when the peer's transfer is lost", async () => {
    const contents = bodies(3);
    const f = relay({
      contents,
      online: true,
      intercept: (_method, path) => {
        if (path.endsWith("/tr-1/download")) throw new TypeError("lost");
        return undefined;
      }
    });
    await f.remote.devices("sp-1");
    await f.remote.prefetch("sp-1", [revisionOf(contents)]);
    expect(f.count("/objects/batch")).toBe(1);
  });
});

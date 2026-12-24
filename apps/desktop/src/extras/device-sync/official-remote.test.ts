import { describe, expect, it, vi } from "vitest";
import { OfficialSyncRemote, savedOfficialSnapshot } from "./official-remote";
import { sha256Hex } from "./official-pack-stream";
import type { SyncCommit, SyncMetadata } from "@deepwrite/contracts";

function makeRuntime() {
  return {
    id: () => "id-1",
    now: () => "2026-12-20T12:00:00.000Z",
    hash: (v: string) => sha256Hex(v)
  };
}

describe("OfficialSyncRemote strict incremental & errors", () => {
  it("lists every hash in the batch but uploads only the 1 changed chapter out of 100", async () => {
    const putPaths: string[] = [];
    let batchBody: { mode: string; upload_hashes: string[] } | undefined;
    const files: Record<string, string> = {};
    const prevItems: SyncCommit["items"]["book:1"]["files"] = {};
    const nextItems: SyncCommit["items"]["book:1"]["files"] = {};

    for (let i = 1; i <= 100; i++) {
      const text = `chapter-${i}-original-body`;
      const h = sha256Hex(text);
      files[`chapters/${i}.md`] = text;
      prevItems![`chapters/${i}.md`] = { hash: h, pack: h };
      nextItems![`chapters/${i}.md`] = { hash: h, pack: h };
    }
    const changedText = "chapter-100-edited-body";
    const changedHash = sha256Hex(changedText);
    files["chapters/100.md"] = changedText;
    nextItems!["chapters/100.md"] = { hash: changedHash, pack: changedHash };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/staging/batches")) {
        batchBody = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({
            batch_id: "bt-1",
            missing_hashes: [changedHash],
            reusable_hashes: [],
            quota_remaining_bytes: 200_000_000
          }),
          { status: 200 }
        );
      }
      if (init?.method === "PUT") {
        putPaths.push(url);
        return new Response(JSON.stringify({ hash: changedHash }), {
          status: 201
        });
      }
      if (url.endsWith("/commit")) {
        return new Response(
          JSON.stringify({
            batch_id: "bt-1",
            expires_at: "2026-12-23T12:00:00Z",
            disk_bytes: 120
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    });

    const overlayUpdates: { changedFiles: number; skippedFiles: number }[] = [];
    const remote = new OfficialSyncRemote({
      endpoint: "https://relay.example.test",
      spaceId: "sp-1",
      deviceId: "dev-1",
      token: "dws_tok.1",
      runtime: makeRuntime(),
      fetchImpl: fetchMock as unknown as typeof fetch,
      onOverlay: (ov) => {
        if (ov.lastTransferSummary) {
          overlayUpdates.push({
            changedFiles: ov.lastTransferSummary.changedFiles,
            skippedFiles: ov.lastTransferSummary.skippedFiles
          });
        }
      }
    });
    await remote.uploadContents("sp-1", Object.values(files));

    const prevCommit: SyncCommit = {
      schemaVersion: 1,
      spaceId: "sp-1",
      deviceId: "dev-1",
      deviceName: "PC",
      sequence: 1,
      createdAt: "2026-12-20T10:00:00.000Z",
      items: {
        "book:1": {
          kind: "long-book",
          id: "1",
          title: "雾港手记",
          clock: { "dev-1": 1 },
          files: prevItems
        }
      },
      receipts: {}
    };
    const nextCommit: SyncCommit = {
      ...prevCommit,
      sequence: 2,
      items: {
        "book:1": {
          kind: "long-book",
          id: "1",
          title: "雾港手记",
          clock: { "dev-1": 2 },
          files: nextItems
        }
      }
    };

    await remote.publish(nextCommit, prevCommit);
    expect(batchBody?.mode).toBe("delta");
    expect(batchBody?.upload_hashes).toHaveLength(100);
    expect(batchBody?.upload_hashes).toContain(changedHash);
    expect(putPaths).toHaveLength(1);
    expect(putPaths[0]).toContain(changedHash);
    expect(overlayUpdates.at(-1)).toEqual({
      changedFiles: 1,
      skippedFiles: 99
    });
  });

  it("refreshes dws token once on 401 and surfaces SYNC_STAGING_EXPIRED on 410", async () => {
    const authHeaders: string[] = [];
    let callIdx = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      authHeaders.push(
        (init?.headers as Record<string, string>)?.Authorization ?? ""
      );
      callIdx++;
      if (callIdx === 1) {
        return new Response(JSON.stringify({ error: "SYNC_AUTH_EXPIRED" }), {
          status: 401
        });
      }
      if (callIdx === 2) {
        return new Response(
          JSON.stringify({
            online_peers: [],
            staging_peers: [],
            expired_peers: [],
            quota: {
              used_bytes: 0,
              limit_bytes: 200_000_000,
              remaining_bytes: 200_000_000,
              staging_ttl_hours: 72,
              max_object_bytes: 20_000_000,
              max_devices: 5
            }
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: "SYNC_STAGING_EXPIRED" }), {
        status: 410
      });
    });

    const remote = new OfficialSyncRemote({
      endpoint: "https://relay.example.test",
      spaceId: "sp-1",
      deviceId: "dev-1",
      token: "dws_old",
      runtime: makeRuntime(),
      fetchImpl: fetchMock as unknown as typeof fetch,
      refreshToken: async () => "dws_new"
    });
    await remote.devices("sp-1");
    expect(authHeaders).toEqual(["Bearer dws_old", "Bearer dws_new"]);

    await expect(
      remote.readContent("sp-1", { hash: sha256Hex("x"), pack: sha256Hex("x") })
    ).rejects.toThrow("其他设备 3 天前的临时中转已自动清除");
  });

  describe("automatic sync", () => {
    const revision = (body: string): SyncCommit["items"][string] => ({
      kind: "book",
      id: "1",
      title: "雾港手记",
      clock: { "dev-1": 1 },
      files: { "a.md": { hash: sha256Hex(body), pack: sha256Hex(body) } }
    });
    const commitOf = (
      deviceId: string,
      items: SyncCommit["items"]
    ): SyncCommit => ({
      schemaVersion: 1,
      spaceId: "sp-1",
      deviceId,
      deviceName: "PC",
      sequence: 1,
      createdAt: "2026-12-20T10:00:00.000Z",
      items,
      receipts: {}
    });
    /** A relay that records what is staged. The peer holds the given items. */
    function relay(options: {
      online: boolean;
      peerItems?: SyncCommit["items"];
      peerRecord?: string;
      extra?: Partial<ConstructorParameters<typeof OfficialSyncRemote>[0]>;
    }) {
      const events: string[] = [];
      const json = (value: unknown) =>
        new Response(JSON.stringify(value), { status: 200 });
      const remote = new OfficialSyncRemote({
        endpoint: "https://relay.example.test",
        spaceId: "sp-1",
        deviceId: "dev-1",
        token: "dws_tok.1",
        runtime: makeRuntime(),
        autoSync: true,
        onSyncPublished: () => events.push("notify"),
        ...options.extra,
        fetchImpl: (async (url: string) => {
          if (url.endsWith("/session"))
            return json({
              online_peers: [
                { device_id: "dev-1", agent_running: false },
                ...(options.online
                  ? [{ device_id: "peer-1", agent_running: false }]
                  : [])
              ],
              staging_peers: [],
              expired_peers: [],
              quota: {}
            });
          if (url.endsWith("/relay/transfers"))
            return json({ transfer_id: "tr-1" });
          if (url.endsWith("/transfers/tr-1/download"))
            return new Response(
              options.peerRecord ??
                JSON.stringify(commitOf("peer-1", options.peerItems ?? {})),
              { status: 200 }
            );
          if (url.endsWith("/staging/batches")) {
            events.push("stage");
            return json({
              batch_id: "bt-1",
              missing_hashes: [],
              reusable_hashes: [],
              quota_remaining_bytes: 1
            });
          }
          if (url.endsWith("/commit"))
            return json({
              batch_id: "bt-1",
              expires_at: "2026-12-23T12:00:00Z",
              disk_bytes: 0
            });
          return new Response("{}", { status: 404 });
        }) as unknown as typeof fetch
      });
      return { remote, events };
    }

    it("stores a change in the relay when no other device is online", async () => {
      const { remote, events } = relay({ online: false });
      await remote.devices("sp-1");
      await remote.publish(commitOf("dev-1", { "book:1": revision("新") }));
      expect(events).toEqual(["stage"]);
    });

    it("stores nothing when an online device fetched the change, and stores it when none did", async () => {
      for (const acked of [true, false]) {
        const { remote, events } = relay({
          online: true,
          extra: { waitForRelayAck: async () => acked }
        });
        await remote.devices("sp-1");
        await remote.publish(commitOf("dev-1", { "book:1": revision("新") }));
        expect(events).toEqual(acked ? ["notify"] : ["notify", "stage"]);
      }
    });

    it("neither stores nor announces what it only received", async () => {
      const items = { "book:1": revision("对方的") };
      const { remote, events } = relay({ online: true, peerItems: items });
      await remote.devices("sp-1");
      await remote.publish(commitOf("dev-1", items));
      expect(events).toEqual([]);
    });

    it("announces a deletion although it uploads no file", async () => {
      const previous = commitOf("dev-1", { "book:1": revision("旧") });
      const { remote, events } = relay({
        online: true,
        extra: { waitForRelayAck: async () => true }
      });
      await remote.devices("sp-1");
      await remote.publish(
        commitOf("dev-1", {
          "book:1": { ...revision("旧"), clock: { "dev-1": 2 }, files: null }
        }),
        previous
      );
      expect(events).toEqual(["notify"]);
    });

    it("answers a notification without waiting for its sender", async () => {
      const waitForRelayAck = vi.fn(async () => true);
      const { remote, events } = relay({
        online: true,
        extra: { noPushBack: true, waitForRelayAck }
      });
      await remote.devices("sp-1");
      await remote.publish(commitOf("dev-1", { "book:1": revision("合并") }));
      expect(waitForRelayAck).not.toHaveBeenCalled();
      expect(events).toEqual(["stage", "notify"]);
    });

    it("leaves out a device whose record is damaged and names it", async () => {
      const { remote } = relay({ online: true, peerRecord: "{broken" });
      expect(await remote.devices("sp-1")).toEqual([]);
      expect(remote.unreadableDevices()).toEqual([
        { id: "peer-1", name: "peer-1" }
      ]);
    });
  });

  it("skips staging on manual sync when online peer acks relay pull", async () => {
    const stagingCalls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/staging/")) stagingCalls.push(url);
      if (url.endsWith("/session")) {
        return new Response(
          JSON.stringify({
            online_peers: [{ device_id: "peer-1", agent_running: false }],
            staging_peers: [],
            expired_peers: [],
            quota: {
              used_bytes: 0,
              limit_bytes: 200_000_000,
              remaining_bytes: 200_000_000,
              staging_ttl_hours: 72,
              max_object_bytes: 20_000_000,
              max_devices: 5
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/relay/transfers")) {
        return new Response(JSON.stringify({ transfer_id: "tr-2" }), {
          status: 200
        });
      }
      if (url.endsWith("/transfers/tr-2/download")) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            spaceId: "sp-1",
            deviceId: "peer-1",
            deviceName: "Peer",
            sequence: 1,
            createdAt: "2026-12-20T10:00:00.000Z",
            items: {},
            receipts: {}
          }),
          { status: 200, headers: { "X-DW-Stream-Format": "manifest" } }
        );
      }
      return new Response("{}", { status: 404 });
    });
    const waitForRelayAck = vi.fn(async () => true);
    const remote = new OfficialSyncRemote({
      endpoint: "https://relay.example.test",
      spaceId: "sp-1",
      deviceId: "dev-1",
      token: "dws_tok.1",
      runtime: makeRuntime(),
      fetchImpl: fetchMock as unknown as typeof fetch,
      waitForRelayAck
    });
    await remote.devices("sp-1");
    await remote.publish({
      schemaVersion: 1,
      spaceId: "sp-1",
      deviceId: "dev-1",
      deviceName: "PC",
      sequence: 2,
      createdAt: "2026-12-20T10:00:00.000Z",
      items: {
        "book:1": {
          kind: "long-book",
          id: "1",
          title: "雾港手记",
          clock: { "dev-1": 2 },
          files: { "a.md": { hash: sha256Hex("a"), pack: sha256Hex("a") } }
        }
      },
      receipts: {}
    });
    expect(waitForRelayAck).toHaveBeenCalledWith(2, 10_000);
    expect(stagingCalls).toHaveLength(0);
  });

  it("loads this device's own commit and republishes when staging lacks it", async () => {
    const own: SyncCommit = {
      schemaVersion: 1,
      spaceId: "sp-1",
      deviceId: "dev-1",
      deviceName: "PC",
      sequence: 3,
      createdAt: "2026-12-20T10:00:00.000Z",
      items: {},
      receipts: {}
    };
    const session = (ownStagingHash: string | null) => ({
      online_peers: [{ device_id: "dev-1", agent_running: false }],
      staging_peers: ownStagingHash
        ? [
            {
              device_id: "dev-1",
              device_name: "PC",
              platform: "desktop",
              batch_id: "bt-own",
              mode: "delta",
              commit_hash: ownStagingHash,
              disk_bytes: 0,
              expires_at: "2026-12-23T12:00:00Z",
              remaining_seconds: 1
            }
          ]
        : [],
      expired_peers: [],
      quota: {
        used_bytes: 0,
        limit_bytes: 1,
        remaining_bytes: 1,
        staging_ttl_hours: 72,
        max_object_bytes: 1,
        max_devices: 5
      }
    });
    const make = (ownStagingHash: string | null) =>
      new OfficialSyncRemote({
        endpoint: "https://relay.example.test",
        spaceId: "sp-1",
        deviceId: "dev-1",
        token: "dws_tok.1",
        runtime: makeRuntime(),
        fetchImpl: (async () =>
          new Response(JSON.stringify(session(ownStagingHash)), {
            status: 200
          })) as unknown as typeof fetch,
        loadOwnCommit: async () => own
      });
    const { stableSyncJson } = await import("@deepwrite/contracts");
    const ownHash = sha256Hex(stableSyncJson(own));

    const relayOnly = make(null);
    const devices = await relayOnly.devices("sp-1");
    expect(devices).toEqual([{ hash: ownHash, commit: own }]);
    expect(relayOnly.shouldForcePublish()).toBe(true);

    const staged = make(ownHash);
    await staged.devices("sp-1");
    expect(staged.shouldForcePublish()).toBe(false);
  });

  it("rebuilds the relay snapshot from saved sync state after a restart", async () => {
    const { stableSyncJson } = await import("@deepwrite/contracts");
    const body = "第一章正文";
    const hash = sha256Hex(body);
    const revision = {
      kind: "book",
      id: "b1",
      title: "Rain",
      clock: { "dev-1": 1 },
      files: { "chapters/1.md": { hash, pack: hash } }
    } as unknown as SyncCommit["items"][string];
    const published: SyncCommit = {
      schemaVersion: 1,
      spaceId: "sp-1",
      deviceId: "dev-1",
      deviceName: "PC",
      sequence: 2,
      createdAt: "2026-12-20T10:00:00.000Z",
      items: { "book:b1": revision },
      receipts: {}
    };
    const metadata = {
      config: { provider: "official", spaceId: "sp-1", deviceId: "dev-1" },
      published,
      ancestors: {},
      baselines: {
        "book:b1": {
          revision,
          item: {
            kind: "book",
            id: "b1",
            title: "Rain",
            files: { "chapters/1.md": body }
          }
        }
      }
    } as unknown as SyncMetadata;
    const snapshot = savedOfficialSnapshot(metadata, sha256Hex);
    expect(snapshot?.commitJson).toBe(stableSyncJson(published));
    expect(snapshot?.contents.get(hash)).toBe(body);
    expect(
      savedOfficialSnapshot(
        { ...metadata, config: { ...metadata.config!, spaceId: "sp-2" } },
        sha256Hex
      )
    ).toBeNull();
  });

  it("waits out the per-minute request limit instead of failing the upload", async () => {
    const waits: number[] = [];
    let attempts = 0;
    const remote = new OfficialSyncRemote({
      endpoint: "https://relay.example.test",
      spaceId: "sp-1",
      deviceId: "dev-1",
      token: "dws_tok.1",
      runtime: makeRuntime(),
      wait: async (ms) => {
        waits.push(ms);
      },
      fetchImpl: (async () =>
        ++attempts < 3
          ? new Response('{"error":"rate_limited"}', { status: 429 })
          : new Response(
              JSON.stringify({
                online_peers: [],
                staging_peers: [],
                expired_peers: [],
                quota: {}
              })
            )) as unknown as typeof fetch
    });
    await expect(remote.devices("sp-1")).resolves.toEqual([]);
    expect(waits).toEqual([2_000, 4_000]);
  });
});

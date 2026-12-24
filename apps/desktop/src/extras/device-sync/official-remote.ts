import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import {
  NO_KNOWN_MANIFEST,
  readManifestAnswer,
  stableSyncJson,
  syncCommitSchema,
  syncKey,
  type LoadedSyncDevice,
  type OfficialSyncExpiredPeer,
  type OfficialSyncQuota,
  type OfficialSyncTransferSummary,
  type SyncClock,
  type SyncCommit,
  type SyncFileRef,
  type SyncItem,
  type SyncMetadata,
  type SyncRemotePort,
  type SyncRevision,
  type SyncRuntime,
  type SyncSpace
} from "@deepwrite/contracts";
import { checkedRemoteItem } from "./engine/content-store";
import {
  decodePackStream,
  encodePackStream,
  officialSyncErrorText,
  sha256Hex,
  SYNC_STREAM_FORMAT_PACK
} from "./official-pack-stream";
import type { LocalSyncSnapshot } from "./official-ctrl-client";

/** The relay allows a fixed number of requests per device per minute; these waits outlast one window. */
const RATE_LIMIT_WAITS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
const RECONNECT_WAITS_MS = [2_000, 4_000];

const REQUEST_TIMEOUT_MS = 60_000;
/** The slowest connection a transfer may have before it counts as dead. */
const SLOWEST_BYTES_PER_MS = 16;
const DOWNLOAD_TIMEOUT_MS = 300_000;

/** A request for objects reaches the peer in one 16 KB control frame of 64-digit hashes. */
const HASHES_PER_DOWNLOAD = 200;
const DOWNLOADS_AT_ONCE = 4;
const PACKS_AT_ONCE = 3;
/** Only for a relay that takes one file per request. */
const FILES_AT_ONCE = 16;

const gzipAsync = promisify(gzip);

/** Runs the jobs a few at a time; after a failure no further job starts. */
async function inParallel<T>(
  jobs: T[],
  atOnce: number,
  run: (job: T) => Promise<void>
): Promise<void> {
  const waiting = [...jobs];
  await Promise.all(
    Array.from({ length: Math.min(atOnce, jobs.length) }, async () => {
      try {
        for (let job = waiting.shift(); job; job = waiting.shift())
          await run(job);
      } catch (error) {
        waiting.length = 0;
        throw error;
      }
    })
  );
}

function chunksOf<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let at = 0; at < values.length; at += size)
    chunks.push(values.slice(at, at + size));
  return chunks;
}

/** Hashes of an item's files. The text is kept beside its hash: a file replaced in place is hashed again. */
const itemHashes = new WeakMap<
  SyncItem,
  Map<string, { content: string; hash: string }>
>();
function fileHashes(
  item: SyncItem | null,
  hash: (content: string) => string
): { content: string; hash: string }[] {
  if (!item) return [];
  let files = itemHashes.get(item);
  if (!files) itemHashes.set(item, (files = new Map()));
  return Object.entries(item.files).map(([path, content]) => {
    let entry = files.get(path);
    if (entry?.content !== content)
      files.set(path, (entry = { content, hash: hash(content) }));
    return entry;
  });
}

/**
 * The relay snapshot this device last published, rebuilt from saved sync state
 * so peers can pull it before this device syncs again after a restart.
 */
export function savedOfficialSnapshot(
  metadata: SyncMetadata,
  hash: (content: string) => string
): LocalSyncSnapshot | null {
  const { config, published } = metadata;
  if (
    config?.provider !== "official" ||
    !published ||
    published.spaceId !== config.spaceId ||
    published.deviceId !== config.deviceId
  )
    return null;
  let contents: Map<string, string> | undefined;
  return {
    commitJson: stableSyncJson(syncCommitSchema.parse(published)),
    // Hashing every work at launch would block it; most often no peer asks for a file.
    get contents() {
      if (contents) return contents;
      contents = new Map();
      for (const { item } of [
        ...Object.values(metadata.ancestors).flat(),
        ...Object.values(metadata.baselines)
      ])
        for (const file of fileHashes(item, hash))
          contents.set(file.hash, file.content);
      return contents;
    }
  };
}

export interface OfficialRemoteOverlay {
  channelMode: "official-relay" | "official-staging";
  stagingExpiresAt: string | null;
  onlineDeviceIds: string[];
  expiredPeers: OfficialSyncExpiredPeer[];
  quota: OfficialSyncQuota | null;
  lastTransferSummary: OfficialSyncTransferSummary | null;
}

export interface OfficialSyncRemoteOptions {
  endpoint: string;
  spaceId: string;
  deviceId: string;
  token: string;
  runtime: SyncRuntime;
  signal?: AbortSignal | undefined;
  forceFullSnapshot?: boolean | undefined;
  autoSync?: boolean | undefined;
  noPushBack?: boolean | undefined;
  fetchImpl?: typeof fetch;
  refreshToken?(): Promise<string | null>;
  onTokenRefreshed?(token: string): void;
  onOverlay?(overlay: OfficialRemoteOverlay): void;
  onSnapshotUpdated?(snapshot: LocalSyncSnapshot): void;
  onSyncPublished?(info: {
    sequence: number;
    hasChanges: boolean;
    trigger: "manual" | "auto";
    noPushBack: boolean;
  }): void;
  waitForRelayAck?(sequence: number, timeoutMs: number): Promise<boolean>;
  /** This device's last published commit, which the relay never serves back to it. */
  loadOwnCommit?(): Promise<SyncCommit | null>;
  wait?(ms: number): Promise<void>;
}

interface SessionPayload {
  online_peers: { device_id: string; agent_running: boolean }[];
  staging_peers: {
    device_id: string;
    device_name: string;
    platform: string;
    batch_id: string;
    mode: "delta" | "full_snapshot";
    commit_hash: string;
    disk_bytes: number;
    expires_at: string;
    remaining_seconds: number;
  }[];
  expired_peers: {
    device_id: string;
    device_name: string;
    expired_at: string;
  }[];
  quota: {
    used_bytes: number;
    limit_bytes: number;
    remaining_bytes: number;
    staging_ttl_hours: number;
    max_object_bytes: number;
    max_devices: number;
  };
}

interface StagingDraft {
  batch_id: string;
  missing_hashes: string[];
  reusable_hashes: string[];
  quota_remaining_bytes: number;
  /** Present when the relay takes many files in one request. */
  pack_upload?: { max_raw_bytes: number; max_objects: number };
}

interface StagedObject {
  hash: string;
  content: string;
  rawBytes: number;
}

class OfficialApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly reason?: string
  ) {
    super(officialSyncErrorText(code));
  }
}

export class OfficialSyncRemote implements SyncRemotePort {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private token: string;
  private refreshedOnce = false;
  private readonly contents = new Map<string, string>();
  private readonly hashSource = new Map<
    string,
    { deviceId: string; batchId?: string }
  >();
  private onlinePeerIds = new Set<string>();
  private stagingBatchByDevice = new Map<string, string>();
  private unreadable: { id: string; name: string }[] = [];
  /** Versions other devices already publish; receiving one is no news to them. */
  private peerRevisions: SyncRevision[] = [];
  /** Shared by all transfers, so that one refusal quiets every one of them. */
  private rateLimitWait: Promise<void> | null = null;
  private ownCommitHash: string | null = null;
  private ownStagingCommitHash: string | null = null;
  private fileProgress:
    ((completed: number, total: number) => void) | undefined;
  private overlay: OfficialRemoteOverlay = {
    channelMode: "official-staging",
    stagingExpiresAt: null,
    onlineDeviceIds: [],
    expiredPeers: [],
    quota: null,
    lastTransferSummary: null
  };

  constructor(private readonly options: OfficialSyncRemoteOptions) {
    this.base = options.endpoint.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  shouldForcePublish(): boolean {
    if (this.options.forceFullSnapshot) return true;
    // An unchanged commit still has to reach staging when only the relay carried it.
    return (
      (!this.options.autoSync || this.onlinePeerIds.size === 0) &&
      this.ownCommitHash !== null &&
      this.ownCommitHash !== this.ownStagingCommitHash
    );
  }

  async retainContents(items: Iterable<SyncItem | null>): Promise<void> {
    await this.reuseItems([...items]);
  }

  adoptPublished(commit: SyncCommit): void {
    this.options.onSnapshotUpdated?.({
      commitJson: stableSyncJson(syncCommitSchema.parse(commit)),
      contents: new Map(this.contents)
    });
  }

  setFileProgress(listener: (completed: number, total: number) => void): void {
    this.fileProgress = listener;
  }

  async reuseItems(items: (SyncItem | null)[]): Promise<void> {
    for (const item of items) {
      for (const { hash, content } of fileHashes(
        item,
        this.options.runtime.hash
      ))
        this.contents.set(hash, content);
    }
  }

  async spaces(): Promise<SyncSpace[]> {
    return [
      {
        schemaVersion: 1,
        id: this.options.spaceId,
        name: "默认同步空间",
        createdAt: this.options.runtime.now(),
        itemCount: 0,
        lastUpdatedAt: null
      }
    ];
  }

  async createSpace(name: string): Promise<SyncSpace> {
    return {
      schemaVersion: 1,
      id: this.options.spaceId,
      name,
      createdAt: this.options.runtime.now(),
      itemCount: 0,
      lastUpdatedAt: null
    };
  }

  private async request(
    method: string,
    path: string,
    init: {
      body?: BodyInit | null;
      headers?: Record<string, string>;
      timeoutMs?: number;
      /** Not to be sent again when its answer is lost. */
      once?: boolean;
    } = {}
  ): Promise<Response> {
    const send = async (tok: string) => {
      for (const ms of [...RECONNECT_WAITS_MS, null]) {
        const timeout = AbortSignal.timeout(
          Math.ceil(init.timeoutMs ?? REQUEST_TIMEOUT_MS)
        );
        const { signal } = this.options;
        try {
          return await this.fetchImpl(`${this.base}${path}`, {
            method,
            headers: {
              Authorization: `Bearer ${tok}`,
              ...(init.headers ?? {})
            },
            body: init.body ?? null,
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          if (init.once || ms === null) break;
          await this.wait(ms);
        }
      }
      throw new OfficialApiError(0, undefined);
    };
    // Uploading a long work can be one request per file, so the limit is a normal event.
    const doFetch = async (tok: string) => {
      await this.rateLimitWait;
      let response = await send(tok);
      for (const ms of RATE_LIMIT_WAITS_MS) {
        if (response.status !== 429) break;
        await (this.rateLimitWait ??= this.wait(ms).finally(() => {
          this.rateLimitWait = null;
        }));
        response = await send(tok);
      }
      return response;
    };

    let res = await doFetch(this.token);
    if (
      res.status === 401 &&
      !this.refreshedOnce &&
      this.options.refreshToken
    ) {
      this.refreshedOnce = true;
      const renewed = await this.options.refreshToken();
      if (renewed) {
        this.token = renewed;
        this.options.onTokenRefreshed?.(renewed);
        res = await doFetch(this.token);
      }
    }
    if (!res.ok) {
      let code: string | undefined;
      let reason: string | undefined;
      try {
        const errBody = (await res.json()) as {
          error?: string;
          reason?: string;
        };
        code = errBody.error;
        reason = errBody.reason;
      } catch {
        // Non-JSON error body.
      }
      throw new OfficialApiError(res.status, code, reason);
    }
    return res;
  }

  private async wait(ms: number): Promise<void> {
    if (this.options.wait) return this.options.wait(ms);
    const signal = this.options.signal;
    await delay(ms, undefined, signal ? { signal } : {});
  }

  unreadableDevices(): { id: string; name: string }[] {
    return this.unreadable;
  }

  async devices(
    spaceId: string,
    known: LoadedSyncDevice[] = []
  ): Promise<LoadedSyncDevice[]> {
    this.unreadable = [];
    this.peerRevisions = [];
    const res = await this.request(
      "POST",
      `/v1/sync/spaces/${encodeURIComponent(spaceId)}/session`,
      {
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }
    );
    const session = (await res.json()) as SessionPayload;

    this.onlinePeerIds = new Set(
      session.online_peers
        .map((peer) => peer.device_id)
        .filter((id) => id !== this.options.deviceId)
    );
    this.stagingBatchByDevice.clear();
    this.ownStagingCommitHash = null;
    let soonestExpiry: string | null = null;
    for (const sp of session.staging_peers) {
      if (sp.device_id === this.options.deviceId) {
        this.ownStagingCommitHash = sp.commit_hash;
        continue;
      }
      this.stagingBatchByDevice.set(sp.device_id, sp.batch_id);
      if (!soonestExpiry || sp.expires_at < soonestExpiry) {
        soonestExpiry = sp.expires_at;
      }
    }

    this.overlay = {
      channelMode:
        this.onlinePeerIds.size > 0 ? "official-relay" : "official-staging",
      stagingExpiresAt: soonestExpiry,
      onlineDeviceIds: [...this.onlinePeerIds],
      expiredPeers: session.expired_peers.map((p) => ({
        deviceId: p.device_id,
        deviceName: p.device_name,
        expiredAt: p.expired_at
      })),
      quota: {
        usedBytes: session.quota.used_bytes,
        limitBytes: session.quota.limit_bytes,
        remainingBytes: session.quota.remaining_bytes,
        stagingTtlHours: session.quota.staging_ttl_hours,
        maxObjectBytes: session.quota.max_object_bytes,
        maxDevices: session.quota.max_devices
      },
      lastTransferSummary: this.overlay.lastTransferSummary
    };
    this.options.onOverlay?.({ ...this.overlay });

    const loaded: LoadedSyncDevice[] = [];
    const seenDevices = new Set<string>();
    /** The last known record stands in for one that cannot be read, or the device is left out. */
    const keepKnown = (id: string) => {
      const previous = known.find(
        ({ commit }) => commit.deviceId === id && commit.spaceId === spaceId
      );
      if (previous) loaded.push(previous);
      this.unreadable.push({
        id,
        name:
          previous?.commit.deviceName ??
          session.staging_peers.find((peer) => peer.device_id === id)
            ?.device_name ??
          id
      });
    };

    // Prefer online peer memory pipe pull; fall back to staging if peer is busy/offline.
    for (const peer of session.online_peers) {
      if (peer.device_id === this.options.deviceId) continue;
      let entry: LoadedSyncDevice | null;
      try {
        entry = await this.pullCommit(spaceId, peer.device_id, known);
      } catch (err) {
        if (
          err instanceof OfficialApiError &&
          (err.code === "SYNC_PEER_BUSY" || err.code === "SYNC_PEER_OFFLINE")
        ) {
          const fallbackBatch = this.stagingBatchByDevice.get(peer.device_id);
          if (!fallbackBatch) continue;
          const man = await this.fetchStagingManifest(spaceId, fallbackBatch);
          entry = this.parseLoadedCommit(
            spaceId,
            peer.device_id,
            man.commit_json,
            known
          );
        } else {
          throw err;
        }
      }
      if (entry) {
        loaded.push(entry);
        seenDevices.add(peer.device_id);
        this.recordCommitSources(entry.commit, peer.device_id, undefined);
      } else if (!this.stagingBatchByDevice.has(peer.device_id))
        keepKnown(peer.device_id);
    }

    for (const sp of session.staging_peers) {
      if (sp.device_id === this.options.deviceId) continue;
      if (seenDevices.has(sp.device_id)) continue;
      const cached = known.find(
        (k) =>
          k.commit.deviceId === sp.device_id &&
          k.hash === sp.commit_hash &&
          k.commit.spaceId === spaceId
      );
      if (cached) {
        loaded.push(cached);
        this.recordCommitSources(cached.commit, sp.device_id, sp.batch_id);
        continue;
      }
      const man = await this.fetchStagingManifest(spaceId, sp.batch_id);
      const entry = this.parseLoadedCommit(
        spaceId,
        sp.device_id,
        man.commit_json,
        known
      );
      if (entry) {
        loaded.push(entry);
        this.recordCommitSources(entry.commit, sp.device_id, sp.batch_id);
      } else keepKnown(sp.device_id);
    }
    const own = await this.options.loadOwnCommit?.();
    this.ownCommitHash = null;
    if (
      own &&
      own.spaceId === spaceId &&
      own.deviceId === this.options.deviceId
    ) {
      const hash = this.options.runtime.hash(stableSyncJson(own));
      this.ownCommitHash = hash;
      loaded.push({ hash, commit: own });
    }
    return loaded;
  }

  private recordCommitSources(
    commit: SyncCommit,
    deviceId: string,
    batchId: string | undefined
  ): void {
    for (const rev of Object.values(commit.items)) {
      this.peerRevisions.push(rev);
      for (const ref of Object.values(rev.files ?? {})) {
        if (!this.hashSource.has(ref.hash)) {
          this.hashSource.set(
            ref.hash,
            batchId ? { deviceId, batchId } : { deviceId }
          );
        }
      }
    }
  }

  /** An online device's record; only what changed since the last known one travels when that device can tell. */
  private async pullCommit(
    spaceId: string,
    deviceId: string,
    known: LoadedSyncDevice[]
  ): Promise<LoadedSyncDevice | null> {
    const last = known.find(
      ({ commit }) => commit.deviceId === deviceId && commit.spaceId === spaceId
    );
    const pull = async (hashes: string[]) =>
      (await this.pullViaRelay(deviceId, "manifest", hashes)).toString("utf8");
    const text = await pull([last?.hash ?? NO_KNOWN_MANIFEST]);
    const answer = readManifestAnswer(text, last, this.options.runtime.hash);
    if (answer === "whole")
      return this.parseLoadedCommit(spaceId, deviceId, text, known);
    if (answer && this.belongsTo(answer.commit, spaceId, deviceId))
      return answer;
    return this.parseLoadedCommit(spaceId, deviceId, await pull([]), known);
  }

  private belongsTo(
    commit: SyncCommit,
    spaceId: string,
    deviceId: string
  ): boolean {
    return (
      commit.spaceId === spaceId &&
      commit.deviceId === deviceId &&
      Object.entries(commit.items).every(([k, v]) => k === syncKey(v))
    );
  }

  private parseLoadedCommit(
    spaceId: string,
    deviceId: string,
    text: string,
    known: LoadedSyncDevice[]
  ): LoadedSyncDevice | null {
    const hash = this.options.runtime.hash(text);
    // The same text was checked when it was stored.
    const same = known.find(
      (entry) =>
        entry.hash === hash &&
        entry.commit.deviceId === deviceId &&
        entry.commit.spaceId === spaceId
    );
    if (same) return same;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
    const parsed = syncCommitSchema.safeParse(raw);
    if (!parsed.success) return null;
    const commit = parsed.data;
    if (!this.belongsTo(commit, spaceId, deviceId)) return null;
    return { hash, commit };
  }

  private async fetchStagingManifest(
    spaceId: string,
    batchId: string
  ): Promise<{ commit_json: string; commit_hash: string; expires_at: string }> {
    const res = await this.request(
      "GET",
      `/v1/sync/spaces/${encodeURIComponent(spaceId)}/staging/batches/${encodeURIComponent(batchId)}/manifest`
    );
    return (await res.json()) as {
      commit_json: string;
      commit_hash: string;
      expires_at: string;
    };
  }

  private async pullViaRelay(
    targetDeviceId: string,
    kind: "manifest" | "objects",
    hashes: string[]
  ): Promise<Buffer> {
    const openRes = await this.request(
      "POST",
      `/v1/sync/spaces/${encodeURIComponent(this.options.spaceId)}/relay/transfers`,
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_device_id: targetDeviceId,
          kind,
          hashes
        })
      }
    );
    const { transfer_id } = (await openRes.json()) as { transfer_id: string };
    const dlRes = await this.request(
      "GET",
      `/v1/sync/transfers/${encodeURIComponent(transfer_id)}/download`,
      { once: true, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );
    return Buffer.from(await dlRes.arrayBuffer());
  }

  private async fetchMissingHashes(
    spaceId: string,
    missingHashes: string[]
  ): Promise<number> {
    if (missingHashes.length === 0) return 0;
    const byBatch = new Map<string, string[]>();
    const byOnlinePeer = new Map<string, string[]>();
    const unresolved: string[] = [];

    for (const hash of missingHashes) {
      const src = this.hashSource.get(hash);
      if (src && this.onlinePeerIds.has(src.deviceId)) {
        const list = byOnlinePeer.get(src.deviceId) ?? [];
        list.push(hash);
        byOnlinePeer.set(src.deviceId, list);
      } else if (src?.batchId) {
        const list = byBatch.get(src.batchId) ?? [];
        list.push(hash);
        byBatch.set(src.batchId, list);
      } else {
        const fallbackPeer = [...this.onlinePeerIds][0];
        if (fallbackPeer) {
          const list = byOnlinePeer.get(fallbackPeer) ?? [];
          list.push(hash);
          byOnlinePeer.set(fallbackPeer, list);
        } else {
          const fallbackBatch = [...this.stagingBatchByDevice.values()][0];
          if (fallbackBatch) {
            const list = byBatch.get(fallbackBatch) ?? [];
            list.push(hash);
            byBatch.set(fallbackBatch, list);
          } else {
            unresolved.push(hash);
          }
        }
      }
    }

    let transferredBytes = 0;
    const keep = (pack: Buffer) => {
      transferredBytes += pack.length;
      for (const entry of decodePackStream(pack))
        this.contents.set(entry.hash, entry.content);
    };
    const chunked = (sources: Map<string, string[]>) =>
      [...sources].flatMap(([source, hashes]) =>
        chunksOf(hashes, HASHES_PER_DOWNLOAD).map((chunk) => ({
          source,
          hashes: chunk
        }))
      );
    const readStagingInstead = (peerId: string, hashes: string[]) => {
      const batch = this.stagingBatchByDevice.get(peerId);
      if (!batch) return false;
      byBatch.set(batch, [...(byBatch.get(batch) ?? []), ...hashes]);
      return true;
    };
    await inParallel(
      chunked(byOnlinePeer),
      DOWNLOADS_AT_ONCE,
      async ({ source, hashes }) => {
        try {
          keep(await this.pullViaRelay(source, "objects", hashes));
        } catch (err) {
          const unavailable =
            err instanceof OfficialApiError &&
            (err.status === 0 ||
              err.code === "SYNC_PEER_BUSY" ||
              err.code === "SYNC_PEER_OFFLINE");
          if (unavailable && readStagingInstead(source, hashes)) return;
          throw err;
        }
        const absent = hashes.filter((hash) => !this.contents.has(hash));
        if (absent.length) readStagingInstead(source, absent);
      }
    );

    await inParallel(
      chunked(byBatch),
      DOWNLOADS_AT_ONCE,
      async ({ source, hashes }) => {
        const res = await this.request(
          "POST",
          `/v1/sync/spaces/${encodeURIComponent(spaceId)}/staging/batches/${encodeURIComponent(source)}/objects/batch`,
          {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hashes }),
            timeoutMs: DOWNLOAD_TIMEOUT_MS
          }
        );
        keep(Buffer.from(await res.arrayBuffer()));
      }
    );

    if (unresolved.length > 0) {
      throw new OfficialApiError(410, "SYNC_STAGING_EXPIRED");
    }
    return transferredBytes;
  }

  async readContent(spaceId: string, ref: SyncFileRef): Promise<string> {
    const cached = this.contents.get(ref.hash);
    if (cached !== undefined) return cached;
    await this.fetchMissingHashes(spaceId, [ref.hash]);
    const loaded = this.contents.get(ref.hash);
    if (loaded === undefined) {
      throw new OfficialApiError(410, "SYNC_STAGING_EXPIRED");
    }
    return loaded;
  }

  async prefetch(spaceId: string, revisions: SyncRevision[]): Promise<void> {
    const hashes = new Set(
      revisions.flatMap((revision) =>
        Object.values(revision.files ?? {}).map((ref) => ref.hash)
      )
    );
    const missing = [...hashes].filter((hash) => !this.contents.has(hash));
    if (!missing.length) return;
    this.fileProgress?.(0, missing.length);
    this.reportDownload(
      missing.length,
      hashes.size - missing.length,
      await this.fetchMissingHashes(spaceId, missing)
    );
  }

  private reportDownload(
    changedFiles: number,
    skippedFiles: number,
    transferredBytes: number
  ): void {
    this.overlay.lastTransferSummary = {
      mode: this.onlinePeerIds.size > 0 ? "relay-delta" : "delta",
      changedFiles,
      skippedFiles,
      transferredBytes
    };
    this.options.onOverlay?.({ ...this.overlay });
  }

  async item(
    spaceId: string,
    revision: SyncRevision
  ): Promise<SyncItem | null> {
    if (!revision.files) return null;
    const entries = Object.entries(revision.files);
    const missing = [
      ...new Set(
        entries.map(([, ref]) => ref.hash).filter((h) => !this.contents.has(h))
      )
    ];
    const skipped = entries.length - missing.length;
    this.fileProgress?.(0, entries.length);
    const bytes = await this.fetchMissingHashes(spaceId, missing);
    if (missing.length > 0)
      this.reportDownload(missing.length, Math.max(0, skipped), bytes);
    const files: Record<string, string> = {};
    let completed = 0;
    for (const [path, ref] of entries) {
      const content = this.contents.get(ref.hash);
      if (content === undefined) {
        throw new OfficialApiError(410, "SYNC_STAGING_EXPIRED");
      }
      files[path] = content;
      completed++;
      this.fileProgress?.(completed, entries.length);
    }
    return checkedRemoteItem(revision, files);
  }

  async revision(
    _spaceId: string,
    item: SyncItem | null,
    identity: Pick<SyncItem, "kind" | "id" | "title">,
    clock: SyncClock,
    _previous: SyncRevision[]
  ): Promise<SyncRevision> {
    if (!item) return { ...identity, clock, files: null };
    const entries = Object.entries(item.files);
    const files: NonNullable<SyncRevision["files"]> = {};
    this.fileProgress?.(0, entries.length);
    let completed = 0;
    for (const [path, content] of entries) {
      const hash = this.options.runtime.hash(content);
      this.contents.set(hash, content);
      files[path] = { hash, pack: hash };
      completed++;
      this.fileProgress?.(completed, entries.length);
    }
    return { kind: item.kind, id: item.id, title: item.title, clock, files };
  }

  async uploadContents(
    _spaceId: string,
    contents: Iterable<string>,
    known: ReadonlyMap<string, SyncFileRef> = new Map()
  ): Promise<Map<string, SyncFileRef>> {
    const refs = new Map(known);
    for (const content of contents) {
      const hash = this.options.runtime.hash(content);
      this.contents.set(hash, content);
      refs.set(hash, { hash, pack: hash });
    }
    return refs;
  }

  /** Uploads what the relay lacks, in packs where it takes them. */
  private async stageObjects(
    spaceId: string,
    draft: StagingDraft
  ): Promise<number> {
    const packs: StagedObject[][] = [];
    const singles: StagedObject[] = [];
    const limit = draft.pack_upload;
    let packBytes = 0;
    for (const hash of draft.missing_hashes) {
      const content = this.contents.get(hash);
      if (content === undefined)
        throw new OfficialApiError(422, "SYNC_INTEGRITY_FAILED");
      const rawBytes = Buffer.byteLength(content, "utf8");
      const object = { hash, content, rawBytes };
      if (!limit || rawBytes > limit.max_raw_bytes) {
        singles.push(object);
        continue;
      }
      const pack = packs.at(-1);
      if (
        pack &&
        pack.length < limit.max_objects &&
        packBytes + rawBytes <= limit.max_raw_bytes
      ) {
        pack.push(object);
        packBytes += rawBytes;
      } else {
        packs.push([object]);
        packBytes = rawBytes;
      }
    }

    const objectsPath = `/v1/sync/spaces/${encodeURIComponent(spaceId)}/staging/batches/${encodeURIComponent(draft.batch_id)}/objects`;
    const total = draft.missing_hashes.length;
    let completed = 0;
    let transferredBytes = 0;
    const upload = async (
      method: "PUT" | "POST",
      path: string,
      objects: StagedObject[],
      raw: Buffer,
      headers: Record<string, string>
    ) => {
      const body = await gzipAsync(raw);
      await this.request(method, path, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Encoding": "gzip",
          ...headers
        },
        body: new Uint8Array(body),
        timeoutMs: REQUEST_TIMEOUT_MS + body.length / SLOWEST_BYTES_PER_MS
      });
      transferredBytes += body.length;
      completed += objects.length;
      this.fileProgress?.(completed, total);
    };
    if (total) this.fileProgress?.(0, total);
    await inParallel(packs, PACKS_AT_ONCE, (objects) =>
      upload(
        "POST",
        `${objectsPath}/pack`,
        objects,
        // Compressed as a whole: small files share most of their words.
        encodePackStream(objects, false),
        { "X-DW-Stream-Format": SYNC_STREAM_FORMAT_PACK }
      )
    );
    await inParallel(singles, FILES_AT_ONCE, async (object) => {
      const raw = Buffer.from(object.content, "utf8");
      if (sha256Hex(raw) !== object.hash)
        throw new OfficialApiError(422, "SYNC_INTEGRITY_FAILED");
      await upload("PUT", `${objectsPath}/${object.hash}`, [object], raw, {
        "X-DW-SHA256": object.hash,
        "X-DW-Raw-Size": String(raw.length)
      });
    });
    return transferredBytes;
  }

  async publish(commit: SyncCommit, previous?: SyncCommit): Promise<string> {
    const validated = syncCommitSchema.parse(commit);
    const commitJson = stableSyncJson(validated);
    const commitHash = this.options.runtime.hash(commitJson);

    // Update local read-only snapshot for online peers pulling via memory pipe.
    this.options.onSnapshotUpdated?.({
      commitJson,
      contents: new Map(this.contents)
    });

    const allHashes = new Set<string>();
    for (const rev of Object.values(validated.items)) {
      for (const ref of Object.values(rev.files ?? {})) {
        allHashes.add(ref.hash);
      }
    }
    const previousHashes = new Set<string>();
    if (previous) {
      for (const rev of Object.values(previous.items)) {
        for (const ref of Object.values(rev.files ?? {})) {
          previousHashes.add(ref.hash);
        }
      }
    }

    const mode: "delta" | "full_snapshot" =
      this.options.forceFullSnapshot || !previous ? "full_snapshot" : "delta";
    const changedHashes =
      mode === "full_snapshot"
        ? [...allHashes]
        : [...allHashes].filter((h) => !previousHashes.has(h));
    const skippedFiles = Math.max(0, allHashes.size - changedHashes.length);
    // A device keeps a single active staging batch and peers read objects only from
    // it, so every batch lists all hashes; the relay reuses the ones it already holds.
    const stagedHashes = [...allHashes];

    const known = new Set(
      [...this.peerRevisions, ...Object.values(previous?.items ?? {})].map(
        stableSyncJson
      )
    );
    // Deletions and renames upload no file, yet other devices have to hear about them.
    const hasNews = Object.values(validated.items).some(
      (revision) => !known.has(stableSyncJson(revision))
    );
    const trigger = this.options.autoSync ? "auto" : "manual";
    const online = this.onlinePeerIds.size > 0;
    const notify = (hasChanges: boolean) =>
      this.options.onSyncPublished?.({
        sequence: validated.sequence,
        hasChanges,
        trigger,
        noPushBack: false
      });

    // What automatic sync only received needs no copy in the relay.
    if (this.options.autoSync && !hasNews && !this.shouldForcePublish()) {
      this.options.onOverlay?.({ ...this.overlay });
      return commitHash;
    }

    // An online device fetches the change directly; staging is only for the ones that do not.
    if (
      !this.options.forceFullSnapshot &&
      !this.options.noPushBack &&
      hasNews &&
      online &&
      this.options.waitForRelayAck
    ) {
      notify(true);
      const acked = await this.options.waitForRelayAck(
        validated.sequence,
        10_000
      );
      if (acked) {
        this.overlay.channelMode = "official-relay";
        this.overlay.lastTransferSummary = {
          mode: "relay-delta",
          changedFiles: changedHashes.length,
          skippedFiles,
          transferredBytes: 0
        };
        this.options.onOverlay?.({ ...this.overlay });
        return commitHash;
      }
    }

    const batchRes = await this.request(
      "POST",
      `/v1/sync/spaces/${encodeURIComponent(validated.spaceId)}/staging/batches`,
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, upload_hashes: stagedHashes })
      }
    );
    const draft = (await batchRes.json()) as StagingDraft;
    const transferredBytes = await this.stageObjects(validated.spaceId, draft);

    const commitRes = await this.request(
      "POST",
      `/v1/sync/spaces/${encodeURIComponent(validated.spaceId)}/staging/batches/${encodeURIComponent(draft.batch_id)}/commit`,
      {
        once: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commit_hash: commitHash,
          commit_json: commitJson,
          required_hashes: stagedHashes
        })
      }
    );
    const committed = (await commitRes.json()) as {
      batch_id: string;
      expires_at: string;
      disk_bytes: number;
    };

    this.overlay.channelMode =
      this.onlinePeerIds.size > 0 ? "official-relay" : "official-staging";
    this.overlay.stagingExpiresAt = committed.expires_at;
    this.ownStagingCommitHash = commitHash;
    this.overlay.lastTransferSummary = {
      mode,
      changedFiles: draft.missing_hashes.length,
      skippedFiles: Math.max(0, allHashes.size - draft.missing_hashes.length),
      transferredBytes
    };
    this.options.onOverlay?.({ ...this.overlay });
    // Answering a notification must not wait for its sender, so the sender is told afterwards.
    if (this.options.noPushBack && hasNews && online) notify(true);
    return commitHash;
  }
}

export { OfficialApiError, SYNC_STREAM_FORMAT_PACK };

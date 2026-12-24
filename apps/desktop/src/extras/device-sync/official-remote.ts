import { setTimeout as delay } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import {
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
  officialSyncErrorText,
  sha256Hex,
  SYNC_STREAM_FORMAT_PACK
} from "./official-pack-stream";
import type { LocalSyncSnapshot } from "./official-ctrl-client";

/** The relay allows a fixed number of requests per device per minute; these waits outlast one window. */
const RATE_LIMIT_WAITS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000];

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
  const contents = new Map<string, string>();
  for (const { item } of [
    ...Object.values(metadata.ancestors).flat(),
    ...Object.values(metadata.baselines)
  ])
    for (const content of Object.values(item?.files ?? {}))
      contents.set(hash(content), content);
  return {
    commitJson: stableSyncJson(syncCommitSchema.parse(published)),
    contents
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
  private readonly peerRevisions = new Set<string>();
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
      if (!item) continue;
      for (const content of Object.values(item.files)) {
        this.contents.set(this.options.runtime.hash(content), content);
      }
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
    } = {}
  ): Promise<Response> {
    const send = async (tok: string) =>
      this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${tok}`,
          ...(init.headers ?? {})
        },
        body: init.body ?? null,
        signal: this.options.signal ?? null
      });
    // Uploading a long work is one request per file, so the limit is a normal event.
    const doFetch = async (tok: string) => {
      let response = await send(tok);
      for (const ms of RATE_LIMIT_WAITS_MS) {
        if (response.status !== 429) break;
        await this.wait(ms);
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
    this.peerRevisions.clear();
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
      let commitText: string | null = null;
      try {
        const bytes = await this.pullViaRelay(peer.device_id, "manifest", []);
        commitText = bytes.toString("utf8");
      } catch (err) {
        if (
          err instanceof OfficialApiError &&
          (err.code === "SYNC_PEER_BUSY" || err.code === "SYNC_PEER_OFFLINE")
        ) {
          const fallbackBatch = this.stagingBatchByDevice.get(peer.device_id);
          if (fallbackBatch) {
            const man = await this.fetchStagingManifest(spaceId, fallbackBatch);
            commitText = man.commit_json;
          }
        } else {
          throw err;
        }
      }
      if (!commitText) continue;
      const entry = this.parseLoadedCommit(spaceId, peer.device_id, commitText);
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
        man.commit_json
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
      this.peerRevisions.add(stableSyncJson(rev));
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

  private parseLoadedCommit(
    spaceId: string,
    deviceId: string,
    text: string
  ): LoadedSyncDevice | null {
    const hash = this.options.runtime.hash(text);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
    const parsed = syncCommitSchema.safeParse(raw);
    if (!parsed.success) return null;
    const commit = parsed.data;
    if (
      commit.spaceId !== spaceId ||
      commit.deviceId !== deviceId ||
      Object.entries(commit.items).some(([k, v]) => k !== syncKey(v))
    ) {
      return null;
    }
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
      `/v1/sync/transfers/${encodeURIComponent(transfer_id)}/download`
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
    for (const [peerId, hashes] of byOnlinePeer) {
      try {
        const buf = await this.pullViaRelay(peerId, "objects", hashes);
        transferredBytes += buf.length;
        for (const entry of decodePackStream(buf)) {
          this.contents.set(entry.hash, entry.content);
        }
        const fallbackBatch = this.stagingBatchByDevice.get(peerId);
        const absent = hashes.filter((hash) => !this.contents.has(hash));
        if (fallbackBatch && absent.length) {
          const list = byBatch.get(fallbackBatch) ?? [];
          list.push(...absent);
          byBatch.set(fallbackBatch, list);
        }
      } catch (err) {
        const fallbackBatch = this.stagingBatchByDevice.get(peerId);
        if (
          fallbackBatch &&
          err instanceof OfficialApiError &&
          (err.code === "SYNC_PEER_BUSY" || err.code === "SYNC_PEER_OFFLINE")
        ) {
          const list = byBatch.get(fallbackBatch) ?? [];
          list.push(...hashes);
          byBatch.set(fallbackBatch, list);
        } else {
          throw err;
        }
      }
    }

    for (const [batchId, hashes] of byBatch) {
      const res = await this.request(
        "POST",
        `/v1/sync/spaces/${encodeURIComponent(spaceId)}/staging/batches/${encodeURIComponent(batchId)}/objects/batch`,
        {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hashes })
        }
      );
      const buf = Buffer.from(await res.arrayBuffer());
      transferredBytes += buf.length;
      for (const entry of decodePackStream(buf)) {
        this.contents.set(entry.hash, entry.content);
      }
    }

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
    if (missing.length > 0) {
      this.overlay.lastTransferSummary = {
        mode: this.onlinePeerIds.size > 0 ? "relay-delta" : "delta",
        changedFiles: missing.length,
        skippedFiles: Math.max(0, skipped),
        transferredBytes: bytes
      };
      this.options.onOverlay?.({ ...this.overlay });
    }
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

    const known = new Set([
      ...this.peerRevisions,
      ...Object.values(previous?.items ?? {}).map(stableSyncJson)
    ]);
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
    const draft = (await batchRes.json()) as {
      batch_id: string;
      missing_hashes: string[];
      reusable_hashes: string[];
      quota_remaining_bytes: number;
    };

    let transferredBytes = 0;
    for (const hash of draft.missing_hashes) {
      const content = this.contents.get(hash);
      if (content === undefined) {
        throw new OfficialApiError(422, "SYNC_INTEGRITY_FAILED");
      }
      const rawBuf = Buffer.from(content, "utf8");
      if (sha256Hex(rawBuf) !== hash) {
        throw new OfficialApiError(422, "SYNC_INTEGRITY_FAILED");
      }
      const gz = gzipSync(rawBuf);
      transferredBytes += gz.length;
      await this.request(
        "PUT",
        `/v1/sync/spaces/${encodeURIComponent(validated.spaceId)}/staging/batches/${encodeURIComponent(draft.batch_id)}/objects/${hash}`,
        {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "gzip",
            "X-DW-SHA256": hash,
            "X-DW-Raw-Size": String(rawBuf.length)
          },
          body: new Uint8Array(gz)
        }
      );
    }

    const commitRes = await this.request(
      "POST",
      `/v1/sync/spaces/${encodeURIComponent(validated.spaceId)}/staging/batches/${encodeURIComponent(draft.batch_id)}/commit`,
      {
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

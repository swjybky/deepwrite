import {
  checkedSyncItem,
  stableSyncJson,
  syncPackSchema,
  type SyncFileRef,
  type SyncItem,
  type SyncKeptDownloads,
  type SyncRevision,
  type SyncRuntime,
  type SyncTransport
} from "@deepwrite/contracts";
import { syncWorkCheckpoint } from "./work-scheduler";

export class SyncContentIntegrityError extends Error {}
/** The files arrived intact, but this version cannot read what they hold. */
export class SyncItemFormatError extends SyncContentIntegrityError {}

export function checkedRemoteItem(
  { kind, id, title }: SyncRevision,
  files: Record<string, string>
): SyncItem {
  try {
    return checkedSyncItem({ kind, id, title, files });
  } catch (cause) {
    throw new SyncItemFormatError("同步作品格式不兼容。", { cause });
  }
}

/** Content-addressed packs of a sync space. */
export class SyncContentStore {
  private readonly packs = new Map<string, Record<string, string>>();
  private readonly contents = new Map<string, string>();
  constructor(
    private readonly transport: SyncTransport,
    private readonly runtime: SyncRuntime,
    private readonly signal?: AbortSignal,
    private readonly downloads?: SyncKeptDownloads
  ) {}

  async reuse(items: (SyncItem | null)[]): Promise<void> {
    let completed = 0;
    for (const item of items)
      for (const content of Object.values(item?.files ?? {})) {
        await syncWorkCheckpoint(++completed, this.signal);
        this.contents.set(this.runtime.hash(content), content);
      }
  }

  /** `keep` lets a later run continue from here; never for content that holds an API key. */
  async read(spaceId: string, ref: SyncFileRef, keep = false): Promise<string> {
    if (this.signal?.aborted) throw new Error("同步已取消。");
    const cached = this.contents.get(ref.hash);
    if (cached !== undefined) return cached;
    const pack = await this.pack(spaceId, ref.pack, keep);
    const content = pack[ref.hash];
    if (content === undefined || this.runtime.hash(content) !== ref.hash)
      throw new SyncContentIntegrityError("同步文件校验失败。");
    this.contents.set(ref.hash, content);
    return content;
  }

  /** Reads every referenced pack from the cloud; content cached from this device proves nothing. */
  async intact(spaceId: string, refs: SyncFileRef[]): Promise<boolean> {
    for (const ref of refs) {
      await syncWorkCheckpoint(1, this.signal);
      try {
        const content = (await this.pack(spaceId, ref.pack))[ref.hash];
        if (content === undefined || this.runtime.hash(content) !== ref.hash)
          return false;
      } catch (error) {
        if (error instanceof SyncContentIntegrityError) return false;
        throw error;
      }
    }
    return true;
  }

  private async pack(
    spaceId: string,
    id: string,
    keep = false
  ): Promise<Record<string, string>> {
    let pack = this.packs.get(id);
    if (!pack) {
      const kept = keep ? await this.downloads?.read(id) : null;
      const usable = kept && this.runtime.hash(kept) === id;
      const text = usable
        ? kept
        : await this.transport.get(
            `spaces/${spaceId}/objects/${id.slice(0, 2)}/${id}.json`,
            this.signal
          );
      if (!text || (!usable && this.runtime.hash(text) !== id))
        throw new SyncContentIntegrityError("同步内容不完整或校验失败。");
      if (keep && !usable) await this.downloads?.keep(id, text);
      try {
        pack = syncPackSchema.parse(JSON.parse(text)).files;
      } catch (cause) {
        throw new SyncContentIntegrityError("同步内容不完整或校验失败。", {
          cause
        });
      }
      this.packs.set(id, pack);
    }
    return pack;
  }

  /** Reuse known hashes; publish each new pack only after a successful read-back. */
  async upload(
    spaceId: string,
    contents: Iterable<string>,
    known: ReadonlyMap<string, SyncFileRef> = new Map()
  ): Promise<Map<string, SyncFileRef>> {
    const refs = new Map(known);
    let batch: Record<string, string> = {};
    let size = 0;
    const flush = async () => {
      const hashes = Object.keys(batch);
      if (!hashes.length) return;
      const text = stableSyncJson({ schemaVersion: 1, files: batch });
      const pack = this.runtime.hash(text);
      const path = `spaces/${spaceId}/objects/${pack.slice(0, 2)}/${pack}.json`;
      const existing = await this.transport.get(path, this.signal);
      // The path names its content, so a copy that differs is damaged and safe to replace.
      if (existing === null || this.runtime.hash(existing) !== pack) {
        await this.transport.mkdir(
          `spaces/${spaceId}/objects/${pack.slice(0, 2)}`,
          this.signal
        );
        await this.transport.put(path, text, this.signal);
        const verified = await this.transport.get(path, this.signal);
        if (!verified || this.runtime.hash(verified) !== pack)
          throw new SyncContentIntegrityError("上传内容读回校验失败。");
      }
      for (const hash of hashes) refs.set(hash, { hash, pack });
      this.packs.set(pack, batch);
      batch = {};
      size = 0;
    };
    let completed = 0;
    for (const content of contents) {
      await syncWorkCheckpoint(++completed, this.signal);
      const hash = this.runtime.hash(content);
      if (refs.has(hash) || batch[hash] !== undefined) continue;
      if (size + content.length > 512_000) await flush();
      batch[hash] = content;
      size += content.length;
    }
    await flush();
    return refs;
  }
}

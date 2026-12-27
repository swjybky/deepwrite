import { z } from "zod";
import { syncConfigSchema, syncIdSchema } from "./connection-schemas";
import {
  syncItemSchema,
  syncMetadataSchema,
  type SyncConfig,
  type SyncItem,
  type SyncMetadata
} from "./schemas";
import {
  openSyncItem,
  openSyncMetadata,
  sealSyncItem,
  sealSyncMetadata,
  type SyncSecretSealer
} from "./secret-protection";
import { sameSyncContent, stableSyncJson } from "./value";

/**
 * What this version knows beyond `device-sync.json`. That file is parsed strictly by earlier versions, so a new
 * field there would lock users out after a downgrade; everything new lives in files of its own.
 */
const LOCAL_STATE = "device-sync-local.json";
const VERSION_INDEX = "device-sync-history/index.json";
const versionFile = (id: string) => `device-sync-history/${id}.json`;
const spaceFile = (id: string) => `device-sync-spaces/${id}.json`;
const DOWNLOADS = "device-sync-downloads";
const downloadFile = (pack: string) => `${DOWNLOADS}/${pack}.json`;

/** Replaced versions kept per item. */
export const SYNC_VERSIONS_PER_ITEM = 5;

export interface SyncLocalFiles {
  read(name: string): Promise<string | null>;
  write(name: string, content: string): Promise<void>;
  remove(name: string): Promise<void>;
  removeFolder(name: string): Promise<void>;
}

/** Packs an unfinished download already brought, by content hash. Best effort: a missing one is fetched again. */
export interface SyncKeptDownloads {
  read(pack: string): Promise<string | null>;
  keep(pack: string, text: string): Promise<void>;
  clear(): Promise<void>;
}

const parkedSpaceSchema = z
  .object({
    id: syncIdSchema,
    config: syncConfigSchema,
    parkedAt: z.string(),
    lastSuccessAt: z.string().nullable()
  })
  .strict();
export type SyncParkedSpace = z.infer<typeof parkedSpaceSchema>;

const localStateSchema = z.object({
  schemaVersion: z.literal(1),
  ignoredDevices: z.array(z.string()).default([]),
  unreadableDevices: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .default([]),
  /** The official config already carries its own switch. */
  webdavAutoSync: z.boolean().default(false),
  parked: z.array(parkedSpaceSchema).default([])
});
export type SyncLocalState = z.infer<typeof localStateSchema>;

const versionReasonSchema = z.enum([
  "before-sync",
  "not-chosen",
  "before-delete",
  "before-restore"
]);
const versionSchema = z.object({
  id: syncIdSchema,
  key: z.string(),
  title: z.string(),
  at: z.string(),
  reason: versionReasonSchema,
  /** The other device this version came from; absent for this device's own. */
  device: z.string().optional()
});
export type SyncVersion = z.infer<typeof versionSchema>;
const versionIndexSchema = z.object({
  schemaVersion: z.literal(1),
  versions: z.array(versionSchema)
});

function parsed<T>(schema: z.ZodType<T>, text: string | null): T | null {
  if (text === null) return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    // These files only add comfort; a damaged one must not stop syncing.
    return null;
  }
}

export class SyncLocalStore {
  private stateCache: SyncLocalState | null = null;
  private versionCache: SyncVersion[] | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  readonly downloads: SyncKeptDownloads = {
    read: (pack) => this.files.read(downloadFile(pack)).catch(() => null),
    keep: (pack, text) =>
      this.files.write(downloadFile(pack), text).catch(() => undefined),
    clear: () => this.files.removeFolder(DOWNLOADS).catch(() => undefined)
  };

  constructor(
    private readonly files: SyncLocalFiles,
    private readonly sealer: SyncSecretSealer,
    private readonly hash: (value: string) => string
  ) {}

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async state(): Promise<SyncLocalState> {
    this.stateCache ??=
      parsed(localStateSchema, await this.files.read(LOCAL_STATE)) ??
      localStateSchema.parse({ schemaVersion: 1 });
    return this.stateCache;
  }
  update(change: Partial<SyncLocalState>): Promise<void> {
    return this.serialized(() => this.saveState(change));
  }
  private async saveState(change: Partial<SyncLocalState>): Promise<void> {
    const current = await this.state();
    const next = { ...current, ...change };
    if (stableSyncJson(next) === stableSyncJson(current)) return;
    await this.files.write(LOCAL_STATE, stableSyncJson(next));
    this.stateCache = next;
  }

  /** Newest first. */
  async versions(): Promise<SyncVersion[]> {
    this.versionCache ??=
      parsed(versionIndexSchema, await this.files.read(VERSION_INDEX))
        ?.versions ?? [];
    return this.versionCache;
  }
  async version(id: string): Promise<SyncItem | null> {
    if (!(await this.versions()).some((entry) => entry.id === id)) return null;
    const item = parsed(syncItemSchema, await this.files.read(versionFile(id)));
    return openSyncItem(item, this.sealer);
  }
  /** Keeps what is about to be replaced. The content is written before the index lists it. */
  keep(version: SyncVersion, item: SyncItem): Promise<void> {
    return this.serialized(async () => {
      const versions = await this.versions();
      const newest = versions.find((entry) => entry.key === version.key);
      if (newest && sameSyncContent(await this.version(newest.id), item))
        return;
      await this.files.write(
        versionFile(version.id),
        JSON.stringify(await sealSyncItem(item, this.sealer))
      );
      const own = [
        version,
        ...versions.filter((entry) => entry.key === version.key)
      ];
      const dropped = new Set(
        own.slice(SYNC_VERSIONS_PER_ITEM).map((entry) => entry.id)
      );
      const next = [version, ...versions].filter(
        (entry) => !dropped.has(entry.id)
      );
      await this.files.write(
        VERSION_INDEX,
        JSON.stringify({ schemaVersion: 1, versions: next })
      );
      this.versionCache = next;
      for (const id of dropped)
        await this.files.remove(versionFile(id)).catch(() => undefined);
    });
  }

  spaceId(config: SyncConfig): string {
    return this.hash(
      stableSyncJson(
        config.provider === "official"
          ? ["official", config.endpoint, config.spaceId]
          : [
              "webdav",
              config.endpoint,
              config.username,
              config.directory,
              config.spaceId
            ]
      )
    ).slice(0, 32);
  }
  /** Puts the space in use aside together with everything needed to continue it later. */
  park(metadata: SyncMetadata, at: string): Promise<void> {
    return this.serialized(async () => {
      const { config } = metadata;
      if (!config?.spaceId) return;
      const id = this.spaceId(config);
      const sealed = await sealSyncMetadata(
        { ...metadata, history: [], pendingIssues: [] },
        this.sealer
      );
      await this.files.write(spaceFile(id), JSON.stringify(sealed));
      const { parked } = await this.state();
      await this.saveState({
        parked: [
          { id, config, parkedAt: at, lastSuccessAt: metadata.lastSuccessAt },
          ...parked.filter((entry) => entry.id !== id)
        ],
        // Both lists describe the devices of the space being left.
        ignoredDevices: [],
        unreadableDevices: []
      });
    });
  }
  async parkedSpace(id: string): Promise<SyncMetadata | null> {
    const metadata = parsed(
      syncMetadataSchema as z.ZodType<SyncMetadata>,
      await this.files.read(spaceFile(id))
    );
    return metadata && openSyncMetadata(metadata, this.sealer);
  }
  /** Called once the space is in use again. */
  unpark(id: string): Promise<void> {
    return this.serialized(async () => {
      const { parked } = await this.state();
      if (!parked.some((entry) => entry.id === id)) return;
      await this.saveState({
        parked: parked.filter((entry) => entry.id !== id)
      });
      await this.files.remove(spaceFile(id)).catch(() => undefined);
    });
  }
}

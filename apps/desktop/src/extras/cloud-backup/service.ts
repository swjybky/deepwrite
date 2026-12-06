import {
  CLOUD_BACKUP_QUOTA_BYTES,
  CloudBackupApplyResultSchema,
  CloudBackupStatusSchema,
  type CloudBackupApplyResult,
  type CloudBackupItemKind,
  type CloudBackupPreview,
  type CloudBackupStatus,
  type BackupProjectRegistration,
  type RestoreBackupFilesInput,
  type RestoreBackupFilesResult
} from "@deepwrite/contracts";
import { catalogGroupDomain, catalogOpenDomain } from "./apply";
import { countLocalBackupProjects } from "./catalog-reader";
import { backupItemKey, countChanges, diffBackupItems } from "./diff";
import { CloudBackupIdentityStore, formatMachineKey } from "./identity";
import type { CloudBackupObjectStore } from "./api-client";
import {
  parseSnapshotManifest,
  snapshotObjectKeys,
  type CloudBackupSnapshotManifest
} from "./packager";
import {
  assertRestorePreviewLocalCurrent,
  CloudBackupPreviewStore,
  type StoredBackupPreview
} from "./previews";
import { CloudBackupWorkerClient } from "./worker-client";

export interface CloudBackupServiceHooks {
  getWorkspaceDirectory(): Promise<string | null>;
  registerCatalogProject(input: {
    projectDirectory: string;
    domain: "book" | "material" | "skill";
  }): Promise<void>;
  registerLongBook(projectDirectory: string): Promise<void>;
  restoreFiles(
    input: RestoreBackupFilesInput
  ): Promise<RestoreBackupFilesResult>;
  listRegisteredProjects(): Promise<BackupProjectRegistration[]>;
}

export interface CloudBackupServiceOptions {
  workerPath?: string;
}

export class CloudBackupService {
  private readonly identity: CloudBackupIdentityStore;
  private readonly previews = new CloudBackupPreviewStore();
  private readonly worker: CloudBackupWorkerClient;
  private readonly controller = new AbortController();

  constructor(
    private readonly userDataPath: string,
    private readonly hooks: CloudBackupServiceHooks,
    private readonly store: CloudBackupObjectStore | null = null,
    private readonly now: () => Date = () => new Date(),
    options: CloudBackupServiceOptions = {}
  ) {
    this.identity = new CloudBackupIdentityStore(userDataPath);
    this.worker = new CloudBackupWorkerClient(options.workerPath);
  }

  async status(): Promise<CloudBackupStatus> {
    this.controller.signal.throwIfAborted();
    const machineKey = await this.identity.getOrCreate(() => this.isoNow());
    this.controller.signal.throwIfAborted();
    const localItemCount = await countLocalBackupProjects(
      await this.hooks.listRegisteredProjects()
    );
    const remote = this.store
      ? await this.readRemoteManifest(machineKey)
      : null;
    return CloudBackupStatusSchema.parse({
      configured: this.store !== null,
      machineKey,
      quotaBytes: CLOUD_BACKUP_QUOTA_BYTES,
      usedBytes: remote?.sizeBytes ?? 0,
      localItemCount,
      remoteItemCount: remote?.items.length ?? 0,
      lastBackupAt: remote?.updatedAt ?? null
    });
  }

  async previewBackup(): Promise<CloudBackupPreview> {
    this.requireStore();
    const machineKey = await this.identity.getOrCreate(() => this.isoNow());
    this.controller.signal.throwIfAborted();
    const registrations = await this.hooks.listRegisteredProjects();
    this.controller.signal.throwIfAborted();
    const packed = await this.worker.packBackup(
      registrations,
      machineKey,
      this.isoNow()
    );
    const remote = await this.readRemoteManifest(machineKey);
    const changes = diffBackupItems(
      "upload",
      packed.manifest.items,
      remote?.items ?? []
    );
    return this.previews.remember({
      direction: "upload",
      machineKey,
      remote,
      totalBytes: packed.zip.length,
      changes,
      packed
    });
  }

  async applyBackup(rawPreviewId: string): Promise<CloudBackupApplyResult> {
    const store = this.requireStore();
    const preview = this.previews.take(rawPreviewId, "upload");
    await this.assertRemotePreviewCurrent(preview);
    const packed = preview.packed;
    if (!packed) {
      throw new Error("备份预览已失效，请重新预览后再同步。");
    }
    const keys = snapshotObjectKeys(preview.machineKey);
    await store.putObject(
      keys.archive,
      packed.zip,
      "application/zip",
      this.controller.signal
    );
    await store.putObject(
      keys.manifest,
      Buffer.from(`${JSON.stringify(packed.manifest, null, 2)}\n`, "utf8"),
      "application/json",
      this.controller.signal
    );
    return CloudBackupApplyResultSchema.parse({
      direction: "upload",
      ...countChanges(preview.changes),
      sizeBytes: packed.zip.length,
      updatedAt: packed.manifest.updatedAt
    });
  }

  async previewRestore(rawMachineKey: string): Promise<CloudBackupPreview> {
    this.requireStore();
    const machineKey = formatMachineKey(rawMachineKey);
    const remote = await this.readRemoteManifest(machineKey);
    if (!remote) {
      throw new Error("未找到该密钥的云端备份。");
    }
    this.controller.signal.throwIfAborted();
    const localItems = await this.worker.scanLocalManifestItems(
      await this.hooks.listRegisteredProjects()
    );
    const changes = diffBackupItems("download", localItems, remote.items);
    return this.previews.remember({
      direction: "download",
      machineKey,
      remote,
      localItems,
      totalBytes: remote.sizeBytes,
      changes
    });
  }

  async applyRestore(rawPreviewId: string): Promise<CloudBackupApplyResult> {
    const store = this.requireStore();
    const preview = this.previews.take(rawPreviewId, "download");
    await this.assertRemotePreviewCurrent(preview);
    this.controller.signal.throwIfAborted();
    const workspaceDirectory = await this.hooks.getWorkspaceDirectory();
    if (!workspaceDirectory) {
      throw new Error("请先选择工作目录后再同步云端备份。");
    }
    const keys = snapshotObjectKeys(preview.machineKey);
    const zip = await store.getObject(keys.archive, this.controller.signal);
    if (!zip) {
      throw new Error("云端备份文件不存在或已被删除。");
    }
    this.controller.signal.throwIfAborted();
    const registrations = await this.hooks.listRegisteredProjects();
    this.controller.signal.throwIfAborted();
    const unpacked = await this.worker.unpackRestore(
      registrations,
      zip,
      preview.remote,
      preview.changes
    );
    assertRestorePreviewLocalCurrent(preview, unpacked.localItems);
    const projects = new Map(unpacked.projects);
    const localDirectoryByKey = new Map(unpacked.localDirectories);
    const now = this.isoNow();
    for (const change of preview.changes) {
      this.controller.signal.throwIfAborted();
      if (change.change !== "add" && change.change !== "overwrite") continue;
      const key = backupItemKey(change);
      const encoded = projects.get(key)!;
      const existingDirectory = localDirectoryByKey.get(key);
      if (existingDirectory) {
        await this.hooks.restoreFiles({
          target: {
            mode: "replace",
            projectDirectory: existingDirectory
          },
          files: encoded
        });
        continue;
      }
      const { projectDirectory } = await this.hooks.restoreFiles({
        target: {
          mode: "create",
          workspaceDirectory,
          kind: change.kind,
          title: change.title
        },
        files: encoded
      });
      if (!catalogGroupDomain(change.kind))
        await this.registerRestoredProject(change.kind, projectDirectory);
    }
    return CloudBackupApplyResultSchema.parse({
      direction: "download",
      ...countChanges(preview.changes),
      sizeBytes: preview.totalBytes,
      updatedAt: preview.remote?.updatedAt ?? now
    });
  }

  async close(): Promise<void> {
    this.controller.abort();
    await this.worker.close();
  }

  private async registerRestoredProject(
    kind: CloudBackupItemKind,
    projectDirectory: string
  ): Promise<void> {
    const catalogDomain = catalogOpenDomain(kind);
    if (catalogDomain) {
      await this.hooks.registerCatalogProject({
        projectDirectory,
        domain: catalogDomain
      });
      return;
    }
    await this.hooks.registerLongBook(projectDirectory);
  }

  private async readRemoteManifest(
    machineKey: string
  ): Promise<CloudBackupSnapshotManifest | null> {
    this.controller.signal.throwIfAborted();
    if (!this.store) return null;
    const body = await this.store.getObject(
      snapshotObjectKeys(machineKey).manifest,
      this.controller.signal
    );
    if (!body) return null;
    return parseSnapshotManifest(JSON.parse(body.toString("utf8")) as unknown);
  }

  private requireStore(): CloudBackupObjectStore {
    this.controller.signal.throwIfAborted();
    if (!this.store) {
      throw new Error("当前环境未配置云端备份。");
    }
    return this.store;
  }

  private async assertRemotePreviewCurrent(
    preview: StoredBackupPreview
  ): Promise<void> {
    const current = await this.readRemoteManifest(preview.machineKey);
    if (JSON.stringify(current) !== JSON.stringify(preview.remote)) {
      throw new Error("云端备份在预览后发生变化，请重新预览后再同步。");
    }
  }

  private isoNow(): string {
    return this.now().toISOString();
  }
}

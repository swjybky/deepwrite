import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type {
  BackupProjectRegistration,
  CloudBackupChange,
  CloudBackupItem
} from "@deepwrite/contracts";
import type { CloudBackupSnapshotManifest } from "./packager";
import {
  executeCloudBackupWorkerRequest,
  type CloudBackupWorkerRequest,
  type CloudBackupWorkerResponse,
  type UnpackedRestorePayload
} from "./worker-entry";

const DEFAULT_IDLE_TERMINATE_MS = 5_000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * Offloads cloud-backup file scanning, SHA-256 hashing, and ZIP pack/unpack
 * to a short-lived `worker_threads` worker so the Electron Main thread stays
 * responsive. Falls back to async in-process execution when the compiled worker
 * entry is unavailable (e.g., direct TypeScript unit tests).
 */
export class CloudBackupWorkerClient {
  private worker: Worker | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 0;
  private closed = false;

  constructor(
    private readonly workerPath?: string,
    private readonly idleTerminateMs = DEFAULT_IDLE_TERMINATE_MS
  ) {}

  async packBackup(
    registrations: readonly BackupProjectRegistration[],
    machineKey: string,
    updatedAt: string
  ): Promise<{ manifest: CloudBackupSnapshotManifest; zip: Buffer }> {
    const raw = (await this.dispatch({
      id: 0,
      method: "packBackup",
      registrations: [...registrations],
      machineKey,
      updatedAt
    })) as { manifest: CloudBackupSnapshotManifest; zipBytes: Uint8Array };
    return {
      manifest: raw.manifest,
      zip: Buffer.from(
        raw.zipBytes.buffer,
        raw.zipBytes.byteOffset,
        raw.zipBytes.byteLength
      )
    };
  }

  async scanLocalManifestItems(
    registrations: readonly BackupProjectRegistration[]
  ): Promise<CloudBackupItem[]> {
    const raw = (await this.dispatch({
      id: 0,
      method: "scanLocalManifestItems",
      registrations: [...registrations]
    })) as { items: CloudBackupItem[] };
    return raw.items;
  }

  async unpackRestore(
    registrations: readonly BackupProjectRegistration[],
    zip: Buffer,
    manifest: CloudBackupSnapshotManifest | null,
    changes: readonly CloudBackupChange[]
  ): Promise<UnpackedRestorePayload> {
    const copy = new Uint8Array(zip.byteLength);
    copy.set(zip);
    return (await this.dispatch(
      {
        id: 0,
        method: "unpackRestore",
        registrations: [...registrations],
        zipBytes: copy,
        manifest,
        changes: [...changes]
      },
      [copy.buffer]
    )) as UnpackedRestorePayload;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.clearIdleTimer();
    for (const pending of this.pending.values())
      pending.reject(new Error("云端备份已取消。"));
    this.pending.clear();
    const active = this.worker;
    this.worker = null;
    if (active) {
      await active.terminate();
    }
  }

  private async dispatch(
    request: CloudBackupWorkerRequest,
    transfer?: ArrayBuffer[]
  ): Promise<unknown> {
    if (this.closed) throw new Error("云端备份已取消。");
    if (!this.workerPath || !existsSync(this.workerPath)) {
      const { result } = await executeCloudBackupWorkerRequest(request);
      if (this.closed) throw new Error("云端备份已取消。");
      return result;
    }
    const worker = this.ensureWorker();
    const id = ++this.nextId;
    const payload = { ...request, id };
    this.clearIdleTimer();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (transfer && transfer.length > 0) {
        worker.postMessage(payload, transfer);
      } else {
        worker.postMessage(payload);
      }
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(this.workerPath!);
    this.worker = worker;

    const failAll = (error: Error) => {
      if (this.worker === worker) {
        this.worker = null;
      }
      this.clearIdleTimer();
      for (const pending of this.pending.values()) {
        pending.reject(error);
      }
      this.pending.clear();
    };

    worker.on("message", (response: CloudBackupWorkerResponse) => {
      const pending = this.pending.get(response.id);
      if (!pending) return;
      this.pending.delete(response.id);
      if ("error" in response) {
        pending.reject(new Error(response.error));
      } else {
        pending.resolve(response.result);
      }
      this.scheduleIdleTerminate();
    });
    worker.on("error", (error) => {
      failAll(error instanceof Error ? error : new Error(String(error)));
    });
    worker.on("exit", (code) => {
      if (this.pending.size > 0) {
        failAll(new Error(`云端备份工作线程异常退出（code ${code}）。`));
      } else if (this.worker === worker) {
        this.worker = null;
      }
    });
    return worker;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleTerminate(): void {
    if (this.pending.size > 0 || !this.worker) return;
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.pending.size > 0 || !this.worker) return;
      const active = this.worker;
      this.worker = null;
      void active.terminate();
    }, this.idleTerminateMs);
    this.idleTimer.unref?.();
  }
}

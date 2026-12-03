import { parentPort } from "node:worker_threads";
import type {
  BackupProjectRegistration,
  CloudBackupChange,
  CloudBackupItem
} from "@deepwrite/contracts";
import { listLocalBackupProjects, toManifestItems } from "./catalog-reader";
import { backupItemKey } from "./diff";
import {
  packBackupSnapshotAsync,
  readBackupSnapshotAsync,
  type CloudBackupSnapshotManifest
} from "./packager";

export type CloudBackupWorkerRequest =
  | {
      id: number;
      method: "packBackup";
      registrations: BackupProjectRegistration[];
      machineKey: string;
      updatedAt: string;
    }
  | {
      id: number;
      method: "scanLocalManifestItems";
      registrations: BackupProjectRegistration[];
    }
  | {
      id: number;
      method: "unpackRestore";
      registrations: BackupProjectRegistration[];
      zipBytes: Uint8Array;
      manifest: CloudBackupSnapshotManifest | null;
      changes: CloudBackupChange[];
    };

export interface UnpackedRestorePayload {
  localItems: CloudBackupItem[];
  localDirectories: Array<[string, string]>;
  projects: Array<
    [string, Array<{ relativePath: string; contentBase64: string }>]
  >;
}

export type CloudBackupWorkerResponse =
  | {
      id: number;
      result:
        | { manifest: CloudBackupSnapshotManifest; zipBytes: Uint8Array }
        | { items: CloudBackupItem[] }
        | UnpackedRestorePayload;
    }
  | {
      id: number;
      error: string;
    };

function toExactUint8Array(buffer: Buffer): Uint8Array {
  if (
    buffer.byteOffset === 0 &&
    buffer.byteLength === buffer.buffer.byteLength
  ) {
    return new Uint8Array(buffer.buffer);
  }
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy;
}

export async function executeCloudBackupWorkerRequest(
  request: CloudBackupWorkerRequest
): Promise<{
  result:
    | { manifest: CloudBackupSnapshotManifest; zipBytes: Uint8Array }
    | { items: CloudBackupItem[] }
    | UnpackedRestorePayload;
  transfer?: ArrayBuffer[];
}> {
  if (request.method === "packBackup") {
    const local = await listLocalBackupProjects(request.registrations);
    const packed = await packBackupSnapshotAsync(
      request.machineKey,
      request.updatedAt,
      local
    );
    const zipBytes = toExactUint8Array(packed.zip);
    return {
      result: { manifest: packed.manifest, zipBytes },
      transfer: [zipBytes.buffer as ArrayBuffer]
    };
  }
  if (request.method === "scanLocalManifestItems") {
    const local = await listLocalBackupProjects(request.registrations);
    return { result: { items: toManifestItems(local) } };
  }
  const local = await listLocalBackupProjects(request.registrations);
  const unpacked = await readBackupSnapshotAsync(
    Buffer.from(
      request.zipBytes.buffer,
      request.zipBytes.byteOffset,
      request.zipBytes.byteLength
    ),
    request.manifest,
    request.changes
  );
  const projects: UnpackedRestorePayload["projects"] = [];
  for (const [key, files] of unpacked) {
    projects.push([
      key,
      files.map((file) => ({
        relativePath: file.relativePath,
        contentBase64: file.data.toString("base64")
      }))
    ]);
  }
  return {
    result: {
      localItems: toManifestItems(local),
      localDirectories: local.map((project) => [
        backupItemKey(project),
        project.projectDirectory
      ]),
      projects
    }
  };
}

if (parentPort) {
  const port = parentPort;
  port.on("message", async (request: CloudBackupWorkerRequest) => {
    try {
      const { result, transfer } =
        await executeCloudBackupWorkerRequest(request);
      const response: CloudBackupWorkerResponse = { id: request.id, result };
      if (transfer && transfer.length > 0) {
        port.postMessage(response, transfer);
      } else {
        port.postMessage(response);
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : String(error ?? "云端备份处理失败。");
      port.postMessage({ id: request.id, error: message });
    }
  });
}

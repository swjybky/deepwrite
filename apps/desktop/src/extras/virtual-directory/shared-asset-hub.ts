import type { VirtualDirectoryConflict } from "@deepwrite/contracts";
import { randomUUID } from "node:crypto";
import { BookFolder, statPath } from "./path-guard";
import {
  fileIdentity,
  sha,
  type ProjectionFile,
  type Tool
} from "./projection";
export type SharedAssetKey =
  | `skill:${string}:${string}`
  | `material:${string}:${string}`
  | `preset:${string}`
  | `team:${string}`;
export type Subscriber = {
  bookId: string;
  folder: BookFolder;
  file: ProjectionFile;
  syncedSha256: string;
  write: (file: ProjectionFile) => Promise<void>;
  conflict: (c: VirtualDirectoryConflict) => void;
};
async function readMtimeIso(folder: BookFolder, relPath: string) {
  try {
    const info = await statPath(await folder.checked(relPath));
    return info?.mtime.toISOString();
  } catch {
    return undefined;
  }
}
export async function preserve(folder: BookFolder, path: string, text: string) {
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/gu, "")
    .replace("T", "-");
  const stem = "conflicts/" + path + ".conflict-" + stamp;
  const ext = path.endsWith(".json") ? ".json" : ".md";
  let copy = stem + ext;
  while ((await folder.read(copy)) !== null)
    copy = stem + "-" + randomUUID().slice(0, 8) + ext;
  await folder.write(copy, text);
  return copy;
}
export async function recordConflict(
  sub: Subscriber,
  localText: string,
  options: { sourcePath?: string } = {}
) {
  const { file, bookId, folder } = sub;
  const sourceMtime = await readMtimeIso(
    folder,
    options.sourcePath ?? file.path
  );
  const conflictCopyRelPath = await preserve(folder, file.path, localText);
  // Keep unsynced edits from older projections without offering to apply
  // them to a shared resource, even when an app binding moved the file.
  if (file.assetKey) {
    await folder.notice("Read-only resource restored", {
      path: file.path,
      copy: conflictCopyRelPath
    });
    return;
  }
  const detectedAt = new Date().toISOString();
  sub.conflict({
    id: randomUUID(),
    bookId,
    relPath: file.path,
    conflictCopyRelPath,
    targetIdentity: fileIdentity(file),
    localText,
    truthText: file.text,
    truthRevision: file.revision,
    localUpdatedAt:
      sourceMtime ??
      (await readMtimeIso(folder, conflictCopyRelPath)) ??
      detectedAt,
    truthUpdatedAt: file.updatedAt,
    detectedAt
  });
  await folder.notice("Concurrent edit preserved", {
    path: file.path,
    conflictCopyRelPath
  });
}
export function writeBack(call: Tool, file: ProjectionFile, text: string) {
  const { target, revision: baseRevision } = file;
  if (
    !target ||
    !baseRevision ||
    file.assetKey ||
    !file.path.startsWith("book/")
  )
    throw Error("Read-only projection");
  switch (target.kind) {
    case "context":
      return call("update_work_context", { content: text, baseRevision });
    case "document":
      return call("write_document", {
        documentId: target.documentId,
        content: text,
        baseRevision
      });
  }
}
export class SharedAssetSyncHub {
  private subscriptions = new Map<SharedAssetKey, Subscriber[]>();
  clear() {
    this.subscriptions.clear();
  }
  keys() {
    return this.subscriptions.keys();
  }
  subscribe(sub: Subscriber) {
    const key = sub.file.assetKey;
    if (!key) return;
    const list = this.subscriptions.get(key) ?? [];
    list.push(sub);
    this.subscriptions.set(key, list);
  }
  index() {
    return Object.fromEntries(
      [...this.subscriptions].map(([key, subs]) => [
        key,
        subs.map((s) => ({
          bookId: s.bookId,
          relPath: s.file.path,
          syncedSha256: s.syncedSha256,
          revision: s.file.revision
        }))
      ])
    );
  }
  async broadcast(key: SharedAssetKey) {
    for (const sub of this.subscriptions.get(key) ?? []) {
      const { file, folder } = sub;
      const disk = await folder.read(file.path);
      const truth = sha(file.text);
      const diskHash = disk === null ? null : sha(disk);
      if (diskHash !== truth) {
        if (disk !== null && diskHash !== sub.syncedSha256)
          await recordConflict(sub, disk);
        await sub.write(file);
      }
      sub.syncedSha256 = truth;
    }
  }
  async resolve(
    sub: Subscriber | undefined,
    conflict: VirtualDirectoryConflict,
    choice: "use-local" | "keep-truth",
    call: Tool,
    folder = sub?.folder
  ): Promise<VirtualDirectoryConflict | undefined> {
    if (!folder) throw Error("Target no longer mapped");
    const text = await folder.read(conflict.conflictCopyRelPath);
    if (text === null && choice === "use-local")
      throw Error("Conflict copy missing");
    const refresh = async (
      localText: string
    ): Promise<VirtualDirectoryConflict> => ({
      ...conflict,
      id: randomUUID(),
      relPath: sub?.file.path ?? conflict.relPath,
      targetIdentity: sub ? fileIdentity(sub.file) : conflict.targetIdentity,
      localText,
      truthText: sub?.file.text ?? conflict.truthText,
      truthRevision: sub?.file.revision,
      localUpdatedAt:
        (await readMtimeIso(folder, conflict.conflictCopyRelPath)) ??
        conflict.localUpdatedAt,
      truthUpdatedAt: sub?.file.updatedAt ?? conflict.truthUpdatedAt,
      detectedAt: new Date().toISOString()
    });
    const localChanged = text !== null && text !== conflict.localText;
    const alreadyIdentical =
      text !== null && !!sub && sha(text) === sha(sub.file.text);
    if (choice === "keep-truth") {
      if (localChanged && !alreadyIdentical) return await refresh(text);
      await folder.remove(conflict.conflictCopyRelPath);
      return undefined;
    }
    const truthChanged =
      !!sub &&
      (sub.file.text !== conflict.truthText ||
        sub.file.revision !== conflict.truthRevision);
    if (text !== null && (localChanged || truthChanged))
      return await refresh(text);
    if (!sub) throw Error("Target no longer mapped");
    await writeBack(call, sub.file, conflict.localText);
    const latest = await folder.read(conflict.conflictCopyRelPath);
    if (latest !== null && latest !== text) return await refresh(latest);
    await folder.remove(conflict.conflictCopyRelPath);
    return undefined;
  }
}

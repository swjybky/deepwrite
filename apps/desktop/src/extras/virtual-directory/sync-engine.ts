import {
  VirtualDirectoryConflictSchema,
  VirtualDirectoryCircuitBreakerAlertSchema,
  type VirtualDirectoryConflict
} from "@deepwrite/contracts";
import { z } from "zod";
import { dirname, join } from "node:path";
import { readdir } from "node:fs/promises";
import {
  renamePath,
  writeFileAtomic,
  writeTextFileDurable
} from "@deepwrite/shared/node";
import {
  assertSafeBookFolder,
  BookFolder,
  isReclaimableHalfBakedBookFolder,
  missing,
  readBookFolderId,
  statPath
} from "./path-guard";
import { BookContentWatcher } from "./watcher";
import { classifyDeletion, DeletionGuard, WINDOW_MS } from "./deletion-guard";
import {
  SharedAssetSyncHub,
  preserve,
  recordConflict,
  writeBack,
  type Subscriber
} from "./shared-asset-hub";
import {
  fileIdentity,
  json,
  sha,
  type Book,
  type ProjectionFile,
  type Tool
} from "./projection";

const baseline = z.object({
  hash: z.string(),
  revision: z.string().optional(),
  identity: z.string()
});
const stateSchema = z.object({
  files: z.record(z.string(), baseline),
  conflicts: z.array(VirtualDirectoryConflictSchema),
  alert: VirtualDirectoryCircuitBreakerAlertSchema.nullable()
});
type State = z.infer<typeof stateSchema>;
function findConflictTarget(
  files: ProjectionFile[],
  conflict: VirtualDirectoryConflict
): ProjectionFile | undefined {
  if (conflict.targetIdentity) {
    const byIdentity = files.find(
      (f) => fileIdentity(f) === conflict.targetIdentity
    );
    if (byIdentity) return byIdentity;
  }
  if (conflict.assetKey) {
    const byAsset = files.find((f) => f.assetKey === conflict.assetKey);
    if (byAsset) return byAsset;
  }
  const byPath = files.find(
    (f) => f.path === conflict.relPath && f.assetKey === conflict.assetKey
  );
  if (byPath) return byPath;
  const tokenMatch = conflict.relPath.match(/__([^./]+)((?:\.[^/]+)+)$/u);
  if (tokenMatch) {
    const suffix = `__${tokenMatch[1]}${tokenMatch[2]}`;
    const dir = dirname(conflict.relPath);
    const candidates = files.filter(
      (f) => !f.assetKey && dirname(f.path) === dir && f.path.endsWith(suffix)
    );
    if (candidates.length === 1) return candidates[0];
  }
  return undefined;
}
async function softDelete(call: Tool, file: ProjectionFile) {
  const t = file.target;
  if (!t || !file.deletable || classifyDeletion(file.path) !== "deletable")
    throw Error("Protected file.");
  if (t.kind !== "document") throw Error("Protected context.");
  return call("manage_document", {
    action: "delete",
    documentId: t.documentId
  });
}

export class SyncEngine {
  readonly folder: BookFolder;
  readonly watcher: BookContentWatcher;
  readonly guard = new DeletionGuard();
  readonly stateDir: string;
  private readonly rootId: string;
  state: State = { files: {}, conflicts: [], alert: null };
  files: ProjectionFile[] = [];
  private delayed: NodeJS.Timeout | undefined;
  private stopped = false;
  private edits = new Map<string, string>();
  private writtenByIdentity = new Map<string, string>();
  private pendingLocalEdits = false;
  constructor(
    readonly book: Book,
    root: string,
    userDataPath: string,
    readonly call: Tool,
    readonly hub: SharedAssetSyncHub,
    private changed: () => void,
    private log: (
      message: string,
      result: string,
      tone: "ok" | "warn" | "error"
    ) => void
  ) {
    this.folder = new BookFolder(join(root, book.folderName));
    this.rootId = sha(root).slice(0, 16);
    this.stateDir = join(
      userDataPath,
      "virtual-directory",
      sha(this.folder.path + ":" + book.bookId)
    );
    this.watcher = new BookContentWatcher(this.folder, changed);
  }
  async init() {
    const state = await new BookFolder(this.stateDir).read("sync-state.json");
    if (state) await this.restore(state);
    if (await statPath(this.folder.path)) {
      await assertSafeBookFolder(this.folder.path);
      const existingBookId = await readBookFolderId(this.folder.path);
      if (
        existingBookId !== null
          ? existingBookId !== this.book.bookId
          : !state &&
            !(await isReclaimableHalfBakedBookFolder(this.folder.path))
      )
        throw Error("Folder belongs to another work.");
    }
    await this.ensureFolders();
  }
  private async restore(text: string) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      // A crash can leave the record zero-filled. Without baselines apply()
      // keeps every differing file as a conflict copy, so starting over is safe.
      await renamePath(
        join(this.stateDir, "sync-state.json"),
        join(this.stateDir, "sync-state.corrupt.json")
      );
      this.log("sync-state.json", "reset", "warn");
      return;
    }
    this.state = stateSchema.parse(value);
  }
  async ensureFolders() {
    for (const dir of [
      "book",
      "active/skills",
      "active/materials",
      "active/presets",
      "active/teams",
      "library",
      ".deepwrite",
      "tasks/inbox",
      "tasks/outbox",
      ...(["short", "script"].includes(this.book.bookType)
        ? ["book/images"]
        : [])
    ])
      await this.folder.mkdir(dir);
    if ((await this.folder.read(".deepwrite/notices.jsonl")) === null)
      await this.folder.write(".deepwrite/notices.jsonl", "");
    if ((await this.folder.read(".deepwrite/marker.json")) === null)
      await this.folder.write(
        ".deepwrite/marker.json",
        json({ ...this.book, rootId: this.rootId, protocolVersion: 1 })
      );
  }
  private async save() {
    await writeTextFileDurable(
      join(this.stateDir, "sync-state.json"),
      json(this.state)
    );
  }
  private async write(file: ProjectionFile) {
    if (this.stopped) return;
    this.watcher.mark(file.path, file.text);
    await this.folder.write(file.path, file.text);
  }
  subscriber(file: ProjectionFile): Subscriber {
    return {
      file,
      bookId: this.book.bookId,
      folder: this.folder,
      syncedSha256:
        this.edits.get(file.path) ??
        this.state.files[file.path]?.hash ??
        sha(file.text),
      write: (f) => this.write(f),
      conflict: (c) => this.conflict(c)
    };
  }
  private conflict(c: VirtualDirectoryConflict) {
    this.state.conflicts.push(c);
    this.log(c.relPath, "conflict", "warn");
  }
  private async wasRenamed(file: ProjectionFile, parent: string) {
    const dir = dirname(file.path);
    for (const item of await readdir(parent, { withFileTypes: true })) {
      const path = dir + "/" + item.name;
      if (
        !item.isFile() ||
        this.state.files[path] ||
        item.name.startsWith(".dw-tmp-")
      )
        continue;
      const token = file.path.match(/__([^./]+)\./u)?.[1];
      if (token && item.name.includes("__" + token + ".")) return true;
      if (
        item.name.endsWith(".md") &&
        file.text &&
        sha((await this.folder.read(path)) ?? "") === sha(file.text)
      )
        return true;
    }
    return false;
  }
  async inspect(files: ProjectionFile[], changedKeys: Set<string>) {
    this.files = files;
    if (this.stopped || this.state.alert) return false;
    const removed: ProjectionFile[] = [];
    // Restoring a file recreates its parents. Classify all siblings first.
    const restore: { file: ProjectionFile; message: string }[] = [];
    let changed = false;
    const lostRoot =
      (await this.folder.read(".deepwrite/marker.json")) === null;
    const oldByIdentity = new Map<
      string,
      { path: string; entry: State["files"][string] }
    >();
    for (const [oldPath, entry] of Object.entries(this.state.files))
      oldByIdentity.set(entry.identity, { path: oldPath, entry });
    for (const file of files) {
      if (this.stopped) return false;
      const id = fileIdentity(file);
      const old = this.state.files[file.path];
      if (!old || old.identity !== id) {
        if (!file.target || file.assetKey) continue;
        const movedFrom = oldByIdentity.get(id);
        if (!movedFrom || movedFrom.path === file.path) continue;
        if (movedFrom.entry.hash !== sha(file.text)) continue;
        if (changedKeys.has(this.book.bookId + ":" + id)) continue;
        if ((await this.folder.read(file.path)) !== null) continue;
        const oldDisk = await this.folder.read(movedFrom.path);
        if (
          oldDisk === null ||
          this.watcher.echo(movedFrom.path, oldDisk, movedFrom.entry.hash) ||
          sha(oldDisk) === sha(file.text)
        )
          continue;
        try {
          await writeBack(this.call, file, oldDisk);
          changedKeys.add(this.book.bookId + ":" + id);
          const writtenHash = sha(oldDisk);
          this.edits.set(file.path, writtenHash);
          this.writtenByIdentity.set(id, writtenHash);
          this.log(file.path, "write", "ok");
          changed = true;
        } catch (e) {
          if ((e as { code?: string }).code === "external.stale_revision") {
            changed = true;
            continue;
          }
          throw e;
        }
        continue;
      }
      const disk = await this.folder.read(file.path);
      if (disk === null) {
        const parent = dirname(await this.folder.checked(file.path));
        const parentPresent = !!(await statPath(parent));
        if (
          file.deletable &&
          parentPresent &&
          (await this.wasRenamed(file, parent))
        ) {
          restore.push({
            file,
            message:
              "Managed path restored. Rename with dw.py manage-doc --action rename."
          });
          continue;
        }
        if (
          !lostRoot &&
          file.deletable &&
          old.hash === sha(file.text) &&
          parentPresent
        )
          removed.push(file);
        else restore.push({ file, message: "Protected file restored" });
        continue;
      }
      if (
        !file.target ||
        this.watcher.echo(file.path, disk, old.hash) ||
        sha(disk) === sha(file.text)
      )
        continue;
      if (
        old.hash !== sha(file.text) ||
        changedKeys.has(this.book.bookId + ":" + id)
      )
        continue;
      try {
        await writeBack(this.call, file, disk);
        changedKeys.add(this.book.bookId + ":" + id);
        const writtenHash = sha(disk);
        this.edits.set(file.path, writtenHash);
        this.writtenByIdentity.set(id, writtenHash);
        this.log(file.path, "write", "ok");
        changed = true;
      } catch (e) {
        if ((e as { code?: string }).code === "external.stale_revision") {
          changed = true;
          continue;
        }
        throw e;
      }
    }
    for (const { file, message } of restore) {
      if ((await this.folder.read(file.path)) !== null) continue;
      await this.write(file);
      await this.folder.notice(message, { path: file.path });
    }
    const { alert, ready } = this.guard.inspect(removed.map((f) => f.path));
    if (alert) {
      this.state.alert = alert;
      for (const file of removed)
        if ((await this.folder.read(file.path)) === null)
          await this.write(file);
      await this.folder.notice(alert.message, { ...alert });
      this.log(alert.message, String(alert.deletedCount), "warn");
      await this.save();
    } else {
      for (const file of removed) {
        if (!ready.includes(file.path)) continue;
        if ((await this.folder.read(file.path)) !== null) continue;
        try {
          const result = (await softDelete(this.call, file)) as {
            trashId?: string;
          };
          await this.folder.notice("Moved to trash", {
            path: file.path,
            trashId: result.trashId
          });
          this.log(file.path, result.trashId ?? "trash", "ok");
          changed = true;
        } catch (e) {
          await this.write(file);
          await this.folder.notice(String(e), { path: file.path });
          this.log(file.path, String(e), "error");
        }
      }
    }
    if (!alert && removed.length > ready.length && !this.delayed)
      this.delayed = setTimeout(() => {
        this.delayed = undefined;
        this.changed();
      }, WINDOW_MS + 25);
    this.pending = new Set(
      alert
        ? []
        : removed.filter((f) => !ready.includes(f.path)).map((f) => f.path)
    );
    return changed;
  }
  private pending = new Set<string>();
  async apply(files: ProjectionFile[]) {
    if (this.stopped || this.state.alert) return;
    this.files = files;
    this.pendingLocalEdits = false;
    await this.ensureFolders();
    const next: State["files"] = {};
    const bases = join(this.stateDir, "bases");
    for (const file of files) {
      if (this.stopped) return;
      const { path, text } = file;
      const id = fileIdentity(file);
      const old = this.state.files[path];
      const hash = sha(text);
      if (this.pending.has(path) && old && old.hash === hash) {
        next[path] = old;
        continue;
      }
      const sub = this.subscriber(file);
      if (file.assetKey) this.hub.subscribe(sub);
      else {
        const local = await this.folder.read(path);
        if (local === null) {
          await this.write(file);
        } else {
          const localHash = sha(local);
          if (localHash !== hash) {
            if (!file.target) {
              await this.write(file);
            } else {
              const justWroteHash =
                this.edits.get(path) ?? this.writtenByIdentity.get(id);
              const truthUnchangedFromBaseline =
                (old !== undefined &&
                  old.identity === id &&
                  old.hash === hash) ||
                (justWroteHash !== undefined && justWroteHash === hash);
              if (truthUnchangedFromBaseline) {
                // External edit arrived between inspect() and apply() while truth did not change.
                // Keep the newer local draft on disk and trigger a follow-up sync instead of overwriting it.
                this.pendingLocalEdits = true;
              } else {
                if (localHash !== sub.syncedSha256)
                  await recordConflict(sub, local);
                await this.write(file);
              }
            }
          }
        }
      }
      if (file.target && old?.hash !== hash)
        await writeFileAtomic(join(bases, hash + ".md"), text);
      next[path] = { hash, revision: file.revision, identity: id };
    }
    const folded = (path: string) => path.normalize("NFC").toLowerCase();
    const livePaths = new Map(files.map(({ path }) => [folded(path), path]));
    for (const [path, old] of Object.entries(this.state.files)) {
      if (next[path]) continue;
      const disk = await this.folder.read(path);
      if (disk === null) continue;
      const alias = livePaths.get(folded(path));
      // On case-insensitive volumes a renamed path may still be the live file.
      if (alias && (await this.folder.sameFile(path, alias))) continue;
      if (sha(disk) !== old.hash) {
        if (this.writtenByIdentity.get(old.identity) !== sha(disk)) {
          const moved = files.find((f) => fileIdentity(f) === old.identity);
          if (moved) {
            if (sha(disk) !== sha(moved.text))
              await recordConflict(this.subscriber(moved), disk, {
                sourcePath: path
              });
          } else if (/^book\/(stages|framework)\//u.test(path)) {
            // A disabled stage has no live target for a conflict resolution.
            const copy = await preserve(this.folder, path, disk);
            await this.folder.notice("Unmapped stage edit preserved", {
              path,
              copy
            });
          } else continue;
        }
      }
      await this.folder.remove(path);
      for (let dir = dirname(path); dir !== "."; dir = dirname(dir)) {
        try {
          await this.folder.removeEmpty(dir);
        } catch (e) {
          if (!missing(e)) break;
        }
      }
    }
    await this.reconcileConflicts(files);
    this.next = next;
  }
  private async reconcileConflicts(files: ProjectionFile[]) {
    if (!this.state.conflicts.length) return;
    const kept: VirtualDirectoryConflict[] = [];
    const seenByKey = new Map<string, number>();
    for (const conflict of this.state.conflicts) {
      const file = findConflictTarget(files, conflict);
      const copyText = await this.folder.read(conflict.conflictCopyRelPath);
      if (copyText === null) {
        await this.folder.notice("Conflict auto-resolved: copy removed", {
          path: file?.path ?? conflict.relPath,
          conflictCopyRelPath: conflict.conflictCopyRelPath
        });
        continue;
      }
      if (!file) {
        await this.folder.notice("Conflict archived: target no longer mapped", {
          path: conflict.relPath,
          conflictCopyRelPath: conflict.conflictCopyRelPath
        });
        continue;
      }
      if (sha(copyText) === sha(file.text)) {
        await this.folder.remove(conflict.conflictCopyRelPath);
        await this.folder.notice("Conflict auto-resolved: content identical", {
          path: file.path,
          conflictCopyRelPath: conflict.conflictCopyRelPath
        });
        this.log(file.path, "conflict_resolved", "ok");
        continue;
      }
      const id = fileIdentity(file);
      let localUpdatedAt = conflict.localUpdatedAt;
      if (!localUpdatedAt || copyText !== conflict.localText) {
        try {
          const info = await statPath(
            await this.folder.checked(conflict.conflictCopyRelPath)
          );
          if (info) localUpdatedAt = info.mtime.toISOString();
        } catch {
          // Keep previous timestamp if stat fails.
        }
      }
      const refreshed: VirtualDirectoryConflict = {
        ...conflict,
        relPath: file.path,
        targetIdentity: id,
        localText: copyText,
        truthText: file.text,
        truthRevision: file.revision,
        localUpdatedAt,
        truthUpdatedAt: file.updatedAt ?? conflict.truthUpdatedAt
      };
      const dedupeKey = `${id}:${sha(copyText)}`;
      const existingIndex = seenByKey.get(dedupeKey);
      if (existingIndex !== undefined) {
        const previous = kept[existingIndex]!;
        if (previous.conflictCopyRelPath !== refreshed.conflictCopyRelPath)
          await this.folder.remove(previous.conflictCopyRelPath);
        kept[existingIndex] = refreshed;
      } else {
        seenByKey.set(dedupeKey, kept.length);
        kept.push(refreshed);
      }
    }
    this.state.conflicts = kept;
  }
  private next: State["files"] | undefined;
  async finish() {
    if (this.stopped) return;
    if (this.next) this.state.files = this.next;
    this.next = undefined;
    this.edits.clear();
    this.writtenByIdentity.clear();
    await this.save();
    await this.watcher.update(this.files.map((f) => f.path));
    if (this.pendingLocalEdits) {
      this.pendingLocalEdits = false;
      this.changed();
    }
  }
  private async resolveSingle(
    conflict: VirtualDirectoryConflict,
    choice: "keep-truth" | "use-local"
  ) {
    const file = findConflictTarget(this.files, conflict);
    if (!file && choice === "use-local") throw Error("Target no longer mapped");
    const updated = await this.hub.resolve(
      file ? this.subscriber(file) : undefined,
      conflict,
      choice,
      this.call,
      this.folder
    );
    this.state.conflicts = updated
      ? this.state.conflicts.map((c) => (c === conflict ? updated : c))
      : this.state.conflicts.filter((c) => c !== conflict);
    return !updated;
  }
  async resolve(id: string, choice: "keep-truth" | "use-local") {
    const conflict = this.state.conflicts.find((c) => c.id === id);
    if (!conflict) throw Error("Conflict not found");
    await this.resolveSingle(conflict, choice);
    await this.save();
  }
  async resolveMany(
    choice: "keep-truth" | "use-local",
    ids?: string[]
  ): Promise<{ resolved: number; remaining: number }> {
    const targets = ids?.length
      ? this.state.conflicts.filter((c) => ids.includes(c.id))
      : [...this.state.conflicts];
    let resolved = 0;
    for (const conflict of targets) {
      if (choice === "use-local" && conflict.assetKey) continue;
      if (await this.resolveSingle(conflict, choice)) resolved++;
    }
    await this.save();
    return { resolved, remaining: this.state.conflicts.length };
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.delayed);
    this.watcher.stop();
  }
}

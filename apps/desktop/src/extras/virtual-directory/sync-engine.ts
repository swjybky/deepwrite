import {
  VirtualDirectoryConflictSchema,
  VirtualDirectoryCircuitBreakerAlertSchema,
  type VirtualDirectoryConflict
} from "@deepwrite/contracts";
import { z } from "zod";
import { dirname, join } from "node:path";
import { readdir } from "node:fs/promises";
import { writeJsonAtomic, writeFileAtomic } from "@deepwrite/shared/node";
import { BookFolder, missing, statPath } from "./path-guard";
import { BookContentWatcher } from "./watcher";
import { classifyDeletion, DeletionGuard, WINDOW_MS } from "./deletion-guard";
import {
  SharedAssetSyncHub,
  recordConflict,
  type Subscriber
} from "./shared-asset-hub";
import { sha, type Book, type ProjectionFile, type Tool } from "./projection";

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
const identity = (f: ProjectionFile) =>
  f.assetKey ?? (f.target?.kind === "document" ? f.target.documentId : f.path);
async function softDelete(call: Tool, file: ProjectionFile) {
  const t = file.target;
  if (!t || !file.deletable || classifyDeletion(file.path) !== "deletable")
    throw Error("Protected file.");
  const action = "delete";
  switch (t.kind) {
    case "document":
      return call("manage_document", { action, documentId: t.documentId });
    case "material":
    case "skill":
      return call("manage_entry", {
        action,
        libraryId: t.libraryId,
        entryId: t.entryId
      });
    default:
      throw Error("Protected context.");
  }
}

export class SyncEngine {
  readonly folder: BookFolder;
  readonly watcher: BookContentWatcher;
  readonly guard = new DeletionGuard();
  readonly stateDir: string;
  state: State = { files: {}, conflicts: [], alert: null };
  files: ProjectionFile[] = [];
  private delayed: NodeJS.Timeout | undefined;
  private stopped = false;
  private edits = new Map<string, string>();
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
    this.stateDir = join(
      userDataPath,
      "virtual-directory",
      sha(this.folder.path + ":" + book.bookId)
    );
    this.watcher = new BookContentWatcher(this.folder, changed);
  }
  async init() {
    const state = await new BookFolder(this.stateDir).read("sync-state.json");
    if (state) this.state = stateSchema.parse(JSON.parse(state));
    if (await statPath(this.folder.path)) {
      const marker = await this.folder.read(".deepwrite/marker.json");
      if (
        marker
          ? (JSON.parse(marker) as Book).bookId !== this.book.bookId
          : !state && (await readdir(this.folder.path)).length
      )
        throw Error("Folder belongs to another work.");
    }
    await this.ensureFolders();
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
  }
  private async save() {
    await writeJsonAtomic(join(this.stateDir, "sync-state.json"), this.state);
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
    for (const file of files) {
      if (this.stopped) return false;
      const old = this.state.files[file.path];
      if (!old || old.identity !== identity(file)) continue;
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
        old.revision !== file.revision ||
        changedKeys.has(
          file.assetKey ?? this.book.bookId + ":" + identity(file)
        )
      )
        continue;
      const sub = this.subscriber(file);
      try {
        if (await this.hub.commit(sub, disk, this.call)) {
          changedKeys.add(
            file.assetKey ?? this.book.bookId + ":" + identity(file)
          );
          this.edits.set(file.path, sha(disk));
          this.log(file.path, "write", "ok");
          changed = true;
        }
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
    const sharedAlert = await this.hub.checkDeletions(
      this.book.bookId,
      removed,
      async () => this.intercept(removed)
    );
    if (sharedAlert) return changed;
    const { alert, ready } = this.guard.inspect(removed.map((f) => f.path));
    if (alert) {
      this.hub.forgetDeletions(this.book.bookId);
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
  private async intercept(removed: ProjectionFile[]) {
    this.guard.inspect([]);
    this.pending.clear();
    const alert = {
      trippedAt: new Date().toISOString(),
      deletedCount: removed.length,
      restoredPaths: removed.map((f) => f.path),
      windowMs: WINDOW_MS,
      message: "Shared library deletion blocked"
    };
    this.state.alert = alert;
    for (const file of removed)
      if ((await this.folder.read(file.path)) === null) await this.write(file);
    await this.folder.notice(alert.message, alert);
    this.log(alert.message, String(alert.deletedCount), "warn");
    await this.save();
  }
  private pending = new Set<string>();
  async apply(files: ProjectionFile[]) {
    if (this.stopped || this.state.alert) return;
    this.files = files;
    await this.ensureFolders();
    const next: State["files"] = {};
    const bases = join(this.stateDir, "bases");
    for (const file of files) {
      if (this.stopped) return;
      const { path, text } = file;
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
        if (local === null || sha(local) !== hash) {
          if (local !== null && file.target && sha(local) !== sub.syncedSha256)
            await recordConflict(sub, local);
          await this.write(file);
        }
      }
      if (file.target && old?.hash !== hash)
        await writeFileAtomic(join(bases, hash + ".md"), text);
      next[path] = { hash, revision: file.revision, identity: identity(file) };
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
        const moved = files.find((f) => identity(f) === old.identity);
        if (!moved) continue;
        await recordConflict(this.subscriber(moved), disk);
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
    this.next = next;
  }
  private next: State["files"] | undefined;
  async finish() {
    if (this.stopped) return;
    if (this.next) this.state.files = this.next;
    this.next = undefined;
    this.edits.clear();
    await this.save();
    await this.watcher.update(this.files.map((f) => f.path));
  }
  async resolve(id: string, choice: "keep-truth" | "use-local") {
    const conflict = this.state.conflicts.find((c) => c.id === id);
    if (!conflict) throw Error("Conflict not found");
    const file =
      this.files.find(
        (f) => f.path === conflict.relPath && f.assetKey === conflict.assetKey
      ) ??
      this.files.find(
        (f) => !!conflict.assetKey && f.assetKey === conflict.assetKey
      );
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
    await this.save();
  }
  stop() {
    this.stopped = true;
    this.hub.forgetDeletions(this.book.bookId);
    clearTimeout(this.delayed);
    this.watcher.stop();
  }
}

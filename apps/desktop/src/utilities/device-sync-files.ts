import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CatalogProjectManifestSchema,
  CurrentBookProjectManifestSchema,
  LongProjectManifestSchema,
  LongWorkspaceIndexSnapshotSchema,
  assertLongProjectIndexMetadata,
  assertProjectSyncItem,
  checkedSyncItem,
  isBuiltinSyncItem,
  safeSyncFile,
  type ProjectSyncItem,
  SyncItemValidationError,
  type SyncItem
} from "@deepwrite/contracts";
import { recoverProjectTransaction } from "./project-transaction";
import { MAX_LEDGER_RECORD_BYTES } from "./long-project-store/types";
import { assertDeviceSyncFileCount } from "./device-sync-transaction";

/** Workspace subfolder that holds each kind of synced project. */
export function syncProjectParentFolder(kind: ProjectSyncItem["kind"]): string {
  return kind === "book" || kind === "long-book"
    ? "books"
    : kind === "material-library"
      ? "materials"
      : kind === "skill-library"
        ? "skills"
        : kind === "material-group"
          ? "material-groups"
          : "skill-groups";
}

interface SyncFileEntry {
  path: string;
  /** Changes with every write, also one that keeps size and modification time. */
  version: string;
  modifiedAt: number;
}
async function listDeviceSyncFiles(root: string): Promise<SyncFileEntry[]> {
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
    throw new Error("同步项目目录无效。");
  // An interrupted decomposition may have installed its index before its manifest.
  // Export only the coherent revision recovered by the ordinary project writer.
  await recoverProjectTransaction(root, MAX_LEDGER_RECORD_BYTES);
  const files: SyncFileEntry[] = [];
  async function walk(path: string, prefix: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".") ||
        ["transactions", "agent", "mobile-legacy"].includes(entry.name)
      )
        continue;
      const relative = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error("同步项目包含符号链接。");
      if (entry.isDirectory())
        await walk(join(path, entry.name), `${relative}/`);
      else if (entry.isFile() && safeSyncFile(relative)) {
        assertDeviceSyncFileCount(files.length + 1);
        const stat = await lstat(join(path, entry.name), { bigint: true });
        if (stat.size > 32n * 1024n * 1024n)
          throw new Error("作品文件超过同步大小限制。");
        files.push({
          path: relative,
          version: [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":"),
          modifiedAt: Number(stat.mtimeMs)
        });
      }
    }
  }
  await walk(root, "");
  return files;
}
async function readListedFiles(
  root: string,
  entries: SyncFileEntry[]
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const { path } of entries)
    files[path] = await readFile(join(root, path), "utf8");
  return files;
}
export async function readDeviceSyncFiles(
  root: string
): Promise<Record<string, string>> {
  return readListedFiles(root, await listDeviceSyncFiles(root));
}

/** Some disks only record whole seconds or two, so a write right after the scan could look like the one before. */
const SETTLED_MS = 2_500;

/**
 * Keeps what was made of each project folder while none of its synced files has another version, so that a scan
 * costs one look at the folder instead of reading and checking every chapter.
 */
export class DeviceSyncFolderCache<T> {
  private readonly folders = new Map<string, { version: string; value: T }>();
  async read(
    root: string,
    make: (files: Record<string, string>) => T
  ): Promise<T> {
    const checkedAt = Date.now();
    const entries = await listDeviceSyncFiles(root);
    const version = JSON.stringify(
      entries.map(({ path, version }) => [path, version])
    );
    const known = this.folders.get(root);
    if (known?.version === version) return known.value;
    this.folders.delete(root);
    const value = make(await readListedFiles(root, entries));
    if (entries.every((entry) => entry.modifiedAt < checkedAt - SETTLED_MS))
      this.folders.set(root, { version, value });
    return value;
  }
  /** Forgets folders that are no longer registered. */
  keepOnly(roots: Iterable<string>): void {
    const kept = new Set(roots);
    for (const root of this.folders.keys())
      if (!kept.has(root)) this.folders.delete(root);
  }
}
function requiredPaths(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(requiredPaths);
  if (!value || typeof value !== "object") return [];
  if (
    "path" in value &&
    typeof value.path === "string" &&
    (value.path.endsWith(".md") || value.path.endsWith(".json"))
  )
    return [value.path];
  return Object.values(value).flatMap(requiredPaths);
}
export function validateDesktopSyncItem(
  raw: SyncItem
): asserts raw is ProjectSyncItem {
  assertProjectSyncItem(raw);
  assertDeviceSyncFileCount(Object.keys(raw.files).length);
  const item = checkedSyncItem(raw);
  if (isBuiltinSyncItem(item))
    throw new Error("内置资料库和分组不作为用户项目同步。");
  const decoded: unknown = JSON.parse(item.files["deepwrite.json"] ?? "null");
  const manifest =
    item.kind === "book"
      ? CurrentBookProjectManifestSchema.parse(decoded)
      : item.kind === "long-book"
        ? LongProjectManifestSchema.parse(decoded)
        : CatalogProjectManifestSchema.parse(decoded);
  if (
    manifest.id !== item.id ||
    manifest.title !== item.title ||
    manifest.kind !== `deepwrite.${item.kind}`
  )
    throw new Error("同步作品身份不一致。");
  let paths = requiredPaths(manifest);
  if (item.kind === "long-book") {
    const index = LongWorkspaceIndexSnapshotSchema.parse(
      JSON.parse(item.files["long/index.json"] ?? "null")
    );
    try {
      assertLongProjectIndexMetadata(
        LongProjectManifestSchema.parse(decoded),
        index
      );
    } catch (error) {
      throw new SyncItemValidationError(
        ["deepwrite.json", "long/index.json"],
        error instanceof Error ? error.message : "长篇索引结构不兼容。"
      );
    }
    paths = [...paths, ...requiredPaths(index)];
  }
  const missing = paths.filter((path) => item.files[path] === undefined);
  if (missing.length) throw new SyncItemValidationError(missing);
}

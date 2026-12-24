import { syncIssueMessage } from "../localization/sync-display-text";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isBuiltinCatalogProjectId,
  syncItemSchema,
  syncKey,
  DeviceSyncTitleSchema,
  DeviceSyncCatalogRegistrySchema,
  DeviceSyncLongRegistrySchema,
  SyncItemValidationError,
  type ProjectSyncItem,
  type SyncItem,
  type SyncKind
} from "@deepwrite/contracts";
import {
  DeviceSyncFolderCache,
  validateDesktopSyncItem
} from "./device-sync-files";

async function json(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return null;
    throw error;
  }
}
export async function syncRegistrations(userDataPath: string) {
  const result: { id: string; kind: SyncKind; root: string }[] = [];
  const catalog = await json(join(userDataPath, "catalog-registry.json"));
  if (catalog)
    for (const entry of DeviceSyncCatalogRegistrySchema.parse(catalog)
      .projects) {
      if (isBuiltinCatalogProjectId(entry.id)) continue;
      result.push({
        id: entry.id,
        kind: entry.domain,
        root: entry.projectDirectory
      });
    }
  const long = await json(join(userDataPath, "long-project-registry.json"));
  if (long)
    for (const entry of DeviceSyncLongRegistrySchema.parse(long).projects) {
      if (!entry.deletion)
        result.push({
          id: entry.bookId,
          kind: "long-book",
          root: entry.projectDirectory
        });
    }
  if (
    new Set(result.map((entry) => `${entry.kind}:${entry.id}`)).size !==
    result.length
  )
    throw new Error("本机存在重复的作品身份。");
  return result;
}
type Registration = Awaited<ReturnType<typeof syncRegistrations>>[number];
export type DesktopSyncItemCache = DeviceSyncFolderCache<
  { item: ProjectSyncItem } | { title: string; error: unknown }
>;

function syncItemOf(
  entry: Registration,
  files: Record<string, string>
): { item: ProjectSyncItem } | { title: string; error: unknown } {
  let title = entry.id;
  try {
    const manifest = DeviceSyncTitleSchema.parse(
      JSON.parse(files["deepwrite.json"] ?? "null")
    );
    title = manifest.title;
    const item: SyncItem = syncItemSchema.parse({
      id: entry.id,
      kind: entry.kind,
      title: manifest.title,
      files
    });
    if (syncKey(item) !== `${entry.kind}:${entry.id}`)
      throw new Error("身份不一致");
    validateDesktopSyncItem(item);
    return { item };
  } catch (error) {
    return { title, error };
  }
}
async function readRegistration(
  entry: Registration,
  cache: DesktopSyncItemCache
) {
  try {
    const read = await cache.read(entry.root, (files) =>
      syncItemOf(entry, files)
    );
    // The same folder registered under another identity has to be judged again.
    if ("item" in read && syncKey(read.item) !== `${entry.kind}:${entry.id}`)
      return { title: read.item.title, error: new Error("身份不一致") };
    return read;
  } catch (error) {
    return { title: entry.id, error };
  }
}
/** The one work, or null when it cannot be read; other works are left alone. */
export async function desktopSyncItem(
  entry: Registration,
  cache: DesktopSyncItemCache = new DeviceSyncFolderCache()
): Promise<ProjectSyncItem | null> {
  const read = await readRegistration(entry, cache);
  return "item" in read ? read.item : null;
}
export async function desktopSyncInventory(
  userDataPath: string,
  cache: DesktopSyncItemCache = new DeviceSyncFolderCache()
) {
  const items = [];
  const issues = [];
  const registrations = await syncRegistrations(userDataPath);
  cache.keepOnly(registrations.map(({ root }) => root));
  for (const entry of registrations) {
    const read = await readRegistration(entry, cache);
    if ("item" in read) {
      items.push(read.item);
      continue;
    }
    const { title, error } = read;
    issues.push({
      key: `${entry.kind}:${entry.id}`,
      title,
      ...syncIssueMessage(
        error instanceof SyncItemValidationError
          ? "validationFailed"
          : "localInvalid"
      ),
      ...(error instanceof SyncItemValidationError
        ? { message: error.message }
        : {})
    });
  }
  return { items, issues };
}

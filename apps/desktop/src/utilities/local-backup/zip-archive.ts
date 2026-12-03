import {
  LOCAL_BACKUP_MAX_ARCHIVE_BYTES,
  LOCAL_BACKUP_MAX_ENTRIES,
  LOCAL_BACKUP_MAX_ENTRY_BYTES
} from "@deepwrite/contracts";
import {
  openZipFile,
  writeZipFile,
  type ParsedZipEntry,
  type ZipErrorKind,
  type ZipFileReader,
  type ZipFileWriteEntry
} from "@deepwrite/shared/node";
import { LocalBackupError } from "./errors";
import {
  NOFOLLOW_READ_FLAGS,
  caseFoldPathKey,
  normalizeBackupArchivePath
} from "./paths";

const PREFER_STORE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".gz",
  ".zip"
]);

export type BackupArchiveWriteEntry = ZipFileWriteEntry;
export type VerifiedZipEntry = ParsedZipEntry;
export type VerifiedBackupZipArchive = ZipFileReader;

function createLocalBackupZipError(
  kind: ZipErrorKind,
  message: string
): LocalBackupError {
  return new LocalBackupError(`local_backup.${kind}`, message);
}

/**
 * Streams backup entries into a `.part` archive using standard ZIP32 format,
 * records per-file SHA-256 and CRC32, appends the manifest, fsyncs, and
 * atomically renames to `targetPath`. Cleans up `.part` on error or cancel.
 */
export function writeBackupZipArchive(options: {
  targetPath: string;
  entries: readonly BackupArchiveWriteEntry[];
  manifestEntryName: string;
  buildManifest: (sha256ByPath: Record<string, string>) => Buffer;
  modifiedAt?: Date;
  signal?: AbortSignal;
}): Promise<{ archiveBytes: number; sha256ByPath: Record<string, string> }> {
  return writeZipFile({
    targetPath: options.targetPath,
    entries: options.entries,
    manifestEntryName: options.manifestEntryName,
    buildManifest: options.buildManifest,
    ...(options.modifiedAt ? { modifiedAt: options.modifiedAt } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    maxEntries: LOCAL_BACKUP_MAX_ENTRIES,
    maxEntryBytes: LOCAL_BACKUP_MAX_ENTRY_BYTES,
    maxArchiveBytes: LOCAL_BACKUP_MAX_ARCHIVE_BYTES,
    preferStoreExtensions: PREFER_STORE_EXTENSIONS,
    normalizePath: normalizeBackupArchivePath,
    createError: createLocalBackupZipError
  });
}

/**
 * Opens a `.dwbackup.zip` via random-access FileHandle and verifies EOCD,
 * Central Directory, Local Headers, CRC32, path safety, and decompression limits.
 */
export function openVerifiedBackupZipArchive(
  archivePath: string
): Promise<VerifiedBackupZipArchive> {
  return openZipFile(archivePath, {
    archiveLabel: "备份包",
    openFlags: NOFOLLOW_READ_FLAGS,
    maxEntries: LOCAL_BACKUP_MAX_ENTRIES,
    maxEntryBytes: LOCAL_BACKUP_MAX_ENTRY_BYTES,
    maxArchiveBytes: LOCAL_BACKUP_MAX_ARCHIVE_BYTES,
    normalizePath: normalizeBackupArchivePath,
    caseFoldPath: caseFoldPathKey,
    createError: createLocalBackupZipError
  });
}

import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  type FileHandle
} from "node:fs/promises";
import { dirname, extname } from "node:path";
import { TextDecoder, promisify } from "node:util";
import {
  crc32 as zlibCrc32,
  deflateRaw,
  deflateRawSync,
  inflateRaw,
  inflateRawSync
} from "node:zlib";
import { createHash } from "node:crypto";
import { isRecord, randomHex8, zipDateTime } from "./index";

const deflateRawAsync = promisify(deflateRaw);
const inflateRawAsync = promisify(inflateRaw);

export const ZIP_LOCAL_FILE_SIGNATURE = 0x04034b50;
export const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
export const ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
export const ZIP_UTF8_FILENAME_FLAG = 0x0800;

const MAX_ZIP32_OFFSET = 0xfffffffe;
const MAX_EOCD_SEARCH_WINDOW = 65_557;
const DEFAULT_MAX_CENTRAL_DIRECTORY_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_ENTRY_BYTES = 32 * 1024 * 1024;

export type ZipErrorKind =
  "canceled" | "checksum_mismatch" | "invalid_archive" | "operation_failed";

export type ZipErrorFactory = (kind: ZipErrorKind, message: string) => Error;

const defaultErrorFactory: ZipErrorFactory = (_kind, message) =>
  new Error(message);

export function crc32(data: Uint8Array): number {
  return zlibCrc32(data) >>> 0;
}

/**
 * Names without the UTF-8 flag (bit 11) come from tools that use the system
 * code page, which for Chinese Windows "send to compressed folder" is GBK.
 */
export function decodeZipEntryName(bytes: Buffer, flags: number): string {
  if ((flags & ZIP_UTF8_FILENAME_FLAG) !== 0) {
    return bytes.toString("utf8");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

export interface ZipEntry {
  name: string;
  data: Buffer;
  /** Store without compression, e.g. an EPUB `mimetype`. Defaults to deflate. */
  store?: boolean;
}

export interface CreateZipOptions {
  modifiedAt?: Date;
  allowEmpty?: boolean;
  normalizeSlashes?: boolean;
}

interface EncodedZipRecord {
  nameBytes: Buffer;
  method: number;
  checksum: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function buildLocalHeader(
  record: EncodedZipRecord,
  time: number,
  date: number
): Buffer {
  const local = Buffer.allocUnsafe(30);
  local.writeUInt32LE(ZIP_LOCAL_FILE_SIGNATURE, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(ZIP_UTF8_FILENAME_FLAG, 6);
  local.writeUInt16LE(record.method, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(record.checksum, 14);
  local.writeUInt32LE(record.compressedSize, 18);
  local.writeUInt32LE(record.uncompressedSize, 22);
  local.writeUInt16LE(record.nameBytes.length, 26);
  local.writeUInt16LE(0, 28);
  return local;
}

function buildCentralHeader(
  record: EncodedZipRecord,
  time: number,
  date: number
): Buffer {
  const central = Buffer.allocUnsafe(46);
  central.writeUInt32LE(ZIP_CENTRAL_DIRECTORY_SIGNATURE, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(ZIP_UTF8_FILENAME_FLAG, 8);
  central.writeUInt16LE(record.method, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(record.checksum, 16);
  central.writeUInt32LE(record.compressedSize, 20);
  central.writeUInt32LE(record.uncompressedSize, 24);
  central.writeUInt16LE(record.nameBytes.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(record.localOffset, 42);
  return central;
}

function buildEocd(
  entryCount: number,
  centralSize: number,
  centralOffset: number
): Buffer {
  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

function resolveCreateOptions(
  options?: Date | CreateZipOptions
): Required<CreateZipOptions> {
  if (options instanceof Date) {
    return {
      modifiedAt: options,
      allowEmpty: false,
      normalizeSlashes: false
    };
  }
  return {
    modifiedAt: options?.modifiedAt ?? new Date(),
    allowEmpty: options?.allowEmpty ?? false,
    normalizeSlashes: options?.normalizeSlashes ?? false
  };
}

function normalizeCreateEntryName(
  rawName: string,
  normalizeSlashes: boolean
): Buffer {
  const name = normalizeSlashes ? rawName.replaceAll("\\", "/") : rawName;
  if (!name || name.includes("\0")) {
    throw new Error("ZIP entry name is invalid.");
  }
  return Buffer.from(name, "utf8");
}

function finalizeZipBuffers(
  localParts: Buffer[],
  records: EncodedZipRecord[],
  localOffset: number,
  time: number,
  date: number
): Buffer {
  const centralParts: Buffer[] = [];
  for (const record of records) {
    centralParts.push(buildCentralHeader(record, time, date), record.nameBytes);
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = buildEocd(records.length, centralDirectory.length, localOffset);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

/**
 * Builds a standards-compliant ZIP without an external dependency. Names carry
 * the UTF-8 flag so Chinese file names survive Finder and Explorer alike.
 */
export function createZip(
  entries: readonly ZipEntry[],
  options?: Date | CreateZipOptions
): Buffer {
  const resolved = resolveCreateOptions(options);
  if (
    (!resolved.allowEmpty && entries.length === 0) ||
    entries.length > 0xffff
  ) {
    throw new Error("ZIP entry count is outside the supported range.");
  }
  const { date, time } = zipDateTime(resolved.modifiedAt);
  const localParts: Buffer[] = [];
  const records: EncodedZipRecord[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = normalizeCreateEntryName(
      entry.name,
      resolved.normalizeSlashes
    );
    const checksum = crc32(entry.data);
    const method = entry.store ? 0 : 8;
    const content = entry.store ? entry.data : deflateRawSync(entry.data);
    if (content.length > MAX_ZIP32_OFFSET || localOffset > MAX_ZIP32_OFFSET) {
      throw new Error("ZIP archive is too large.");
    }
    const record: EncodedZipRecord = {
      nameBytes,
      method,
      checksum,
      compressedSize: content.length,
      uncompressedSize: entry.data.length,
      localOffset
    };
    localParts.push(buildLocalHeader(record, time, date), nameBytes, content);
    records.push(record);
    localOffset += 30 + nameBytes.length + content.length;
  }

  return finalizeZipBuffers(localParts, records, localOffset, time, date);
}

/** Every entry stored uncompressed, as DOCX and EPUB readers expect. */
export function createStoredZip(
  entries: readonly Omit<ZipEntry, "store">[]
): Buffer {
  return createZip(entries.map((entry) => ({ ...entry, store: true })));
}

/** Async ZIP builder using libuv-offloaded `deflateRaw` and native `zlib.crc32`. */
export async function createZipAsync(
  entries: readonly ZipEntry[],
  options?: CreateZipOptions
): Promise<Buffer> {
  const resolved = resolveCreateOptions(options);
  if (
    (!resolved.allowEmpty && entries.length === 0) ||
    entries.length > 0xffff
  ) {
    throw new Error("ZIP entry count is outside the supported range.");
  }
  const { date, time } = zipDateTime(resolved.modifiedAt);
  const localParts: Buffer[] = [];
  const records: EncodedZipRecord[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = normalizeCreateEntryName(
      entry.name,
      resolved.normalizeSlashes
    );
    const checksum = crc32(entry.data);
    const method = entry.store ? 0 : 8;
    const content = entry.store
      ? entry.data
      : await deflateRawAsync(entry.data);
    if (content.length > MAX_ZIP32_OFFSET || localOffset > MAX_ZIP32_OFFSET) {
      throw new Error("ZIP archive is too large.");
    }
    const record: EncodedZipRecord = {
      nameBytes,
      method,
      checksum,
      compressedSize: content.length,
      uncompressedSize: entry.data.length,
      localOffset
    };
    localParts.push(buildLocalHeader(record, time, date), nameBytes, content);
    records.push(record);
    localOffset += 30 + nameBytes.length + content.length;
  }

  return finalizeZipBuffers(localParts, records, localOffset, time, date);
}

export interface ParsedZipEntry {
  name: string;
  flags: number;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

interface EocdInfo {
  eocdOffset: number;
  entryCount: number;
  cdSize: number;
  cdOffset: number;
}

function findEocdInTail(
  tail: Buffer,
  tailStart: number,
  options: {
    archiveLabel: string;
    checkDiskEntryCountMatch?: boolean;
    createError: ZipErrorFactory;
  }
): EocdInfo {
  const { archiveLabel, checkDiskEntryCountMatch, createError } = options;
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (tail.readUInt32LE(offset) !== ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      continue;
    }
    const commentLength = tail.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength !== tail.length) {
      continue;
    }
    const diskNumber = tail.readUInt16LE(offset + 4);
    const cdDiskNumber = tail.readUInt16LE(offset + 6);
    const diskEntries = tail.readUInt16LE(offset + 8);
    const totalEntries = tail.readUInt16LE(offset + 10);
    if (
      diskNumber !== 0 ||
      cdDiskNumber !== 0 ||
      (checkDiskEntryCountMatch && diskEntries !== totalEntries)
    ) {
      throw createError("invalid_archive", `暂不支持分卷${archiveLabel}。`);
    }
    const cdSize = tail.readUInt32LE(offset + 12);
    const cdOffset = tail.readUInt32LE(offset + 16);
    if (
      totalEntries === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff
    ) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}过大，暂不支持 ZIP64 格式。`
      );
    }
    return {
      eocdOffset: tailStart + offset,
      entryCount: totalEntries,
      cdSize,
      cdOffset
    };
  }
  throw createError(
    "invalid_archive",
    `无效的 zip 文件：${archiveLabel}中找不到压缩包目录。`
  );
}

function defaultNormalizeArchivePath(
  rawName: string,
  archiveLabel: string,
  createError: ZipErrorFactory
): string {
  const name = rawName.replaceAll("\\", "/");
  if (
    !name ||
    name.includes("\0") ||
    name.startsWith("/") ||
    /^[a-zA-Z]:\//u.test(name) ||
    name.split("/").some((part) => part === "..")
  ) {
    throw createError(
      "invalid_archive",
      `${archiveLabel}包含不安全的文件路径。`
    );
  }
  return name.replace(/^\.\//u, "");
}

function parseCentralDirectory(
  cdBuffer: Buffer,
  entryCount: number,
  cdOffset: number,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    normalizePath?: (rawName: string) => string;
    caseFoldPath?: (name: string) => string;
    enforceExactDirectoryLength?: boolean;
    enforceEntryBoundsBeforeCd?: boolean;
    createError: ZipErrorFactory;
  }
): {
  entries: ParsedZipEntry[];
  byName: Map<string, ParsedZipEntry>;
  totalUncompressedBytes: number;
} {
  const {
    archiveLabel,
    maxEntryBytes,
    normalizePath,
    caseFoldPath,
    enforceExactDirectoryLength,
    enforceEntryBoundsBeforeCd,
    createError
  } = options;
  const entries: ParsedZipEntry[] = [];
  const byName = new Map<string, ParsedZipEntry>();
  const seenFolded = caseFoldPath ? new Set<string>() : null;
  let totalUncompressedBytes = 0;
  let cursor = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > cdBuffer.length) {
      throw createError("invalid_archive", `${archiveLabel}的文件目录已损坏。`);
    }
    if (cdBuffer.readUInt32LE(cursor) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE) {
      throw createError("invalid_archive", `${archiveLabel}的文件目录已损坏。`);
    }
    const flags = cdBuffer.readUInt16LE(cursor + 8);
    const method = cdBuffer.readUInt16LE(cursor + 10);
    const crc = cdBuffer.readUInt32LE(cursor + 16);
    const compressedSize = cdBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = cdBuffer.readUInt32LE(cursor + 24);
    const nameLength = cdBuffer.readUInt16LE(cursor + 28);
    const extraLength = cdBuffer.readUInt16LE(cursor + 30);
    const commentLength = cdBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = cdBuffer.readUInt32LE(cursor + 42);
    const recordLength = 46 + nameLength + extraLength + commentLength;
    if (cursor + recordLength > cdBuffer.length) {
      throw createError("invalid_archive", `${archiveLabel}的文件目录已损坏。`);
    }
    const rawName = decodeZipEntryName(
      cdBuffer.subarray(cursor + 46, cursor + 46 + nameLength),
      flags
    );
    cursor += recordLength;

    if (rawName.replaceAll("\\", "/").endsWith("/")) {
      continue;
    }
    const name = normalizePath
      ? normalizePath(rawName)
      : defaultNormalizeArchivePath(rawName, archiveLabel, createError);
    const folded = caseFoldPath ? caseFoldPath(name) : undefined;
    if (byName.has(name) || (folded !== undefined && seenFolded?.has(folded))) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}包含重复或冲突的文件路径：${name}`
      );
    }
    if ((flags & 0x1) !== 0) {
      throw createError("invalid_archive", `${archiveLabel}已加密，无法导入。`);
    }
    if (method !== 0 && method !== 8) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}使用了不支持的压缩方式：${method}。`
      );
    }
    if (maxEntryBytes !== undefined && uncompressedSize > maxEntryBytes) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}中的文件“${name}”超过安全上限。`
      );
    }
    if (
      enforceEntryBoundsBeforeCd &&
      localHeaderOffset + 30 + compressedSize > cdOffset
    ) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}中文件“${name}”的本地记录越界。`
      );
    }

    totalUncompressedBytes += uncompressedSize;
    const entry: ParsedZipEntry = {
      name,
      flags,
      method,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset
    };
    entries.push(entry);
    byName.set(name, entry);
    if (folded !== undefined) {
      seenFolded?.add(folded);
    }
  }

  if (enforceExactDirectoryLength && cursor !== cdBuffer.length) {
    throw createError(
      "invalid_archive",
      `${archiveLabel}中央目录总长度与条目数不匹配。`
    );
  }

  return { entries, byName, totalUncompressedBytes };
}

function checkedBufferRange(
  buffer: Buffer,
  offset: number,
  length: number,
  label: string,
  archiveLabel: string
): void {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > buffer.length
  ) {
    throw new Error(`${archiveLabel}中的${label}已损坏。`);
  }
}

function extractEntryFromBuffer(
  archive: Buffer,
  entry: ParsedZipEntry,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    verifyCrc: boolean;
    normalizePath?: (rawName: string) => string;
  }
): {
  compressed: Buffer;
  method: number;
  expectedSize: number;
  expectedCrc: number;
} {
  const { archiveLabel, maxEntryBytes, normalizePath } = options;
  if (maxEntryBytes !== undefined && entry.uncompressedSize > maxEntryBytes) {
    throw new Error(
      `${archiveLabel}中的文件“${entry.name}”超过 ${Math.round(maxEntryBytes / (1024 * 1024))} MB 安全上限。`
    );
  }
  checkedBufferRange(
    archive,
    entry.localHeaderOffset,
    30,
    `文件“${entry.name}”`,
    archiveLabel
  );
  if (
    archive.readUInt32LE(entry.localHeaderOffset) !== ZIP_LOCAL_FILE_SIGNATURE
  ) {
    throw new Error(`${archiveLabel}中文件“${entry.name}”的本地头已损坏。`);
  }
  const localFlags = archive.readUInt16LE(entry.localHeaderOffset + 6);
  const nameLength = archive.readUInt16LE(entry.localHeaderOffset + 26);
  const extraLength = archive.readUInt16LE(entry.localHeaderOffset + 28);
  checkedBufferRange(
    archive,
    entry.localHeaderOffset + 30,
    nameLength + extraLength,
    `文件“${entry.name}”`,
    archiveLabel
  );
  const rawLocalName = decodeZipEntryName(
    archive.subarray(
      entry.localHeaderOffset + 30,
      entry.localHeaderOffset + 30 + nameLength
    ),
    localFlags
  );
  const localName = normalizePath
    ? normalizePath(rawLocalName)
    : defaultNormalizeArchivePath(
        rawLocalName,
        archiveLabel,
        defaultErrorFactory
      );
  if (localName !== entry.name) {
    throw new Error(`${archiveLabel}中文件“${entry.name}”的目录名称不一致。`);
  }
  const contentOffset = entry.localHeaderOffset + 30 + nameLength + extraLength;
  checkedBufferRange(
    archive,
    contentOffset,
    entry.compressedSize,
    `文件“${entry.name}”`,
    archiveLabel
  );
  return {
    compressed: archive.subarray(
      contentOffset,
      contentOffset + entry.compressedSize
    ),
    method: entry.method,
    expectedSize: entry.uncompressedSize,
    expectedCrc: entry.crc32
  };
}

function readZipEntryFromBufferSync(
  archive: Buffer,
  entry: ParsedZipEntry,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    verifyCrc: boolean;
    normalizePath?: (rawName: string) => string;
  }
): Buffer {
  const { compressed, method, expectedSize, expectedCrc } =
    extractEntryFromBuffer(archive, entry, options);
  const content =
    method === 0
      ? Buffer.from(compressed)
      : inflateRawSync(
          compressed,
          options.maxEntryBytes === undefined
            ? undefined
            : { maxOutputLength: options.maxEntryBytes }
        );
  if (content.length !== expectedSize) {
    throw new Error(
      `${options.archiveLabel}中文件“${entry.name}”的长度校验失败。`
    );
  }
  if (options.verifyCrc && crc32(content) !== expectedCrc) {
    throw new Error(
      `${options.archiveLabel}中文件“${entry.name}”的 CRC32 校验失败。`
    );
  }
  return content;
}

async function readZipEntryFromBufferAsync(
  archive: Buffer,
  entry: ParsedZipEntry,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    verifyCrc: boolean;
    normalizePath?: (rawName: string) => string;
  }
): Promise<Buffer> {
  const { compressed, method, expectedSize, expectedCrc } =
    extractEntryFromBuffer(archive, entry, options);
  const content =
    method === 0
      ? Buffer.from(compressed)
      : await inflateRawAsync(
          compressed,
          options.maxEntryBytes === undefined
            ? undefined
            : { maxOutputLength: options.maxEntryBytes }
        );
  if (content.length !== expectedSize) {
    throw new Error(
      `${options.archiveLabel}中文件“${entry.name}”的长度校验失败。`
    );
  }
  if (options.verifyCrc && crc32(content) !== expectedCrc) {
    throw new Error(
      `${options.archiveLabel}中文件“${entry.name}”的 CRC32 校验失败。`
    );
  }
  return content;
}

export interface ReadZipOptions {
  archiveLabel?: string;
  maxEntryBytes?: number;
  verifyCrc?: boolean;
}

function parseZipBufferEntries(
  buffer: Buffer,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    normalizePath?: (rawName: string) => string;
  }
): { entries: ParsedZipEntry[]; byName: Map<string, ParsedZipEntry> } {
  const tailLength = Math.min(buffer.length, MAX_EOCD_SEARCH_WINDOW);
  const tailStart = buffer.length - tailLength;
  const eocd = findEocdInTail(buffer.subarray(tailStart), tailStart, {
    archiveLabel: options.archiveLabel,
    createError: defaultErrorFactory
  });
  checkedBufferRange(
    buffer,
    eocd.cdOffset,
    eocd.cdSize,
    "文件目录",
    options.archiveLabel
  );
  const cdBuffer = buffer.subarray(eocd.cdOffset, eocd.cdOffset + eocd.cdSize);
  return parseCentralDirectory(cdBuffer, eocd.entryCount, eocd.cdOffset, {
    archiveLabel: options.archiveLabel,
    ...(options.maxEntryBytes === undefined
      ? {}
      : { maxEntryBytes: options.maxEntryBytes }),
    ...(options.normalizePath ? { normalizePath: options.normalizePath } : {}),
    createError: defaultErrorFactory
  });
}

function readZipNormalizePath(rawName: string): string {
  return rawName.replaceAll("\\", "/");
}

export function readZip(
  buffer: Buffer,
  options: ReadZipOptions = {}
): Map<string, Buffer> {
  const archiveLabel = options.archiveLabel ?? "备份压缩包";
  const verifyCrc = options.verifyCrc ?? true;
  const { entries } = parseZipBufferEntries(buffer, {
    archiveLabel,
    ...(options.maxEntryBytes === undefined
      ? {}
      : { maxEntryBytes: options.maxEntryBytes }),
    normalizePath: readZipNormalizePath
  });
  const files = new Map<string, Buffer>();
  for (const entry of entries) {
    files.set(
      entry.name,
      readZipEntryFromBufferSync(buffer, entry, {
        archiveLabel,
        ...(options.maxEntryBytes === undefined
          ? {}
          : { maxEntryBytes: options.maxEntryBytes }),
        verifyCrc,
        normalizePath: readZipNormalizePath
      })
    );
  }
  return files;
}

export async function readZipAsync(
  buffer: Buffer,
  options: ReadZipOptions = {}
): Promise<Map<string, Buffer>> {
  const archiveLabel = options.archiveLabel ?? "备份压缩包";
  const verifyCrc = options.verifyCrc ?? true;
  const { entries } = parseZipBufferEntries(buffer, {
    archiveLabel,
    ...(options.maxEntryBytes === undefined
      ? {}
      : { maxEntryBytes: options.maxEntryBytes }),
    normalizePath: readZipNormalizePath
  });
  const files = new Map<string, Buffer>();
  for (const entry of entries) {
    files.set(
      entry.name,
      await readZipEntryFromBufferAsync(buffer, entry, {
        archiveLabel,
        ...(options.maxEntryBytes === undefined
          ? {}
          : { maxEntryBytes: options.maxEntryBytes }),
        verifyCrc,
        normalizePath: readZipNormalizePath
      })
    );
  }
  return files;
}

export interface ZipBufferArchive {
  readonly entryNames: readonly string[];
  /** Uncompressed size from the central directory, read without inflating. */
  sizeOf(name: string): number | undefined;
  read(name: string): Buffer | undefined;
  readJsonObject(name: string): Record<string, unknown> | undefined;
}

export function openZipBuffer(
  archive: Buffer,
  options: {
    archiveLabel: string;
    maxEntryBytes?: number;
    verifyCrc?: boolean;
  }
): ZipBufferArchive {
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const verifyCrc = options.verifyCrc ?? false;
  const { entries, byName } = parseZipBufferEntries(archive, {
    archiveLabel: options.archiveLabel
  });
  const read = (name: string): Buffer | undefined => {
    const entry = byName.get(name);
    if (!entry) return undefined;
    return readZipEntryFromBufferSync(archive, entry, {
      archiveLabel: options.archiveLabel,
      maxEntryBytes,
      verifyCrc
    });
  };
  return {
    entryNames: entries.map(({ name }) => name),
    sizeOf: (name) => byName.get(name)?.uncompressedSize,
    read,
    readJsonObject(name) {
      const content = read(name);
      if (!content) {
        return undefined;
      }
      try {
        const value = JSON.parse(
          content.toString("utf8").replace(/^\uFEFF/u, "")
        ) as unknown;
        return isRecord(value) ? value : undefined;
      } catch {
        throw new Error(`${options.archiveLabel}中的 ${name} 不是有效 JSON。`);
      }
    }
  };
}

export async function openZipFileBuffer(
  path: string,
  archiveLabel: string,
  options: {
    maxArchiveBytes?: number;
    maxEntryBytes?: number;
    verifyCrc?: boolean;
  } = {}
): Promise<ZipBufferArchive> {
  const maxArchiveBytes = options.maxArchiveBytes ?? DEFAULT_MAX_ARCHIVE_BYTES;
  const info = await stat(path);
  if (!info.isFile()) {
    throw new Error(`选择的${archiveLabel}不是普通文件。`);
  }
  if (info.size > maxArchiveBytes) {
    throw new Error(
      `${archiveLabel}超过 ${Math.round(maxArchiveBytes / (1024 * 1024))} MB 安全上限。`
    );
  }
  const archive = await readFile(path);
  return openZipBuffer(archive, {
    archiveLabel,
    ...(options.maxEntryBytes === undefined
      ? {}
      : { maxEntryBytes: options.maxEntryBytes }),
    ...(options.verifyCrc === undefined ? {} : { verifyCrc: options.verifyCrc })
  });
}

async function writeFull(
  handle: FileHandle,
  buffer: Buffer,
  createError: ZipErrorFactory
): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(
      buffer,
      offset,
      buffer.length - offset
    );
    if (bytesWritten <= 0) {
      throw createError("operation_failed", "写入压缩文件失败。");
    }
    offset += bytesWritten;
  }
}

async function readExact(
  handle: FileHandle,
  position: number,
  length: number,
  label: string,
  createError: ZipErrorFactory
): Promise<Buffer> {
  if (
    !Number.isSafeInteger(position) ||
    !Number.isSafeInteger(length) ||
    position < 0 ||
    length < 0
  ) {
    throw createError("invalid_archive", `备份包中的${label}偏移或长度无效。`);
  }
  const buffer = Buffer.allocUnsafe(length);
  let totalRead = 0;
  while (totalRead < length) {
    const { bytesRead } = await handle.read(
      buffer,
      totalRead,
      length - totalRead,
      position + totalRead
    );
    if (bytesRead <= 0) {
      throw createError(
        "invalid_archive",
        `备份包意外截断：读取${label}失败。`
      );
    }
    totalRead += bytesRead;
  }
  return buffer;
}

export interface ZipFileWriteEntry {
  archivePath: string;
  readBytes: () => Promise<Buffer>;
  /** Optional precomputed SHA-256 hex digest to avoid hashing entry bytes twice. */
  sha256?: string;
}

export interface WriteZipFileOptions {
  targetPath: string;
  entries: readonly ZipFileWriteEntry[];
  manifestEntryName?: string;
  buildManifest?: (sha256ByPath: Record<string, string>) => Buffer;
  modifiedAt?: Date;
  signal?: AbortSignal;
  maxEntries: number;
  maxEntryBytes: number;
  maxArchiveBytes: number;
  preferStoreExtensions?: ReadonlySet<string>;
  normalizePath?: (archivePath: string) => string;
  createError?: ZipErrorFactory;
}

/**
 * Streams entries into a `.part` ZIP32 file using async `deflateRaw` and native
 * `zlib.crc32`, optionally appends a manifest, fsyncs, and atomically renames.
 */
export async function writeZipFile(
  options: WriteZipFileOptions
): Promise<{ archiveBytes: number; sha256ByPath: Record<string, string> }> {
  const createError = options.createError ?? defaultErrorFactory;
  const extraCount = options.manifestEntryName ? 1 : 0;
  if (options.entries.length + extraCount > options.maxEntries) {
    throw createError(
      "operation_failed",
      `备份包含文件数量超过 ZIP32 上限（${options.maxEntries}）。`
    );
  }
  await mkdir(dirname(options.targetPath), { recursive: true, mode: 0o700 });
  const partPath = `${options.targetPath}.${process.pid}.${randomHex8()}.part`;
  const { date, time } = zipDateTime(options.modifiedAt ?? new Date());
  const records: EncodedZipRecord[] = [];
  const sha256ByPath: Record<string, string> = {};
  let localOffset = 0;
  let centralBytes = 0;

  const handle = await open(
    partPath,
    constants.O_CREAT |
      constants.O_EXCL |
      constants.O_WRONLY |
      (constants.O_NOFOLLOW ?? 0),
    0o600
  );
  let closed = false;

  const appendEntry = async (
    archivePath: string,
    rawData: Buffer,
    recordHash: boolean,
    precomputedSha256?: string
  ): Promise<void> => {
    if (options.signal?.aborted) {
      throw createError("canceled", "已取消导出备份包。");
    }
    const cleanPath = options.normalizePath
      ? options.normalizePath(archivePath)
      : archivePath;
    if (rawData.byteLength > options.maxEntryBytes) {
      throw createError(
        "operation_failed",
        `文件「${cleanPath}」超过单文件 ${Math.round(options.maxEntryBytes / (1024 * 1024))} MB 打包上限。`
      );
    }
    const nameBytes = Buffer.from(cleanPath, "utf8");
    const checksum = crc32(rawData);
    if (recordHash) {
      sha256ByPath[cleanPath] =
        precomputedSha256 ?? createHash("sha256").update(rawData).digest("hex");
    }
    const preferStore =
      rawData.byteLength === 0 ||
      Boolean(
        options.preferStoreExtensions?.has(extname(cleanPath).toLowerCase())
      );
    let method = 0;
    let payload = rawData;
    if (!preferStore) {
      const deflated = await deflateRawAsync(rawData);
      if (deflated.byteLength < rawData.byteLength) {
        method = 8;
        payload = deflated;
      }
    }
    const nextCentralBytes = centralBytes + 46 + nameBytes.length;
    const nextLocalEnd = localOffset + 30 + nameBytes.length + payload.length;
    if (
      nextLocalEnd + nextCentralBytes + 22 > options.maxArchiveBytes ||
      nextLocalEnd > MAX_ZIP32_OFFSET
    ) {
      throw createError(
        "operation_failed",
        "备份包总体积超过 2 GB 安全上限，请分批勾选导出。"
      );
    }
    const record: EncodedZipRecord = {
      nameBytes,
      method,
      checksum,
      compressedSize: payload.length,
      uncompressedSize: rawData.length,
      localOffset
    };
    await writeFull(handle, buildLocalHeader(record, time, date), createError);
    await writeFull(handle, nameBytes, createError);
    if (payload.length > 0) {
      await writeFull(handle, payload, createError);
    }
    records.push(record);
    localOffset = nextLocalEnd;
    centralBytes = nextCentralBytes;
  };

  try {
    for (const entry of options.entries) {
      if (options.signal?.aborted) {
        throw createError("canceled", "已取消导出备份包。");
      }
      const data = await entry.readBytes();
      await appendEntry(entry.archivePath, data, true, entry.sha256);
    }
    if (options.manifestEntryName && options.buildManifest) {
      const manifestBuffer = options.buildManifest(sha256ByPath);
      await appendEntry(options.manifestEntryName, manifestBuffer, false);
    }

    for (const record of records) {
      await writeFull(
        handle,
        buildCentralHeader(record, time, date),
        createError
      );
      await writeFull(handle, record.nameBytes, createError);
    }

    await writeFull(
      handle,
      buildEocd(records.length, centralBytes, localOffset),
      createError
    );

    if (options.signal?.aborted) {
      throw createError("canceled", "已取消导出备份包。");
    }
    await handle.sync();
    await handle.close();
    closed = true;
    await rename(partPath, options.targetPath);
    return {
      archiveBytes: localOffset + centralBytes + 22,
      sha256ByPath
    };
  } catch (error: unknown) {
    if (!closed) {
      await handle.close().catch(() => undefined);
    }
    await rm(partPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export interface ZipFileReader {
  readonly entryNames: readonly string[];
  readonly totalUncompressedBytes: number;
  sizeOf(name: string): number | undefined;
  has(name: string): boolean;
  readEntry(name: string): Promise<Buffer>;
  readJsonObject(name: string): Promise<Record<string, unknown> | undefined>;
  close(): Promise<void>;
}

export interface OpenZipFileOptions {
  archiveLabel?: string;
  openFlags?: number;
  maxEntries: number;
  maxEntryBytes: number;
  maxArchiveBytes: number;
  maxCentralDirectoryBytes?: number;
  normalizePath?: (rawName: string) => string;
  caseFoldPath?: (name: string) => string;
  createError?: ZipErrorFactory;
}

/**
 * Opens a ZIP32 file via random-access FileHandle and verifies EOCD,
 * Central Directory, Local Headers, CRC32, path safety, and decompression limits.
 */
export async function openZipFile(
  archivePath: string,
  options: OpenZipFileOptions
): Promise<ZipFileReader> {
  const createError = options.createError ?? defaultErrorFactory;
  const archiveLabel = options.archiveLabel ?? "备份包";
  const maxCentralDirectoryBytes =
    options.maxCentralDirectoryBytes ?? DEFAULT_MAX_CENTRAL_DIRECTORY_BYTES;

  let info;
  try {
    info = await lstat(archivePath);
  } catch {
    throw createError("invalid_archive", "所选备份文件不存在或无法读取。");
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw createError(
      "invalid_archive",
      "备份文件必须是普通本地文件，不能使用符号链接或目录。"
    );
  }
  if (info.size < 22 || info.size > options.maxArchiveBytes) {
    throw createError(
      "invalid_archive",
      "备份文件体积异常或超过 2 GB 安全上限。"
    );
  }

  const handle = await open(
    archivePath,
    options.openFlags ?? constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  );
  try {
    const tailLength = Math.min(info.size, MAX_EOCD_SEARCH_WINDOW);
    const tailStart = info.size - tailLength;
    const tail = await readExact(
      handle,
      tailStart,
      tailLength,
      "目录结尾",
      createError
    );

    const eocd = findEocdInTail(tail, tailStart, {
      archiveLabel,
      checkDiskEntryCountMatch: true,
      createError
    });

    if (eocd.entryCount > options.maxEntries) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}文件数超过上限（${options.maxEntries}）。`
      );
    }
    if (
      eocd.cdSize > maxCentralDirectoryBytes ||
      eocd.cdOffset + eocd.cdSize > eocd.eocdOffset
    ) {
      throw createError(
        "invalid_archive",
        `${archiveLabel}的中央目录区已损坏或越界。`
      );
    }

    const cdBuffer = await readExact(
      handle,
      eocd.cdOffset,
      eocd.cdSize,
      "中央目录",
      createError
    );
    const { entries, byName, totalUncompressedBytes } = parseCentralDirectory(
      cdBuffer,
      eocd.entryCount,
      eocd.cdOffset,
      {
        archiveLabel,
        maxEntryBytes: options.maxEntryBytes,
        ...(options.normalizePath
          ? { normalizePath: options.normalizePath }
          : {}),
        ...(options.caseFoldPath ? { caseFoldPath: options.caseFoldPath } : {}),
        enforceExactDirectoryLength: true,
        enforceEntryBoundsBeforeCd: true,
        createError
      }
    );

    const readEntry = async (name: string): Promise<Buffer> => {
      const entry = byName.get(name);
      if (!entry) {
        throw createError(
          "invalid_archive",
          `${archiveLabel}缺少预期文件：${name}`
        );
      }
      const localHeader = await readExact(
        handle,
        entry.localHeaderOffset,
        30,
        `文件「${entry.name}」本地头`,
        createError
      );
      if (localHeader.readUInt32LE(0) !== ZIP_LOCAL_FILE_SIGNATURE) {
        throw createError(
          "invalid_archive",
          `文件「${entry.name}」本地头签名已损坏。`
        );
      }
      const localFlags = localHeader.readUInt16LE(6);
      const localMethod = localHeader.readUInt16LE(8);
      const localCrc = localHeader.readUInt32LE(14);
      const localCompressedSize = localHeader.readUInt32LE(18);
      const localUncompressedSize = localHeader.readUInt32LE(22);
      const localNameLength = localHeader.readUInt16LE(26);
      const localExtraLength = localHeader.readUInt16LE(28);
      if (localMethod !== entry.method) {
        throw createError(
          "invalid_archive",
          `文件「${entry.name}」的本地头压缩方式与目录不一致。`
        );
      }
      if ((localFlags & 0x08) === 0) {
        if (
          localCrc !== entry.crc32 ||
          localCompressedSize !== entry.compressedSize ||
          localUncompressedSize !== entry.uncompressedSize
        ) {
          throw createError(
            "checksum_mismatch",
            `文件「${entry.name}」的头校验信息与中央目录不一致。`
          );
        }
      }
      const localNameBytes = await readExact(
        handle,
        entry.localHeaderOffset + 30,
        localNameLength,
        `文件「${entry.name}」路径`,
        createError
      );
      const decodedLocalName = decodeZipEntryName(localNameBytes, localFlags);
      const localName = options.normalizePath
        ? options.normalizePath(decodedLocalName)
        : defaultNormalizeArchivePath(
            decodedLocalName,
            archiveLabel,
            createError
          );
      if (localName !== entry.name) {
        throw createError(
          "invalid_archive",
          `文件「${entry.name}」的本地文件名与目录不一致。`
        );
      }
      const contentOffset =
        entry.localHeaderOffset + 30 + localNameLength + localExtraLength;
      if (contentOffset + entry.compressedSize > eocd.cdOffset) {
        throw createError(
          "invalid_archive",
          `文件「${entry.name}」的数据区越界。`
        );
      }
      const compressed =
        entry.compressedSize === 0
          ? Buffer.alloc(0)
          : await readExact(
              handle,
              contentOffset,
              entry.compressedSize,
              `文件「${entry.name}」数据`,
              createError
            );
      let content: Buffer;
      if (entry.method === 0) {
        content = compressed;
      } else {
        try {
          content = await inflateRawAsync(compressed, {
            maxOutputLength: options.maxEntryBytes
          });
        } catch {
          throw createError(
            "invalid_archive",
            `文件「${entry.name}」解压失败或超过安全大小限制。`
          );
        }
      }
      if (content.byteLength !== entry.uncompressedSize) {
        throw createError(
          "checksum_mismatch",
          `文件「${entry.name}」解压长度校验失败。`
        );
      }
      if (crc32(content) !== entry.crc32) {
        throw createError(
          "checksum_mismatch",
          `文件「${entry.name}」CRC32 校验和不匹配，请重新导出后再试。`
        );
      }
      return content;
    };

    return {
      entryNames: entries.map(({ name }) => name),
      totalUncompressedBytes,
      sizeOf: (name) => byName.get(name)?.uncompressedSize,
      has: (name) => byName.has(name),
      readEntry,
      async readJsonObject(name) {
        if (!byName.has(name)) return undefined;
        const content = await readEntry(name);
        try {
          const parsed: unknown = JSON.parse(
            content.toString("utf8").replace(/^\uFEFF/u, "")
          );
          return isRecord(parsed) ? parsed : undefined;
        } catch {
          throw createError(
            "invalid_archive",
            `${archiveLabel}中的「${name}」不是有效的 JSON 文件。`
          );
        }
      },
      close: () => handle.close()
    };
  } catch (error: unknown) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

import { lstat, mkdir, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  agentSyncItem,
  SyncItemValidationError,
  parseAgentSyncItem,
  syncKey,
  sameSyncContent,
  type SyncItem,
  DW_PRESET_ERROR_CODES,
  DW_PRESET_FORMAT,
  DW_PRESET_LIMITS,
  DW_PRESET_SCHEMA_VERSION,
  DwPresetIdSchema,
  DwPresetSchema,
  createBlankDwPreset,
  hashDwPreset,
  type DwPreset,
  type DwPresetImported,
  type DwPresetInvalidFile,
  type DwPresetListResult,
  type DwPresetSummary,
  type PlazaInstalledPreset
} from "@deepwrite/contracts";
import { createCatalogId } from "@deepwrite/shared";
import { isNodeError, writeJsonAtomic } from "@deepwrite/shared/node";

type DwPresetErrorCode =
  (typeof DW_PRESET_ERROR_CODES)[keyof typeof DW_PRESET_ERROR_CODES];

export class DwPresetError extends Error {
  constructor(
    readonly code: DwPresetErrorCode,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "DwPresetError";
  }
}

export interface DwPresetTrashItem {
  fileName: string;
  id: string;
  name: string;
  deletedAt: string;
}

export interface DwPresetStoreOptions {
  directory: string;
  now?: () => number;
  newId?: () => string;
}

const TRASH_DIRECTORY = ".trash";
const TRASH_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.(\d{10,})\.json$/u;
const MAX_INVALID_REPORTED = 100;
const queues = new Map<string, Promise<unknown>>();

function invalid(message: string): DwPresetError {
  return new DwPresetError(DW_PRESET_ERROR_CODES.invalid, message);
}

function describeIssues(error: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): string {
  const lines = error.issues
    .slice(0, 5)
    .map(({ path, message }) =>
      path.length > 0 ? `${path.map(String).join(".")}：${message}` : message
    );
  const more = error.issues.length - lines.length;
  return `预设内容不合法。${lines.join("；")}${more > 0 ? `（另有 ${more} 处问题）` : ""}`;
}

export function parseDwPresetValue(value: unknown): DwPreset {
  const parsed = DwPresetSchema.safeParse(value);
  if (!parsed.success) throw invalid(describeIssues(parsed.error));
  return parsed.data;
}

export function parseDwPresetText(text: string): DwPreset {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("文件不是有效的 JSON。");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalid("文件不是 DW 预设：顶层必须是 JSON 对象。");
  const { format, schemaVersion } = value as Record<string, unknown>;
  if (format !== DW_PRESET_FORMAT)
    throw invalid(`文件不是 DW 预设：format 应为 ${DW_PRESET_FORMAT}。`);
  if (
    typeof schemaVersion === "number" &&
    schemaVersion > DW_PRESET_SCHEMA_VERSION
  )
    throw invalid("预设文件来自更新版本的 DeepWrite，请先升级应用。");
  return parseDwPresetValue(value);
}

export function decodeDwPresetBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) throw invalid("文件是空的。");
  if (bytes.length > DW_PRESET_LIMITS.fileBytes)
    throw invalid("预设文件超过 1 MB 上限。");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalid("文件不是 UTF-8 编码。");
  }
}

export function uniqueDwPresetName(
  base: string,
  taken: ReadonlySet<string>
): string {
  const max = DW_PRESET_LIMITS.nameCharacters;
  const fit = (name: string, suffix: string) =>
    `${[...name].slice(0, max - [...suffix].length).join("")}${suffix}`;
  const first = fit(base, "");
  if (!taken.has(first)) return first;
  for (let index = 2; ; index += 1) {
    const candidate = fit(base, `（${index}）`);
    if (!taken.has(candidate)) return candidate;
  }
}

function summarize(preset: DwPreset, updatedAt: Date): DwPresetSummary {
  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    version: preset.version,
    personaName: preset.persona.name,
    groupCount: preset.groups.length,
    variantCount: preset.groups.reduce(
      (total, group) => total + group.variants.length,
      0
    ),
    modeCount: preset.modes.length,
    updatedAt: updatedAt.toISOString()
  };
}

export class DwPresetStore {
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(private readonly options: DwPresetStoreOptions) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => createCatalogId("dwp"));
  }

  private get trashDirectory(): string {
    return join(this.options.directory, TRASH_DIRECTORY);
  }

  private filePath(id: string): string {
    return join(this.options.directory, `${DwPresetIdSchema.parse(id)}.json`);
  }

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const key = this.options.directory;
    const run = (queues.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(task);
    queues.set(key, run);
    const clear = () => {
      if (queues.get(key) === run) queues.delete(key);
    };
    run.then(clear, clear);
    return run;
  }

  private async readFile(
    path: string,
    expectedId?: string
  ): Promise<{ preset: DwPreset; updatedAt: Date }> {
    const info = await lstat(path);
    if (!info.isFile()) throw invalid("不是普通文件。");
    if (info.size > DW_PRESET_LIMITS.fileBytes)
      throw invalid("预设文件超过 1 MB 上限。");
    const preset = parseDwPresetText(decodeDwPresetBytes(await readFile(path)));
    if (expectedId !== undefined && preset.id !== expectedId)
      throw invalid(`文件名与预设 id「${preset.id}」不一致。`);
    return { preset, updatedAt: info.mtime };
  }

  private async readAll(): Promise<{
    entries: { preset: DwPreset; updatedAt: Date }[];
    invalid: DwPresetInvalidFile[];
  }> {
    let names: string[];
    try {
      names = await readdir(this.options.directory);
    } catch (error) {
      if (isNodeError(error, "ENOENT")) return { entries: [], invalid: [] };
      throw error;
    }
    const entries: { preset: DwPreset; updatedAt: Date }[] = [];
    const broken: DwPresetInvalidFile[] = [];
    for (const name of names.filter((item) => item.endsWith(".json")).sort()) {
      try {
        entries.push(
          await this.readFile(
            join(this.options.directory, name),
            name.slice(0, -".json".length)
          )
        );
      } catch (error) {
        if (broken.length < MAX_INVALID_REPORTED)
          broken.push({
            fileName: name,
            reason:
              error instanceof DwPresetError
                ? error.message
                : "无法读取这个文件。"
          });
      }
    }
    return { entries, invalid: broken };
  }

  list(): Promise<DwPresetListResult> {
    return this.exclusive(async () => {
      const { entries, invalid: broken } = await this.readAll();
      return {
        presets: entries
          .map(({ preset, updatedAt }) => summarize(preset, updatedAt))
          .sort(
            (a, b) =>
              b.updatedAt.localeCompare(a.updatedAt) ||
              a.name.localeCompare(b.name)
          ),
        invalid: broken
      };
    });
  }

  private async load(id: string): Promise<DwPreset> {
    try {
      return (await this.readFile(this.filePath(id), id)).preset;
    } catch (error) {
      if (isNodeError(error, "ENOENT"))
        throw new DwPresetError(
          DW_PRESET_ERROR_CODES.notFound,
          "没有找到这个预设，可能已被删除。"
        );
      throw error;
    }
  }

  get(id: string): Promise<DwPreset> {
    return this.exclusive(() => this.load(id));
  }

  private async write(preset: DwPreset): Promise<DwPreset> {
    await writeJsonAtomic(this.filePath(preset.id), preset);
    return preset;
  }

  private async availableId(
    taken: ReadonlySet<string>,
    preferred?: string
  ): Promise<string> {
    let id = preferred ?? this.newId();
    while (taken.has(id.toLowerCase())) id = this.newId();
    return id;
  }

  save(input: DwPreset): Promise<DwPreset> {
    return this.exclusive(async () => {
      const preset = parseDwPresetValue(input);
      const current = await this.load(preset.id);
      if (preset.version !== current.version)
        throw new DwPresetError(
          DW_PRESET_ERROR_CODES.conflict,
          "预设已在别处被修改，请重新载入后再保存。",
          { expectedVersion: preset.version, actualVersion: current.version }
        );
      return this.write({ ...preset, version: current.version + 1 });
    });
  }

  create(name: string): Promise<DwPreset> {
    return this.exclusive(async () => {
      const { entries } = await this.readAll();
      const id = await this.availableId(
        new Set(entries.map(({ preset }) => preset.id.toLowerCase()))
      );
      return this.write(createBlankDwPreset({ id, name }));
    });
  }

  duplicate(id: string): Promise<DwPreset> {
    return this.exclusive(async () => {
      const source = await this.load(id);
      const { entries } = await this.readAll();
      const copy = parseDwPresetValue({
        ...structuredClone(source),
        id: await this.availableId(
          new Set(entries.map(({ preset }) => preset.id.toLowerCase()))
        ),
        name: uniqueDwPresetName(
          `${source.name}（副本）`,
          new Set(entries.map(({ preset }) => preset.name))
        ),
        version: 1
      });
      return this.write(copy);
    });
  }

  syncInventory() {
    return this.exclusive(async () => {
      const { entries, invalid: broken } = await this.readAll();
      const items = entries.map(({ preset }) =>
        agentSyncItem("dw-preset", preset.id, preset.name, preset)
      );
      const issues = broken.map(({ fileName, reason }) => ({
        key: "dw-preset:" + fileName.slice(0, -5),
        title: fileName,
        message: reason
      }));
      if (broken.length === MAX_INVALID_REPORTED)
        issues.push({
          key: "dw-preset:*",
          title: "DW 预设",
          message: "预设目录内有过多无法读取的文件，已暂停预设同步。"
        });
      return { items, issues };
    });
  }

  applySyncedPreset(
    key: string,
    expected: SyncItem | null,
    next: SyncItem | null
  ): Promise<void> {
    return this.exclusive(async () => {
      const target = next ?? expected;
      if (
        !target ||
        target.kind !== "dw-preset" ||
        [expected, next].some((item) => item && syncKey(item) !== key)
      )
        throw invalid("预设同步目标不一致。");
      const id = DwPresetIdSchema.parse(target.id);
      const { entries, invalid: broken } = await this.readAll();
      const byId = entries.find(
        ({ preset }) => preset.id.toLowerCase() === id.toLowerCase()
      )?.preset;
      const current = byId
        ? agentSyncItem("dw-preset", byId.id, byId.name, byId)
        : null;
      if (
        broken.length === MAX_INVALID_REPORTED ||
        broken.some(
          (entry) => entry.fileName.toLowerCase() === id.toLowerCase() + ".json"
        ) ||
        !sameSyncContent(current, expected)
      )
        throw invalid("本地预设已变更或无法读取，请检查后重新同步。");
      if (!next) {
        await this.moveToTrash(id);
        return;
      }
      const parsed = parseAgentSyncItem(next);
      if (parsed.kind !== "dw-preset") throw invalid("预设同步目标不一致。");
      if (
        entries.some(
          ({ preset }) => preset.id !== id && preset.name === parsed.value.name
        )
      )
        throw new SyncItemValidationError(
          [],
          "本地存在同名预设，请先重命名后再同步。"
        );
      // Keep the source version. Ordinary editor saves increment it.
      if (
        Buffer.byteLength(JSON.stringify(parsed.value, null, 2) + "\n") >
        DW_PRESET_LIMITS.fileBytes
      )
        throw invalid("预设文件超过 1 MB 上限。");
      await this.write(parsed.value);
    });
  }

  delete(id: string): Promise<{ id: string }> {
    return this.exclusive(async () => {
      await this.load(id);
      await this.moveToTrash(id);
      return { id };
    });
  }

  private async moveToTrash(id: string): Promise<void> {
    await mkdir(this.trashDirectory, { recursive: true });
    await rename(
      this.filePath(id),
      join(this.trashDirectory, `${id}.${this.now()}.json`)
    );
  }

  listTrash(): Promise<DwPresetTrashItem[]> {
    return this.exclusive(async () => {
      let names: string[];
      try {
        names = await readdir(this.trashDirectory);
      } catch (error) {
        if (isNodeError(error, "ENOENT")) return [];
        throw error;
      }
      const items: DwPresetTrashItem[] = [];
      for (const fileName of names) {
        const match = TRASH_FILE.exec(fileName);
        if (!match) continue;
        try {
          const { preset } = await this.readFile(
            join(this.trashDirectory, fileName),
            match[1]
          );
          items.push({
            fileName,
            id: preset.id,
            name: preset.name,
            deletedAt: new Date(Number(match[2])).toISOString()
          });
        } catch {
          // A damaged trash file stays on disk for manual recovery.
        }
      }
      return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    });
  }

  /** A preset that took the id or name in the meantime is never overwritten. */
  restore(fileName: string): Promise<DwPresetImported> {
    return this.exclusive(async () => {
      const match = TRASH_FILE.exec(fileName);
      if (!match)
        throw new DwPresetError(
          DW_PRESET_ERROR_CODES.notFound,
          "回收站里没有这个预设。"
        );
      const path = join(this.trashDirectory, fileName);
      let restored: { preset: DwPreset };
      try {
        restored = await this.readFile(path, match[1]);
      } catch (error) {
        if (isNodeError(error, "ENOENT"))
          throw new DwPresetError(
            DW_PRESET_ERROR_CODES.notFound,
            "回收站里没有这个预设。"
          );
        throw error;
      }
      const result = await this.place(restored.preset);
      await rm(path, { force: true });
      return result;
    });
  }

  private async place(preset: DwPreset): Promise<DwPresetImported> {
    const { entries } = await this.readAll();
    const ids = new Set(entries.map((entry) => entry.preset.id.toLowerCase()));
    const names = new Set(entries.map((entry) => entry.preset.name));
    const clash = ids.has(preset.id.toLowerCase()) || names.has(preset.name);
    const placed = clash
      ? {
          ...preset,
          id: await this.availableId(ids),
          name: uniqueDwPresetName(preset.name, names)
        }
      : preset;
    await this.write(placed);
    return {
      preset: summarize(placed, new Date(this.now())),
      renamed: clash
    };
  }

  listFull(): Promise<DwPreset[]> {
    return this.exclusive(async () => {
      const { entries } = await this.readAll();
      return entries.map(({ preset }) => preset);
    });
  }

  importSharePreset(
    rawPreset: DwPreset,
    policy: "keep_both" | "replace"
  ): Promise<{
    preset: DwPreset;
    outcome: "added" | "duplicated" | "replaced" | "skipped";
  }> {
    return this.exclusive(async () => {
      const incoming = DwPresetSchema.parse(rawPreset);
      const incomingHash = hashDwPreset(incoming);
      const { entries } = await this.readAll();
      const byId = entries.find(
        ({ preset }) => preset.id.toLowerCase() === incoming.id.toLowerCase()
      )?.preset;
      const byName = entries.find(
        ({ preset }) => preset.name === incoming.name
      )?.preset;

      const sameContentMatch = (candidate: DwPreset | undefined) => {
        if (!candidate) return false;
        const normalizedIncoming =
          candidate.id === incoming.id
            ? incoming
            : { ...incoming, id: candidate.id };
        return (
          hashDwPreset(candidate) === incomingHash ||
          hashDwPreset(candidate) === hashDwPreset(normalizedIncoming)
        );
      };

      if (byId && sameContentMatch(byId)) {
        return { preset: byId, outcome: "skipped" };
      }
      if (!byId && byName && sameContentMatch(byName)) {
        return { preset: byName, outcome: "skipped" };
      }

      if (!byId && !byName) {
        const saved = await this.write(incoming);
        return { preset: saved, outcome: "added" };
      }

      if (policy === "replace") {
        const target = byId ?? byName!;
        const otherNames = new Set(
          entries
            .filter(({ preset }) => preset.id !== target.id)
            .map(({ preset }) => preset.name)
        );
        const nextName = otherNames.has(incoming.name)
          ? uniqueDwPresetName(incoming.name, otherNames)
          : incoming.name;
        const replaced = DwPresetSchema.parse({
          ...incoming,
          id: target.id,
          name: nextName,
          version: Math.max(target.version + 1, incoming.version)
        });
        const saved = await this.write(replaced);
        return { preset: saved, outcome: "replaced" };
      }

      const ids = new Set(entries.map(({ preset }) => preset.id.toLowerCase()));
      const names = new Set(entries.map(({ preset }) => preset.name));
      const duplicated = DwPresetSchema.parse({
        ...incoming,
        id: await this.availableId(ids),
        name: uniqueDwPresetName(incoming.name, names)
      });
      const saved = await this.write(duplicated);
      return { preset: saved, outcome: "duplicated" };
    });
  }

  importPreset(preset: DwPreset): Promise<DwPresetImported> {
    return this.exclusive(() => this.place(DwPresetSchema.parse(preset)));
  }

  /** Keeps the given id, so an id already here means it is installed. */
  installPreset(rawPreset: DwPreset): Promise<PlazaInstalledPreset> {
    return this.exclusive(async () => {
      const preset = DwPresetSchema.parse(rawPreset);
      const id = preset.id.toLowerCase();
      const { entries, invalid: broken } = await this.readAll();
      const installed = entries.find(
        (entry) => entry.preset.id.toLowerCase() === id
      );
      if (installed)
        return {
          preset: summarize(installed.preset, installed.updatedAt),
          renamed: false,
          alreadyInstalled: true
        };
      if (
        broken.some(({ fileName }) => fileName.toLowerCase() === `${id}.json`)
      )
        throw invalid("这个预设已安装，但本地文件无法读取。");
      const name = uniqueDwPresetName(
        preset.name,
        new Set(entries.map((entry) => entry.preset.name))
      );
      await this.write({ ...preset, name });
      return {
        preset: summarize({ ...preset, name }, new Date(this.now())),
        renamed: name !== preset.name,
        alreadyInstalled: false
      };
    });
  }

  importBytes(data: Uint8Array): Promise<DwPresetImported> {
    return this.exclusive(async () =>
      this.place(parseDwPresetText(decodeDwPresetBytes(data)))
    );
  }
}

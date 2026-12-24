import type { BookImageExportLoader } from "../../main/book-images/export-assets";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import {
  VirtualDirectorySettingsSchema,
  longStoryPlotBodyFileId,
  type MappedBookEntry,
  type VirtualDirectorySettings,
  type VirtualDirectoryActivityItem,
  type VirtualDirectoryOverview,
  type VirtualDirectoryCommand
} from "@deepwrite/contracts";
import {
  ExternalListWorksResultSchema,
  type ExternalCatalogStructureResult,
  type ExternalManageCatalogStructureInput,
  findExternalControlTool
} from "@deepwrite/contracts/external-control";
import type { ExternalControl } from "../external-control";
import { directoryLibraryTools } from "../external-control/virtual-directory-libraries";
import { SettingsStore } from "./settings-store";
import {
  allocateBookFolderName,
  ensureRoot,
  isIgnoredSystemEntry,
  isReclaimableHalfBakedBookFolder,
  resolveExistingDirectory,
  sanitizeFolderName,
  scanManagedBookFolders,
  validateVirtualDirectoryRoot,
  BookFolder,
  missing,
  type DirectoryLimits,
  type ManagedBookFolder
} from "./path-guard";
import {
  longPlotStructurePath,
  projectBook,
  previewBookTree
} from "./book-projector";
import { FileQueueBridge } from "./file-queue-bridge";
import { SyncEngine } from "./sync-engine";
import { SharedAssetSyncHub } from "./shared-asset-hub";
import type { Book, Tool } from "./projection";

interface Options {
  loadImages?: BookImageExportLoader;
  external: Pick<
    ExternalControl,
    "call" | "callVirtualDirectoryTool" | "trashCount"
  >;
  configurationPath: string;
  userDataPath: string;
  defaultRootPath: string;
  defaultRootCandidates?: readonly string[];
  limits(): Promise<DirectoryLimits>;
  presetsEnabled(): boolean;
  activeRun(bookId: string): boolean;
  appVersion: string;
  reconcileDebounceMs?: number;
  reconcileMaxWaitMs?: number;
  publish(snapshot: VirtualDirectoryOverview): void;
}
type ViewCommand = Extract<
  VirtualDirectoryCommand,
  {
    type:
      | "virtualDirectory.openRootFolder"
      | "virtualDirectory.openBookFolder"
      | "virtualDirectory.previewBook";
  }
>;
const isViewCommand = (c: VirtualDirectoryCommand): c is ViewCommand =>
  c.type === "virtualDirectory.openRootFolder" ||
  c.type === "virtualDirectory.openBookFolder" ||
  c.type === "virtualDirectory.previewBook";
type Session = {
  engine: SyncEngine;
  bridge: FileQueueBridge;
  running: boolean;
};
function mappedResultPath(
  engine: SyncEngine,
  tool: string,
  args: Record<string, unknown>,
  result: unknown
) {
  if (!result || typeof result !== "object") return;
  if (
    tool === "save_preset" ||
    tool === "save_agent_team" ||
    tool === "manage_team_preset_member"
  ) {
    const key =
      tool === "save_preset"
        ? `preset:${args.presetId}`
        : `team:${args.teamId}`;
    return engine.files.find((file) => file.assetKey === key)?.path;
  }
  if (directoryLibraryTools.has(tool)) {
    const { domain, libraryId, entryId } = result as {
      domain: string;
      libraryId: string;
      entryId?: string;
    };
    if (tool === "delete_bound_library") {
      return engine.files.some(
        (file) =>
          file.libraryId === libraryId ||
          file.assetKey?.startsWith(`${domain}:${libraryId}:`)
      )
        ? undefined
        : "active/_bindings.json";
    }
    if (tool === "delete_bound_entry") {
      if (
        engine.files.some(
          (file) => file.assetKey === `${domain}:${libraryId}:${entryId}`
        )
      )
        return;
      return engine.files.find((file) => file.libraryId === libraryId)?.path;
    }
    if (tool === "unbind_library") {
      const remains = engine.files.some(
        (file) =>
          file.path.startsWith("active/") && file.libraryId === libraryId
      );
      return remains ? undefined : "active/_bindings.json";
    }
    return engine.files.find(
      (file) =>
        file.path.startsWith("active/") &&
        (entryId
          ? file.assetKey === `${domain}:${libraryId}:${entryId}`
          : file.libraryId === libraryId)
    )?.path;
  }
  const { id, documentId, kind } = result as {
    id?: string;
    documentId?: string;
    kind?: string;
  };
  if (tool === "create_long_item" && (kind === "volume" || kind === "arc"))
    return longPlotStructurePath;
  let exact = documentId;
  if (kind === "story_plot" && id) exact = longStoryPlotBodyFileId(id);
  if (tool === "manage_catalog_structure" && args.domain === "plot") {
    const { mutation } = args as ExternalManageCatalogStructureInput;
    const { plotStages } = result as ExternalCatalogStructureResult;
    if (mutation.type === "create")
      exact = plotStages.find(
        (stage) => stage.title === mutation.title.trim()
      )?.id;
    if (mutation.type === "setEnabled" && mutation.enabled)
      exact = mutation.stageId;
  }
  if (!exact && !id) return;
  return engine.files.find(
    ({ target }) =>
      target?.kind === "document" &&
      (exact ? target.documentId === exact : target.documentId.includes(id!))
  )?.path;
}
export class VirtualDirectoryService {
  private store: SettingsStore;
  private settings: VirtualDirectorySettings =
    VirtualDirectorySettingsSchema.parse({ version: 2 });
  private sessions = new Map<string, Session>();
  private errors = new Map<string, string>();
  private hub = new SharedAssetSyncHub();
  private activities: VirtualDirectoryActivityItem[] = [];
  private books: VirtualDirectoryOverview["availableBooks"] = [];
  private timer: NodeJS.Timeout | undefined;
  private scheduled: NodeJS.Timeout | undefined;
  private maxWaitScheduled: NodeJS.Timeout | undefined;
  private tail = Promise.resolve();
  private started = false;
  private ready = false;
  private stopped = false;
  private trashCount = 0;
  private resolvedDefaultRootPath: string;
  constructor(private options: Options) {
    this.store = new SettingsStore(options.configurationPath);
    this.resolvedDefaultRootPath = options.defaultRootPath;
  }
  get root() {
    return this.settings.rootPath ?? this.resolvedDefaultRootPath;
  }
  private async resolveDefaultRoot(
    limits?: DirectoryLimits,
    mode: "select" | "activate" = "select"
  ): Promise<string> {
    const resolvedLimits = limits ?? (await this.options.limits());
    const seen = new Set<string>();
    const candidates: string[] = [];
    for (const raw of [
      this.options.defaultRootPath,
      ...(this.options.defaultRootCandidates ?? [])
    ]) {
      if (!raw) continue;
      const normalized = resolve(raw);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      candidates.push(normalized);
    }
    for (const candidate of candidates) {
      try {
        const valid = await validateVirtualDirectoryRoot(
          candidate,
          resolvedLimits,
          { mode }
        );
        this.resolvedDefaultRootPath = valid;
        return valid;
      } catch {
        continue;
      }
    }
    this.resolvedDefaultRootPath = this.options.defaultRootPath;
    return this.resolvedDefaultRootPath;
  }
  async dialogDefaultRootPath(): Promise<string | undefined> {
    await this.sequence(async () => {
      await this.load();
      if (!this.settings.enabled || this.settings.rootPath !== null) {
        await this.resolveDefaultRoot(undefined, "select");
      }
    });
    return resolveExistingDirectory(this.root);
  }
  private read: Tool = (tool, args) =>
    tool === "get_work_bindings" && typeof args.workId === "string"
      ? this.options.external.callVirtualDirectoryTool(
          tool,
          args,
          args.workId,
          "fs"
        )
      : this.options.external.call(tool, args, {
          name: "virtual-directory:fs"
        });
  private sequence<T>(work: () => Promise<T>) {
    const task = this.tail.then(work);
    this.tail = task.then(
      () => {},
      () => {}
    );
    return task;
  }
  private async load() {
    if (this.started) return;
    this.settings = await this.store.load();
    this.started = true;
    const limits = await this.options.limits();
    await this.resolveDefaultRoot(
      limits,
      this.settings.enabled && this.settings.rootPath === null
        ? "activate"
        : "select"
    );
    if (this.settings.enabled) {
      try {
        await this.activate(limits);
      } catch (error) {
        for (const entry of this.settings.mappedBooks)
          this.errors.set(entry.bookId, String(error));
        this.notify();
        throw error;
      }
    }
  }
  start() {
    return this.sequence(async () => {
      await this.load();
      this.notify();
    });
  }
  private runReconcile = () => {
    clearTimeout(this.scheduled);
    clearTimeout(this.maxWaitScheduled);
    this.scheduled = undefined;
    this.maxWaitScheduled = undefined;
    void this.sequence(async () => {
      if (this.ready && this.settings.enabled && !this.stopped) {
        await this.refreshBooks();
        await this.flush();
      }
    }).catch(console.warn);
  };
  reconcile = () => {
    if (!this.ready || !this.settings.enabled || this.stopped) return;
    clearTimeout(this.scheduled);
    this.scheduled = setTimeout(
      this.runReconcile,
      this.options.reconcileDebounceMs ?? 150
    );
    if (!this.maxWaitScheduled) {
      this.maxWaitScheduled = setTimeout(
        this.runReconcile,
        this.options.reconcileMaxWaitMs ?? 1000
      );
    }
  };
  private folderNameLimit(root = this.root) {
    return Math.min(48, Math.max(12, 110 - root.length));
  }
  private pickDiscoveredFolder(
    bookId: string,
    title: string,
    discovered: ManagedBookFolder[],
    usedLower: Set<string>,
    root = this.root,
    preferredName?: string
  ) {
    const candidates = discovered.filter(
      (item) =>
        item.bookId === bookId && !usedLower.has(item.folderName.toLowerCase())
    );
    if (!candidates.length) return undefined;
    const ideal = sanitizeFolderName(
      title,
      this.folderNameLimit(root)
    ).toLowerCase();
    return (
      candidates.find((c) => c.folderName.toLowerCase() === ideal)
        ?.folderName ??
      (preferredName
        ? candidates.find(
            (c) => c.folderName.toLowerCase() === preferredName.toLowerCase()
          )?.folderName
        : undefined) ??
      [...candidates].sort(
        (a, b) =>
          a.folderName.length - b.folderName.length ||
          a.folderName.localeCompare(b.folderName)
      )[0]!.folderName
    );
  }
  private async reconcileMappedBooksForRoot(
    targetRoot: string,
    currentMapped: MappedBookEntry[]
  ): Promise<MappedBookEntry[]> {
    const { works } = ExternalListWorksResultSchema.parse(
      await this.read("list_works", {})
    );
    const workById = new Map(works.map((w) => [w.id, w]));
    const discovered = await scanManagedBookFolders(targetRoot);
    const diskEntries = (
      await readdir(targetRoot, { withFileTypes: true }).catch((e: unknown) => {
        if (!missing(e)) throw e;
        return [];
      })
    ).filter((item) => !isIgnoredSystemEntry(item.name));
    const diskByLower = new Map(
      diskEntries.map((item) => [item.name.toLowerCase(), item])
    );
    const ownerByLower = new Map(
      discovered.map((item) => [item.folderName.toLowerCase(), item.bookId])
    );
    const next = currentMapped.map((entry) => ({ ...entry }));
    const usedLower = new Set<string>();
    const matched = new Set<string>();
    for (const entry of next) {
      const title = workById.get(entry.bookId)?.title ?? entry.folderName;
      const existing = this.pickDiscoveredFolder(
        entry.bookId,
        title,
        discovered,
        usedLower,
        targetRoot,
        entry.folderName
      );
      if (existing) {
        entry.folderName = existing;
        usedLower.add(existing.toLowerCase());
        matched.add(entry.bookId);
      }
    }
    const occupiedNames = [
      ...diskEntries.map((item) => item.name),
      ...Array.from(usedLower)
    ];
    const limit = this.folderNameLimit(targetRoot);
    for (const entry of next) {
      if (matched.has(entry.bookId)) continue;
      const lower = entry.folderName.toLowerCase();
      const diskItem = diskByLower.get(lower);
      const foreignOwner = ownerByLower.get(lower);
      let collides =
        usedLower.has(lower) ||
        (!!foreignOwner && foreignOwner !== entry.bookId);
      if (!collides && diskItem) {
        collides =
          !diskItem.isDirectory() ||
          diskItem.isSymbolicLink() ||
          !(await isReclaimableHalfBakedBookFolder(
            join(targetRoot, diskItem.name)
          ));
      }
      if (collides) {
        const title = workById.get(entry.bookId)?.title ?? entry.folderName;
        entry.folderName = allocateBookFolderName(
          title,
          entry.bookId,
          occupiedNames,
          limit
        );
      }
      usedLower.add(entry.folderName.toLowerCase());
      occupiedNames.push(entry.folderName);
    }
    const seenIds = new Set(next.map((entry) => entry.bookId));
    for (const item of discovered) {
      if (seenIds.has(item.bookId)) continue;
      const work = workById.get(item.bookId);
      if (!work) continue;
      const folderName = this.pickDiscoveredFolder(
        item.bookId,
        work.title,
        discovered,
        usedLower,
        targetRoot
      );
      if (!folderName) continue;
      next.push({
        bookId: item.bookId,
        bookType: work.type,
        folderName,
        enabled: true,
        createdAt: new Date().toISOString(),
        lastSyncedAt: null
      });
      seenIds.add(item.bookId);
      usedLower.add(folderName.toLowerCase());
    }
    return next;
  }
  private async refreshBooks() {
    const { works } = ExternalListWorksResultSchema.parse(
      await this.read("list_works", {})
    );
    const names = (
      await readdir(this.root).catch((e: unknown) => {
        if (!missing(e)) throw e;
        return [] as string[];
      })
    ).filter((name) => !isIgnoredSystemEntry(name));
    const discovered = await scanManagedBookFolders(this.root);
    const usedLower = new Set(
      this.settings.mappedBooks.map((b) => b.folderName.toLowerCase())
    );
    names.push(...this.settings.mappedBooks.map((b) => b.folderName));
    const limit = this.folderNameLimit();
    this.books = works.map(({ id: bookId, type: bookType, title }) => {
      const mapped = this.settings.mappedBooks.find((b) => b.bookId === bookId);
      const reused = mapped
        ? undefined
        : this.pickDiscoveredFolder(bookId, title, discovered, usedLower);
      const suggestedFolderName =
        mapped?.folderName ??
        reused ??
        allocateBookFolderName(title, bookId, names, limit);
      usedLower.add(suggestedFolderName.toLowerCase());
      names.push(suggestedFolderName);
      return {
        bookId,
        bookType,
        title,
        suggestedFolderName,
        alreadyMapped: !!mapped
      };
    });
    this.trashCount = await this.options.external.trashCount();
  }
  private book(entry: MappedBookEntry): Book {
    return {
      bookId: entry.bookId,
      bookType: entry.bookType,
      folderName: entry.folderName,
      title:
        this.books.find((b) => b.bookId === entry.bookId)?.title ??
        entry.folderName
    };
  }
  private snapshot(): VirtualDirectoryOverview {
    const { enabled, includeGlobalLibrary, mappedBooks } = this.settings;
    return {
      enabled,
      rootPath: this.root,
      defaultRootPath: this.resolvedDefaultRootPath,
      includeGlobalLibrary,
      trashCount: this.trashCount,
      activities: [...this.activities],
      availableBooks: this.books,
      mappedBooks: mappedBooks.map((entry) => {
        const { bookId } = entry;
        const session = this.sessions.get(bookId);
        const conflicts = session ? [...session.engine.state.conflicts] : [],
          conflict = conflicts[0] ?? null,
          circuitBreaker = session?.engine.state.alert ?? null,
          error = this.errors.get(bookId);
        return {
          ...this.book(entry),
          enabled: entry.enabled,
          lastSyncedAt: entry.lastSyncedAt,
          fullPath: join(this.root, entry.folderName),
          conflict,
          conflicts,
          circuitBreaker,
          error,
          status:
            !enabled || !entry.enabled
              ? "paused"
              : error
                ? "error"
                : conflicts.length || circuitBreaker
                  ? "warning"
                  : "syncing"
        };
      })
    };
  }
  private notify() {
    const snapshot = this.snapshot();
    this.options.publish(snapshot);
    return snapshot;
  }
  private activity(
    book: Book,
    message: string,
    result: string,
    tone: VirtualDirectoryActivityItem["tone"]
  ) {
    this.activities.unshift({
      id: randomUUID(),
      time: new Date().toISOString(),
      bookId: book.bookId,
      bookLabel: book.title,
      message,
      result,
      tone
    });
    this.activities.splice(50);
  }
  private async attach(entry: MappedBookEntry) {
    const book = this.book(entry),
      id = book.bookId;
    const engine = new SyncEngine(
      book,
      this.root,
      this.options.userDataPath,
      (tool, args) =>
        this.options.external.callVirtualDirectoryTool(tool, args, id, "fs"),
      this.hub,
      this.reconcile,
      (msg, result, tone) => this.activity(book, msg, result, tone)
    );
    await engine.init();
    if (this.stopped) {
      engine.stop();
      throw Error("bridge.app_offline");
    }
    const bridge = new FileQueueBridge(
      engine.folder,
      book,
      () => ({
        includeGlobalLibrary: this.settings.includeGlobalLibrary,
        appVersion: this.options.appVersion,
        activeRunOnThisBook: this.options.activeRun(id)
      }),
      (tool, args) =>
        this.sequence(async () => {
          if (
            this.stopped ||
            this.sessions.get(id)?.engine !== engine ||
            engine.state.alert
          )
            throw Error("bridge.app_offline");
          const result = await this.options.external.callVirtualDirectoryTool(
            tool,
            args,
            id
          );
          this.activity(book, tool, "ok", "ok");
          let syncFlushed = true;
          if (!findExternalControlTool(tool)?.annotations.readOnlyHint) {
            // The mutation is already committed. Keep its result even when
            // projecting the new contents to disk needs another sync.
            try {
              await this.refreshBooks();
              await this.flush();
              syncFlushed = !engine.state.alert && !this.errors.has(id);
            } catch (error) {
              syncFlushed = false;
              this.activity(book, tool, String(error), "warn");
            }
          } else this.notify();
          const virtualPath = syncFlushed
            ? mappedResultPath(engine, tool, args, result)
            : undefined;
          if (directoryLibraryTools.has(tool) && !virtualPath)
            syncFlushed = false;
          return { result, virtualPath, syncFlushed };
        }),
      engine.stateDir
    );
    this.sessions.set(id, { engine, bridge, running: false });
  }
  private async detach(id: string) {
    const session = this.sessions.get(id);
    this.sessions.delete(id);
    this.errors.delete(id);
    if (session) {
      session.engine.stop();
      await session.bridge.stop();
    }
  }
  private async deactivate() {
    this.ready = false;
    clearInterval(this.timer);
    clearTimeout(this.scheduled);
    clearTimeout(this.maxWaitScheduled);
    this.scheduled = undefined;
    this.maxWaitScheduled = undefined;
    await Promise.all([...this.sessions.keys()].map((id) => this.detach(id)));
    this.errors.clear();
    this.hub.clear();
  }
  private async activate(preloadedLimits?: DirectoryLimits) {
    const limits = preloadedLimits ?? (await this.options.limits());
    await validateVirtualDirectoryRoot(this.root, limits, { mode: "activate" });
    await ensureRoot(this.root, limits.home);
    if (this.stopped) return;
    this.ready = true;
    clearInterval(this.timer);
    this.timer = setInterval(this.reconcile, 60000);
    await this.refreshBooks();
    await this.flush();
  }
  private async flush() {
    if (!this.ready || this.stopped || !this.settings.enabled) return;
    const changedKeys = new Set<string>();
    this.hub.clear();
    const active = this.settings.mappedBooks.filter((e) => e.enabled);
    const cache = new Map<string, Promise<unknown>>();
    const read: Tool = (name, args) => {
      const key = JSON.stringify([name, args]);
      if (!cache.has(key)) cache.set(key, this.read(name, args));
      return cache.get(key)!;
    };
    const project = (book: Book) =>
      projectBook(
        book,
        read,
        this.settings.includeGlobalLibrary,
        this.options.presetsEnabled(),
        this.root,
        this.options.loadImages
      );
    let dirty = false;
    for (const entry of active) {
      const id = entry.bookId;
      this.errors.delete(id);
      try {
        if (!this.sessions.has(id)) await this.attach(entry);
        const { engine } = this.sessions.get(id)!;
        engine.book.title = this.book(entry).title;
        if (engine.state.alert) continue;
        if (await engine.inspect(await project(engine.book), changedKeys))
          dirty = true;
      } catch (e) {
        this.errors.set(id, String(e));
      }
    }
    if (dirty) {
      cache.clear();
      this.trashCount = await this.options.external.trashCount();
    }
    for (const { engine } of this.sessions.values()) {
      if (this.errors.has(engine.book.bookId) || engine.state.alert) continue;
      try {
        await engine.apply(dirty ? await project(engine.book) : engine.files);
      } catch (e) {
        this.errors.set(engine.book.bookId, String(e));
      }
    }
    if (this.stopped) return;
    for (const key of this.hub.keys()) await this.hub.broadcast(key);
    const dir = join(this.options.userDataPath, "virtual-directory");
    await writeJsonAtomic(
      join(dir, "shared-asset-index.json"),
      this.hub.index()
    );
    for (const entry of active) {
      const session = this.sessions.get(entry.bookId);
      if (!session || this.stopped) continue;
      const { engine, bridge } = session;
      if (engine.state.alert || this.errors.has(entry.bookId)) {
        if (session.running || engine.state.alert) {
          await bridge.stop();
          session.running = false;
        }
        continue;
      }
      await engine.finish();
      if (this.stopped) return;
      if (!session.running) {
        await bridge.start();
        session.running = true;
        this.activity(engine.book, "sync", "ok", "ok");
      } else await bridge.status();
      entry.lastSyncedAt = new Date().toISOString();
    }
    await this.store.save(this.settings);
    this.notify();
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.scheduled);
    clearTimeout(this.maxWaitScheduled);
    await this.deactivate();
  }
  private mapped(command: VirtualDirectoryCommand) {
    const id = "bookId" in command.payload ? command.payload.bookId : "";
    const entry = this.settings.mappedBooks.find((b) => b.bookId === id);
    if (id && !entry) throw Error("Book is not mapped");
    return { id, entry };
  }
  // Read-only: a slow sync must not hold the user's open or preview click.
  private async view(command: ViewCommand) {
    const { entry } = this.mapped(command);
    if (!this.settings.enabled || !this.ready)
      throw Error("Choose a valid Gemini APP book folder.");
    if (command.type === "virtualDirectory.openRootFolder") return this.root;
    if (command.type === "virtualDirectory.openBookFolder")
      return join(this.root, entry!.folderName);
    const book = this.book(entry!);
    return previewBookTree(
      book,
      new BookFolder(join(this.root, book.folderName)),
      await projectBook(
        book,
        this.read,
        this.settings.includeGlobalLibrary,
        this.options.presetsEnabled(),
        this.root,
        this.options.loadImages
      )
    );
  }
  run(command: VirtualDirectoryCommand) {
    if (this.started && isViewCommand(command)) return this.view(command);
    return this.sequence(async () => {
      await this.load();
      if (isViewCommand(command)) return this.view(command);
      const { type, payload } = command;
      const { id, entry } = this.mapped(command);
      if (type === "virtualDirectory.overview") {
        if (!this.settings.enabled || this.settings.rootPath !== null) {
          await this.resolveDefaultRoot(undefined, "select");
        }
        if (this.ready && this.settings.enabled) await this.refreshBooks();
        return this.snapshot();
      }
      if (
        type === "virtualDirectory.setEnabled" ||
        type === "virtualDirectory.setRootPath" ||
        type === "virtualDirectory.resetRootPath"
      ) {
        const limits = await this.options.limits();
        const rootPath =
          type === "virtualDirectory.setRootPath"
            ? payload.rootPath
            : type === "virtualDirectory.resetRootPath"
              ? null
              : this.settings.rootPath;
        const enabled =
          type === "virtualDirectory.setEnabled"
            ? payload.enabled
            : this.settings.enabled;
        if (
          type === "virtualDirectory.resetRootPath" ||
          type === "virtualDirectory.setRootPath" ||
          (type === "virtualDirectory.setEnabled" &&
            enabled &&
            !this.settings.enabled &&
            rootPath === null)
        ) {
          await this.resolveDefaultRoot(limits, "select");
        }
        const targetRoot = rootPath ?? this.resolvedDefaultRootPath;
        const mode =
          type === "virtualDirectory.setEnabled" ? "activate" : "select";
        if (enabled || type !== "virtualDirectory.setEnabled")
          await validateVirtualDirectoryRoot(targetRoot, limits, { mode });
        const mappedBooks =
          type === "virtualDirectory.setEnabled"
            ? this.settings.mappedBooks
            : await this.reconcileMappedBooksForRoot(
                targetRoot,
                this.settings.mappedBooks
              );
        await this.deactivate();
        this.settings = { ...this.settings, enabled, rootPath, mappedBooks };
        await this.store.save(this.settings);
        if (enabled) await this.activate(limits);
        return this.notify();
      }
      if (!this.settings.enabled || !this.ready)
        throw Error("Choose a valid Gemini APP book folder.");
      switch (type) {
        case "virtualDirectory.addBooks": {
          await this.refreshBooks();
          const additions = [...new Set(payload.bookIds)].map((bookId) => {
            const book = this.books.find((b) => b.bookId === bookId);
            if (!book || book.alreadyMapped)
              throw Error("Unknown or mapped book.");
            return {
              bookId,
              bookType: book.bookType,
              folderName: book.suggestedFolderName,
              enabled: true,
              createdAt: new Date().toISOString(),
              lastSyncedAt: null
            };
          });
          this.settings.mappedBooks.push(...additions);
          break;
        }
        case "virtualDirectory.setBookEnabled":
          entry!.enabled = payload.enabled;
          if (!entry!.enabled) await this.detach(id);
          break;
        case "virtualDirectory.removeBook":
          await this.detach(id);
          this.settings.mappedBooks = this.settings.mappedBooks.filter(
            (b) => b.bookId !== id
          );
          break;
        case "virtualDirectory.setIncludeGlobalLibrary":
          this.settings.includeGlobalLibrary = payload.enabled;
          break;
        case "virtualDirectory.resolveConflict":
          if (!this.sessions.has(id)) throw Error("Book is paused");
          await this.sessions
            .get(id)!
            .engine.resolve(payload.conflictId, payload.resolution);
          break;
        case "virtualDirectory.resolveConflicts":
          if (!this.sessions.has(id)) throw Error("Book is paused");
          await this.sessions
            .get(id)!
            .engine.resolveMany(payload.resolution, payload.conflictIds);
          break;
        case "virtualDirectory.resumeBookSync": {
          const session = this.sessions.get(id);
          if (session) session.engine.state.alert = null;
          break;
        }
        case "virtualDirectory.syncBook":
          if (!entry!.enabled) throw Error("Book is paused");
          break;
        default:
          throw Error("Unsupported command");
      }
      await this.store.save(this.settings);
      await this.refreshBooks();
      await this.flush();
      if (type === "virtualDirectory.syncBook") {
        if (this.errors.has(id)) throw Error(this.errors.get(id));
        this.activity(this.book(entry!), "sync", "ok", "ok");
        return this.notify();
      }
      return this.snapshot();
    });
  }
}

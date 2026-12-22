import { watch, type FSWatcher } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { statPath, type BookFolder } from "./path-guard";
import { sha } from "./projection";
export function ignored(path: string) {
  return (
    /^(?:tasks|conflicts|\.deepwrite|tools)(?:\/|$)/u.test(path) ||
    /(?:^|\/)(?:\.dw-tmp-.*|\.DS_Store|Thumbs\.db|.*\.swp|~\$.*)$/u.test(path)
  );
}
export interface WatcherTimingOptions {
  debounceMs?: number;
  maxWaitMs?: number;
}
export class BookContentWatcher {
  readonly echoSuppressMap = new Map<string, { until: number; hash: string }>();
  private directories = new Set<string>();
  private watchers = new Map<string, FSWatcher>();
  private dirtyPaths = new Set<string>();
  private batchTimer: NodeJS.Timeout | undefined;
  private maxWaitTimer: NodeJS.Timeout | undefined;
  private fallback: NodeJS.Timeout | undefined;
  private stamps = new Map<string, string>();
  private managed = new Set<string>();
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  constructor(
    private folder: BookFolder,
    private changed: () => void,
    options: WatcherTimingOptions = {}
  ) {
    this.debounceMs = options.debounceMs ?? 350;
    this.maxWaitMs = options.maxWaitMs ?? 1500;
  }
  mark(path: string, text: string) {
    this.echoSuppressMap.set(path, {
      until: Date.now() + 2000,
      hash: sha(text)
    });
  }
  echo(path: string, text: string | null, baseline: string) {
    if (ignored(path)) return true;
    const own = this.echoSuppressMap.get(path);
    if (own && own.until < Date.now()) this.echoSuppressMap.delete(path);
    return (
      text !== null &&
      (sha(text) === baseline ||
        this.echoSuppressMap.get(path)?.hash === sha(text))
    );
  }
  private async flushBatch() {
    clearTimeout(this.batchTimer);
    clearTimeout(this.maxWaitTimer);
    this.batchTimer = undefined;
    this.maxWaitTimer = undefined;
    const paths = [...this.dirtyPaths];
    this.dirtyPaths.clear();
    if (!paths.length) return;
    let shouldNotify = false;
    for (const path of paths) {
      try {
        const text = await this.folder.read(path);
        if (!this.echo(path, text, "")) {
          shouldNotify = true;
          break;
        }
      } catch {
        shouldNotify = true;
        break;
      }
    }
    if (shouldNotify) this.changed();
  }
  schedule(path: string) {
    if (ignored(path) || !this.managed.has(path)) return;
    this.dirtyPaths.add(path);
    clearTimeout(this.batchTimer);
    this.batchTimer = setTimeout(() => {
      void this.flushBatch();
    }, this.debounceMs);
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        void this.flushBatch();
      }, this.maxWaitMs);
    }
  }
  private usePolling() {
    if (this.fallback) return;
    this.fallback = setInterval(
      () => void this.scan().catch(console.warn),
      2500
    );
  }
  private async scan() {
    for (const path of this.managed) {
      const info = await statPath(await this.folder.checked(path));
      const stamp = info?.mtimeMs + "-" + info?.size;
      if (stamp !== this.stamps.get(path)) this.schedule(path);
      this.stamps.set(path, stamp);
    }
  }
  async update(paths: string[]) {
    this.managed = new Set(paths.filter((p) => !ignored(p)));
    const directories = new Set<string>(["."]);
    for (const path of this.managed) {
      for (let dir = dirname(path); dir !== "."; dir = dirname(dir))
        directories.add(dir);
    }
    this.directories = directories;
    const recursive =
      process.platform === "win32" || process.platform === "darwin";
    const watched = recursive ? new Set(["."]) : directories;
    for (const [dir, w] of this.watchers)
      if (!watched.has(dir)) {
        w.close();
        this.watchers.delete(dir);
      }
    for (const dir of watched) {
      if (this.watchers.has(dir) || this.fallback) continue;
      try {
        const full =
          dir === "." ? this.folder.path : await this.folder.checked(dir);
        const watcher = watch(full, { recursive }, (event, name) => {
          if (!name) return this.changed();
          const path = relative(this.folder.path, join(full, name))
            .split(sep)
            .join("/")
            .normalize("NFC");
          if (event === "rename" && this.directories.has(path)) {
            this.watchers.get(path)?.close();
            this.watchers.delete(path);
            this.changed();
          }
          this.schedule(path);
        });
        watcher.on("error", () => this.usePolling());
        this.watchers.set(dir, watcher);
      } catch {
        this.usePolling();
      }
    }
  }
  stop() {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    clearTimeout(this.batchTimer);
    clearTimeout(this.maxWaitTimer);
    this.batchTimer = undefined;
    this.maxWaitTimer = undefined;
    this.dirtyPaths.clear();
    clearInterval(this.fallback);
  }
}

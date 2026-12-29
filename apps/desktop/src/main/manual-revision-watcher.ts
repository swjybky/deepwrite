import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_EXPERIENCE_FILE_NAME,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts";

const MAX_WATCHED_BOOKS = 8;
const DEBOUNCE_MS = 200;
const RECORD_FILE_RE = /^mr_[A-Za-z0-9_-]{4,80}\.md$/u;

interface WatchedBook {
  key: string;
  bookId: string;
  bookDir: string;
  rootWatcher?: FSWatcher | undefined;
  revisionsWatcher?: FSWatcher | undefined;
  attachingRevisions?: Promise<void> | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

function isRelevantRevisionFile(filename: string | null | undefined): boolean {
  if (!filename) return true;
  if (filename.startsWith(".tmp-")) return false;
  return (
    filename === MANUAL_REVISION_EXPERIENCE_FILE_NAME ||
    RECORD_FILE_RE.test(filename)
  );
}

/**
 * Watches recently accessed book `manual-revisions/` folders so out-of-band
 * edits on disk trigger a real-time refresh in the open renderer window.
 */
export function createManualRevisionWatcher(options: {
  resolveProjectDir(
    workspace: ManualRevisionWorkspace,
    bookId: string
  ): Promise<string | null>;
  onChanged(bookId: string): void;
  fs?: {
    watch?: typeof watch;
    stat?: typeof stat;
  };
}) {
  const watchFn = options.fs?.watch ?? watch;
  const statFn = options.fs?.stat ?? stat;
  const watched = new Map<string, WatchedBook>();
  const pending = new Set<string>();
  let closed = false;

  function disposeEntry(entry: WatchedBook): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.attachingRevisions = undefined;
    entry.rootWatcher?.close();
    entry.revisionsWatcher?.close();
    entry.rootWatcher = undefined;
    entry.revisionsWatcher = undefined;
  }

  function scheduleNotify(entry: WatchedBook): void {
    if (closed) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (!closed) options.onChanged(entry.bookId);
    }, DEBOUNCE_MS);
    entry.timer.unref();
  }

  function attachRevisionsWatcher(entry: WatchedBook): Promise<void> {
    if (closed || entry.revisionsWatcher || watched.get(entry.key) !== entry) {
      return Promise.resolve();
    }
    if (entry.attachingRevisions) return entry.attachingRevisions;
    const revDir = join(entry.bookDir, MANUAL_REVISION_DIRECTORY_NAME);
    const task = statFn(revDir)
      .then((info) => info.isDirectory())
      .catch(() => false)
      .then((exists) => {
        if (
          !exists ||
          closed ||
          entry.revisionsWatcher ||
          watched.get(entry.key) !== entry
        ) {
          return;
        }
        try {
          const watcher = watchFn(revDir, (_eventType, filename) => {
            if (isRelevantRevisionFile(filename?.toString())) {
              scheduleNotify(entry);
            }
          });
          if (
            closed ||
            entry.revisionsWatcher ||
            watched.get(entry.key) !== entry
          ) {
            watcher.close();
            return;
          }
          watcher.on("error", () => {
            watcher.close();
            if (entry.revisionsWatcher === watcher) {
              entry.revisionsWatcher = undefined;
            }
          });
          entry.revisionsWatcher = watcher;
        } catch {
          // Ignore OS watcher limits or transiently missing directories.
        }
      })
      .finally(() => {
        if (entry.attachingRevisions === task) {
          entry.attachingRevisions = undefined;
        }
      });
    entry.attachingRevisions = task;
    return task;
  }

  function evictOverflow(): void {
    while (watched.size > MAX_WATCHED_BOOKS) {
      const oldestKey = watched.keys().next().value;
      if (!oldestKey) break;
      const oldest = watched.get(oldestKey);
      watched.delete(oldestKey);
      if (oldest) disposeEntry(oldest);
    }
  }

  return {
    watchBook(workspace: ManualRevisionWorkspace, bookId: string): void {
      if (closed) return;
      const key = `${workspace}:${bookId}`;
      const existing = watched.get(key);
      if (existing) {
        // Refresh LRU position and ensure subdir watcher is attached if dir appeared.
        watched.delete(key);
        watched.set(key, existing);
        if (!existing.revisionsWatcher) {
          void attachRevisionsWatcher(existing);
        }
        return;
      }
      if (pending.has(key)) return;
      pending.add(key);
      void options
        .resolveProjectDir(workspace, bookId)
        .then(async (bookDir) => {
          if (closed || !bookDir || watched.has(key)) return;
          const entry: WatchedBook = { key, bookId, bookDir };
          try {
            const rootWatcher = watchFn(bookDir, (_eventType, filename) => {
              const name = filename?.toString();
              if (!name || name === MANUAL_REVISION_DIRECTORY_NAME) {
                if (!entry.revisionsWatcher) {
                  void attachRevisionsWatcher(entry);
                }
                scheduleNotify(entry);
              }
            });
            if (closed || watched.has(key)) {
              rootWatcher.close();
              return;
            }
            rootWatcher.on("error", () => {
              rootWatcher.close();
              if (entry.rootWatcher === rootWatcher) {
                entry.rootWatcher = undefined;
              }
            });
            entry.rootWatcher = rootWatcher;
          } catch {
            // Root watcher optional if OS rejects it.
          }
          watched.set(key, entry);
          evictOverflow();
          if (watched.get(key) !== entry) {
            disposeEntry(entry);
            return;
          }
          await attachRevisionsWatcher(entry);
        })
        .catch(() => undefined)
        .finally(() => {
          pending.delete(key);
        });
    },

    closeAll(): void {
      closed = true;
      for (const entry of watched.values()) disposeEntry(entry);
      watched.clear();
      pending.clear();
    }
  };
}

export type ManualRevisionWatcher = ReturnType<
  typeof createManualRevisionWatcher
>;

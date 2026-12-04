import type {
  LongFileId,
  LongWorkspaceFileReference,
  LongWriteDocumentResult,
  MysteryBookSummary,
  MysteryDocumentTarget
} from "@deepwrite/contracts";
import { mysteryDocumentTargetKey } from "@deepwrite/contracts/renderer";

export interface LongLiveSyncEvent {
  type: "live";
  key: string;
  senderId: string;
  bookId: string;
  fileId: LongFileId;
  content: string;
}

export interface LongSavedSyncEvent {
  type: "saved";
  key: string;
  senderId: string;
  bookId: string;
  fileId: LongFileId;
  content: string;
  result?: LongWriteDocumentResult | undefined;
}

export interface LongLoadedSyncEvent {
  type: "loaded";
  key: string;
  senderId: string;
  bookId: string;
  fileId: LongFileId;
  content: string;
  savedContent: string;
  file?: LongWorkspaceFileReference | undefined;
}

export type LongDocumentSyncEvent =
  LongLiveSyncEvent | LongSavedSyncEvent | LongLoadedSyncEvent;

export interface LongSyncSnapshot {
  bookId: string;
  fileId: LongFileId;
  content: string;
  savedContent: string;
  file?: LongWorkspaceFileReference | undefined;
  loaded: boolean;
}

export interface MysteryLiveSyncEvent {
  type: "live";
  key: string;
  senderId: string;
  bookId: string;
  target: MysteryDocumentTarget;
  content: string;
}

export interface MysterySavedSyncEvent {
  type: "saved";
  key: string;
  senderId: string;
  bookId: string;
  target: MysteryDocumentTarget;
  content: string;
  revision: string;
  summary?: MysteryBookSummary | undefined;
}

export interface MysteryLoadedSyncEvent {
  type: "loaded";
  key: string;
  senderId: string;
  bookId: string;
  target: MysteryDocumentTarget;
  content: string;
  savedContent: string;
  revision: string;
}

export type MysteryDocumentSyncEvent =
  MysteryLiveSyncEvent | MysterySavedSyncEvent | MysteryLoadedSyncEvent;

export interface MysterySyncSnapshot {
  bookId: string;
  target: MysteryDocumentTarget;
  content: string;
  savedContent: string;
  revision: string;
  loaded: boolean;
}

interface SubscriptionEntry<Event> {
  senderId: string;
  listener: (event: Event) => void;
}

function createKeyedWriteQueue() {
  const chains = new Map<string, Promise<unknown>>();
  return function enqueue<Result>(
    key: string,
    task: () => Promise<Result>
  ): Promise<Result> {
    const previous = chains.get(key);
    let run: Promise<Result>;
    if (previous) {
      run = previous.catch(() => undefined).then(task);
    } else {
      try {
        run = Promise.resolve(task());
      } catch (error) {
        run = Promise.reject(error);
      }
    }
    const settled = run.then(
      () => undefined,
      () => undefined
    );
    chains.set(key, settled);
    void settled.finally(() => {
      if (chains.get(key) === settled) {
        chains.delete(key);
      }
    });
    return run;
  };
}

export function longSyncKey(bookId: string, fileId: string): string {
  return `${bookId}\0${fileId}`;
}

export function mysterySyncKey(
  bookId: string,
  target: MysteryDocumentTarget
): string {
  return `${bookId}\0${mysteryDocumentTargetKey(target)}`;
}

export function createFloatingDocumentSync() {
  const serializeLong = createKeyedWriteQueue();
  const serializeMystery = createKeyedWriteQueue();

  const longSnapshots = new Map<string, LongSyncSnapshot>();
  const longSubscribers = new Map<
    string,
    Set<SubscriptionEntry<LongDocumentSyncEvent>>
  >();

  const mysterySnapshots = new Map<string, MysterySyncSnapshot>();
  const mysterySubscribers = new Map<
    string,
    Set<SubscriptionEntry<MysteryDocumentSyncEvent>>
  >();

  function subscribeLong(
    key: string,
    senderId: string,
    listener: (event: LongDocumentSyncEvent) => void
  ): () => void {
    let entries = longSubscribers.get(key);
    if (!entries) {
      entries = new Set();
      longSubscribers.set(key, entries);
    }
    const entry: SubscriptionEntry<LongDocumentSyncEvent> = {
      senderId,
      listener
    };
    entries.add(entry);
    return () => {
      const current = longSubscribers.get(key);
      if (!current) return;
      current.delete(entry);
      if (current.size === 0) {
        longSubscribers.delete(key);
        longSnapshots.delete(key);
      }
    };
  }

  function hasOtherLongSubscribers(key: string, senderId: string): boolean {
    const entries = longSubscribers.get(key);
    if (!entries) return false;
    for (const entry of entries) {
      if (entry.senderId !== senderId) return true;
    }
    return false;
  }

  function notifyLong(event: LongDocumentSyncEvent): void {
    const entries = longSubscribers.get(event.key);
    if (!entries) return;
    for (const entry of [...entries]) {
      if (entry.senderId !== event.senderId) {
        entry.listener(event);
      }
    }
  }

  function publishLongLoaded(event: Omit<LongLoadedSyncEvent, "type">): void {
    const hasSubscribers = (longSubscribers.get(event.key)?.size ?? 0) > 0;
    if (hasSubscribers) {
      longSnapshots.set(event.key, {
        bookId: event.bookId,
        fileId: event.fileId,
        content: event.content,
        savedContent: event.savedContent,
        ...(event.file ? { file: event.file } : {}),
        loaded: true
      });
    }
    notifyLong({ type: "loaded", ...event });
  }

  function publishLongLive(event: Omit<LongLiveSyncEvent, "type">): void {
    const existing = longSnapshots.get(event.key);
    if (existing || (longSubscribers.get(event.key)?.size ?? 0) > 0) {
      longSnapshots.set(event.key, {
        bookId: event.bookId,
        fileId: event.fileId,
        content: event.content,
        savedContent: existing?.savedContent ?? event.content,
        ...(existing?.file ? { file: existing.file } : {}),
        loaded: true
      });
    }
    notifyLong({ type: "live", ...event });
  }

  function publishLongSaved(event: Omit<LongSavedSyncEvent, "type">): void {
    const existing = longSnapshots.get(event.key);
    if (existing || (longSubscribers.get(event.key)?.size ?? 0) > 0) {
      const nextFile = event.result?.file ?? existing?.file;
      longSnapshots.set(event.key, {
        bookId: event.bookId,
        fileId: event.fileId,
        content: existing?.content ?? event.content,
        savedContent: event.content,
        ...(nextFile ? { file: nextFile } : {}),
        loaded: true
      });
    }
    notifyLong({ type: "saved", ...event });
  }

  function getLongSnapshot(key: string): LongSyncSnapshot | undefined {
    return longSnapshots.get(key);
  }

  function subscribeMystery(
    key: string,
    senderId: string,
    listener: (event: MysteryDocumentSyncEvent) => void
  ): () => void {
    let entries = mysterySubscribers.get(key);
    if (!entries) {
      entries = new Set();
      mysterySubscribers.set(key, entries);
    }
    const entry: SubscriptionEntry<MysteryDocumentSyncEvent> = {
      senderId,
      listener
    };
    entries.add(entry);
    return () => {
      const current = mysterySubscribers.get(key);
      if (!current) return;
      current.delete(entry);
      if (current.size === 0) {
        mysterySubscribers.delete(key);
        mysterySnapshots.delete(key);
      }
    };
  }

  function hasOtherMysterySubscribers(key: string, senderId: string): boolean {
    const entries = mysterySubscribers.get(key);
    if (!entries) return false;
    for (const entry of entries) {
      if (entry.senderId !== senderId) return true;
    }
    return false;
  }

  function notifyMystery(event: MysteryDocumentSyncEvent): void {
    const entries = mysterySubscribers.get(event.key);
    if (!entries) return;
    for (const entry of [...entries]) {
      if (entry.senderId !== event.senderId) {
        entry.listener(event);
      }
    }
  }

  function publishMysteryLoaded(
    event: Omit<MysteryLoadedSyncEvent, "type">
  ): void {
    if ((mysterySubscribers.get(event.key)?.size ?? 0) > 0) {
      mysterySnapshots.set(event.key, {
        bookId: event.bookId,
        target: { ...event.target },
        content: event.content,
        savedContent: event.savedContent,
        revision: event.revision,
        loaded: true
      });
    }
    notifyMystery({ type: "loaded", ...event });
  }

  function publishMysteryLive(event: Omit<MysteryLiveSyncEvent, "type">): void {
    const existing = mysterySnapshots.get(event.key);
    if (existing || (mysterySubscribers.get(event.key)?.size ?? 0) > 0) {
      mysterySnapshots.set(event.key, {
        bookId: event.bookId,
        target: { ...event.target },
        content: event.content,
        savedContent: existing?.savedContent ?? event.content,
        revision: existing?.revision ?? "",
        loaded: true
      });
    }
    notifyMystery({ type: "live", ...event });
  }

  function publishMysterySaved(
    event: Omit<MysterySavedSyncEvent, "type">
  ): void {
    const existing = mysterySnapshots.get(event.key);
    if (existing || (mysterySubscribers.get(event.key)?.size ?? 0) > 0) {
      mysterySnapshots.set(event.key, {
        bookId: event.bookId,
        target: { ...event.target },
        content: existing?.content ?? event.content,
        savedContent: event.content,
        revision: event.revision,
        loaded: true
      });
    }
    notifyMystery({ type: "saved", ...event });
  }

  function getMysterySnapshot(key: string): MysterySyncSnapshot | undefined {
    return mysterySnapshots.get(key);
  }

  return {
    serializeLongWrite: serializeLong,
    subscribeLong,
    hasOtherLongSubscribers,
    publishLongLoaded,
    publishLongLive,
    publishLongSaved,
    getLongSnapshot,
    serializeMysteryWrite: serializeMystery,
    subscribeMystery,
    hasOtherMysterySubscribers,
    publishMysteryLoaded,
    publishMysteryLive,
    publishMysterySaved,
    getMysterySnapshot
  };
}

export type FloatingDocumentSync = ReturnType<
  typeof createFloatingDocumentSync
>;

export const floatingDocumentSync = createFloatingDocumentSync();

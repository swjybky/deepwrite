import {
  AgentTeamProfileSaveInputSchema,
  DwPresetSchema,
  type VirtualDirectoryConflict
} from "@deepwrite/contracts";
import { randomUUID } from "node:crypto";
import { parseDwPresetText } from "../../utilities/dw-preset/store";
import { skillSourceContent } from "../../utilities/antigravity-writeback";
import { WINDOW_MS } from "./deletion-guard";
import { BookFolder } from "./path-guard";
import { sha, type ProjectionFile, type Tool } from "./projection";
export type SharedAssetKey =
  | `skill:${string}:${string}`
  | `material:${string}:${string}`
  | `preset:${string}`
  | `team:${string}`;
export type Subscriber = {
  bookId: string;
  folder: BookFolder;
  file: ProjectionFile;
  syncedSha256: string;
  write: (file: ProjectionFile) => Promise<void>;
  conflict: (c: VirtualDirectoryConflict) => void;
};
export async function preserve(
  folder: BookFolder,
  path: string,
  text: string,
  kind: "conflict" | "invalid"
) {
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/gu, "")
    .replace("T", "-");
  const stem = "conflicts/" + path + "." + kind + "-" + stamp;
  const ext = path.endsWith(".json") ? ".json" : ".md";
  let copy = stem + ext;
  while ((await folder.read(copy)) !== null)
    copy = stem + "-" + randomUUID().slice(0, 8) + ext;
  await folder.write(copy, text);
  return copy;
}
export async function recordConflict(
  sub: Subscriber,
  localText: string,
  otherBookTitle?: string
) {
  const { file, bookId, folder } = sub;
  const conflictCopyRelPath = await preserve(
    folder,
    file.path,
    localText,
    "conflict"
  );
  sub.conflict({
    id: randomUUID(),
    bookId,
    relPath: file.path,
    conflictCopyRelPath,
    localText,
    truthText: file.text,
    truthRevision: file.revision,
    assetKey: file.assetKey,
    otherBookTitle,
    detectedAt: new Date().toISOString()
  });
  await folder.notice("Concurrent edit preserved", {
    path: file.path,
    conflictCopyRelPath
  });
}
export function writeBack(call: Tool, file: ProjectionFile, text: string) {
  const { target, revision: baseRevision } = file;
  if (!target || !baseRevision) throw Error("Read-only projection");
  switch (target.kind) {
    case "context":
      return call("update_work_context", { content: text, baseRevision });
    case "document":
      return call("write_document", {
        documentId: target.documentId,
        content: text,
        baseRevision
      });
    case "skill":
    case "material":
      return call("write_entry", {
        libraryId: target.libraryId,
        entryId: target.entryId,
        content:
          target.nativeSource === undefined
            ? text
            : skillSourceContent(target.nativeSource, text, file.text),
        baseRevision
      });
    case "preset": {
      const preset = DwPresetSchema.parse(parseDwPresetText(text));
      if (preset.id !== target.presetId) throw Error("Preset id cannot change");
      return call("save_preset", {
        presetId: target.presetId,
        preset,
        baseRevision
      });
    }
    case "team": {
      const input = AgentTeamProfileSaveInputSchema.parse({
        teamId: target.teamId,
        settings: JSON.parse(text)
      });
      return call("save_agent_team", { ...input, baseRevision });
    }
  }
}
export class SharedAssetSyncHub {
  private pending = new Map<
    string,
    {
      since: number;
      bookId: string;
      libraryId: string;
      restore: () => Promise<void>;
    }
  >();
  forgetDeletions(bookId: string) {
    for (const [id, p] of this.pending)
      if (p.bookId === bookId) this.pending.delete(id);
  }
  async checkDeletions(
    bookId: string,
    removed: ProjectionFile[],
    restore: () => Promise<void>,
    now = Date.now()
  ) {
    const seen = new Set<string>();
    for (const file of removed) {
      const t = file.target;
      if (t?.kind !== "material" && t?.kind !== "skill") continue;
      const id = JSON.stringify([bookId, file.path]);
      seen.add(id);
      this.pending.set(id, {
        bookId,
        libraryId: t.libraryId,
        restore,
        since: this.pending.get(id)?.since ?? now
      });
    }
    const groups = new Map<string, Map<string, () => Promise<void>>>();
    const counts = new Map<string, number>();
    for (const [id, p] of this.pending) {
      if (p.bookId === bookId && !seen.has(id)) {
        this.pending.delete(id);
        continue;
      }
      if (p.since < now - WINDOW_MS) continue;
      const group = groups.get(p.libraryId) ?? new Map();
      group.set(p.bookId, p.restore);
      groups.set(p.libraryId, group);
      counts.set(p.libraryId, (counts.get(p.libraryId) ?? 0) + 1);
    }
    for (const [id, count] of counts) {
      if (count <= 5) continue;
      const affected = groups.get(id)!;
      for (const [book, heal] of affected) {
        this.forgetDeletions(book);
        await heal();
      }
      return affected.has(bookId);
    }
    return false;
  }
  private queues = new Map<SharedAssetKey, Promise<void>>();
  private subscriptions = new Map<SharedAssetKey, Subscriber[]>();
  clear() {
    this.subscriptions.clear();
  }
  keys() {
    return this.subscriptions.keys();
  }
  subscribe(sub: Subscriber) {
    const key = sub.file.assetKey;
    if (!key) return;
    const list = this.subscriptions.get(key) ?? [];
    list.push(sub);
    this.subscriptions.set(key, list);
  }
  index() {
    return Object.fromEntries(
      [...this.subscriptions].map(([key, subs]) => [
        key,
        subs.map((s) => ({
          bookId: s.bookId,
          relPath: s.file.path,
          syncedSha256: s.syncedSha256,
          revision: s.file.revision
        }))
      ])
    );
  }
  serialize<T>(key: SharedAssetKey, work: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(key) ?? Promise.resolve()).then(work);
    const tail = result.then(
      () => {},
      () => {}
    );
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return result;
  }
  async commit(sub: Subscriber, text: string, call: Tool) {
    const save = async () => {
      try {
        await writeBack(call, sub.file, text);
        return true;
      } catch (e) {
        if (
          !["team", "preset"].includes(sub.file.target?.kind ?? "") ||
          String((e as { code?: string }).code).startsWith("external.")
        )
          throw e;
        const copy = await preserve(sub.folder, sub.file.path, text, "invalid");
        await sub.folder.notice(String(e), { path: sub.file.path, copy });
        await sub.write(sub.file);
        return false;
      }
    };
    return sub.file.assetKey ? this.serialize(sub.file.assetKey, save) : save();
  }
  async broadcast(key: SharedAssetKey, otherBookTitle?: string) {
    return this.serialize(key, async () => {
      for (const sub of this.subscriptions.get(key) ?? []) {
        const disk = await sub.folder.read(sub.file.path);
        const truth = sha(sub.file.text);
        if (
          sub.file.target &&
          disk !== null &&
          sha(disk) !== truth &&
          sha(disk) !== sub.syncedSha256
        )
          await recordConflict(sub, disk, otherBookTitle);
        if (disk === null || sha(disk) !== truth) {
          if (
            disk !== null &&
            !sub.file.target &&
            sha(disk) !== sub.syncedSha256
          )
            await sub.folder.notice("Read-only library restored", {
              path: sub.file.path
            });
          await sub.write(sub.file);
        }
        sub.syncedSha256 = truth;
      }
    });
  }
  async resolve(
    sub: Subscriber | undefined,
    conflict: VirtualDirectoryConflict,
    choice: "use-local" | "keep-truth",
    call: Tool,
    folder = sub?.folder
  ): Promise<VirtualDirectoryConflict | undefined> {
    if (!folder) throw Error("Target no longer mapped");
    const text = await folder.read(conflict.conflictCopyRelPath);
    if (text === null && choice === "use-local")
      throw Error("Conflict copy missing");
    const refresh = (localText: string): VirtualDirectoryConflict => ({
      ...conflict,
      id: randomUUID(),
      localText,
      truthText: sub?.file.text ?? conflict.truthText,
      truthRevision: sub?.file.revision,
      detectedAt: new Date().toISOString()
    });
    if (
      text !== null &&
      (text !== conflict.localText ||
        (sub &&
          (sub.file.text !== conflict.truthText ||
            sub.file.revision !== conflict.truthRevision)))
    )
      return refresh(text);
    if (choice === "use-local") {
      if (!sub) throw Error("Target no longer mapped");
      if (!(await this.commit(sub, conflict.localText, call)))
        throw Error("Invalid conflict copy");
      const latest = await folder.read(conflict.conflictCopyRelPath);
      if (latest !== null && latest !== text) return refresh(latest);
    }
    await folder.remove(conflict.conflictCopyRelPath);
    return undefined;
  }
}

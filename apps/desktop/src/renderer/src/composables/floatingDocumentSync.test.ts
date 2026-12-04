import type {
  DeepWriteApi,
  LongFileId,
  MysteryBookSummary,
  MysteryDocumentTarget
} from "@deepwrite/contracts";
import { effectScope } from "vue";
import { describe, expect, it, vi } from "vitest";
import {
  createFloatingDocumentSync,
  longSyncKey,
  mysterySyncKey
} from "./floatingDocumentSync";
import { useMysteryDocument } from "../features/mystery/useMysteryDocument";

describe("floatingDocumentSync", () => {
  it("suppresses echo to the sender while delivering live updates to peers for long and mystery docs", () => {
    const sync = createFloatingDocumentSync();
    const longFileId = "file_ch1:body" as LongFileId;
    const longKey = longSyncKey("longbook_1", longFileId);

    const longMainEvents: string[] = [];
    const longFloatEvents: string[] = [];
    const unsubLongMain = sync.subscribeLong(longKey, "main", (e) => {
      if (e.type === "live") longMainEvents.push(e.content);
    });
    const unsubLongFloat = sync.subscribeLong(longKey, "float", (e) => {
      if (e.type === "live") longFloatEvents.push(e.content);
    });

    sync.publishLongLive({
      key: longKey,
      senderId: "main",
      bookId: "longbook_1",
      fileId: longFileId,
      content: "from main"
    });
    expect(longMainEvents).toEqual([]);
    expect(longFloatEvents).toEqual(["from main"]);

    sync.publishLongLive({
      key: longKey,
      senderId: "float",
      bookId: "longbook_1",
      fileId: longFileId,
      content: "from float"
    });
    expect(longFloatEvents).toEqual(["from main"]);
    expect(longMainEvents).toEqual(["from float"]);

    unsubLongMain();
    unsubLongFloat();

    const target: MysteryDocumentTarget = {
      kind: "truth_doc",
      docId: "core_truth"
    };
    const mysteryKey = mysterySyncKey("mystery_1", target);
    const mysteryMainEvents: string[] = [];
    const mysteryFloatEvents: string[] = [];
    const unsubMysteryMain = sync.subscribeMystery(mysteryKey, "main", (e) => {
      if (e.type === "live") mysteryMainEvents.push(e.content);
    });
    const unsubMysteryFloat = sync.subscribeMystery(
      mysteryKey,
      "float",
      (e) => {
        if (e.type === "live") mysteryFloatEvents.push(e.content);
      }
    );

    sync.publishMysteryLive({
      key: mysteryKey,
      senderId: "float",
      bookId: "mystery_1",
      target,
      content: "clue updated"
    });
    expect(mysteryFloatEvents).toEqual([]);
    expect(mysteryMainEvents).toEqual(["clue updated"]);

    unsubMysteryMain();
    unsubMysteryFloat();
  });

  it("serializes concurrent writes per key in strict FIFO order without overlapping", async () => {
    const sync = createFloatingDocumentSync();
    const key = longSyncKey("longbook_1", "file_ch1:body" as LongFileId);
    const timeline: string[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = sync.serializeLongWrite(key, async () => {
      timeline.push("start:1");
      await firstGate;
      timeline.push("end:1");
      return "v1";
    });
    const second = sync.serializeLongWrite(key, async () => {
      timeline.push("start:2");
      timeline.push("end:2");
      return "v2";
    });
    const otherKey = sync.serializeLongWrite(
      longSyncKey("longbook_1", "file_ch2:body" as LongFileId),
      async () => {
        timeline.push("other");
        return "other";
      }
    );

    await otherKey;
    expect(timeline).toEqual(["start:1", "other"]);

    releaseFirst();
    expect(await first).toBe("v1");
    expect(await second).toBe("v2");
    expect(timeline).toEqual(["start:1", "other", "end:1", "start:2", "end:2"]);
  });

  it("propagates mystery revision after peer save so subsequent saves never hit revision conflicts", async () => {
    const sync = createFloatingDocumentSync();
    const scope = effectScope();
    let disk = { content: "初稿", revision: "r1" };
    const summary = { id: "mystery-book-1" } as MysteryBookSummary;
    const writeDocument = vi.fn(
      async ({
        content,
        expectedRevision
      }: {
        content: string;
        expectedRevision: string;
      }) => {
        if (expectedRevision !== disk.revision) {
          throw { code: "mystery.conflict", message: "stale revision" };
        }
        const nextRevision = `r${Number(disk.revision.slice(1)) + 1}`;
        disk = { content, revision: nextRevision };
        return { revision: nextRevision, summary };
      }
    );
    const api = {
      readDocument: vi.fn(async () => disk),
      writeDocument
    } as unknown as DeepWriteApi["mystery"];
    const onSaveError = vi.fn();
    const target: MysteryDocumentTarget = {
      kind: "truth_doc",
      docId: "core_truth"
    };
    const key = mysterySyncKey(summary.id, target);
    const floatReceived: Array<{ type: string; content: string }> = [];
    const unsubFloat = sync.subscribeMystery(key, "float-peer", (event) => {
      floatReceived.push({ type: event.type, content: event.content });
    });

    const editor = scope.run(() =>
      useMysteryDocument({
        api: () => api,
        bookId: () => summary.id,
        target: () => target,
        autoSaveEnabled: () => false,
        refreshBook: async () => {},
        onLoadError: vi.fn(),
        onSaveError,
        sync
      })
    )!;

    try {
      expect(await editor.loadDocument()).toBe(true);
      expect(sync.getMysterySnapshot(key)?.revision).toBe("r1");

      // Simulate floating window editing and saving with r1 -> r2
      sync.publishMysteryLive({
        key,
        senderId: "float-peer",
        bookId: summary.id,
        target,
        content: "浮窗改稿"
      });
      expect(editor.docContent.value).toBe("浮窗改稿");
      expect(editor.docDirty.value).toBe(true);

      await sync.serializeMysteryWrite(key, async () => {
        const res = await writeDocument({
          content: "浮窗改稿",
          expectedRevision: sync.getMysterySnapshot(key)!.revision
        });
        sync.publishMysterySaved({
          key,
          senderId: "float-peer",
          bookId: summary.id,
          target,
          content: "浮窗改稿",
          revision: res.revision,
          summary
        });
      });

      expect(editor.docDirty.value).toBe(false);
      expect(editor.savedContent.value).toBe("浮窗改稿");

      // Now main editor edits further and saves: must carry r2 (not stale r1)
      editor.handleContentUpdate("主编辑器继续改稿");
      expect(floatReceived).toContainEqual({
        type: "live",
        content: "主编辑器继续改稿"
      });
      expect(await editor.saveDocument()).toBe(true);
      expect(writeDocument).toHaveBeenLastCalledWith({
        bookId: summary.id,
        target,
        content: "主编辑器继续改稿",
        expectedRevision: "r2"
      });
      expect(disk).toEqual({ content: "主编辑器继续改稿", revision: "r3" });
      expect(onSaveError).not.toHaveBeenCalled();
    } finally {
      unsubFloat();
      scope.stop();
    }
  });
});

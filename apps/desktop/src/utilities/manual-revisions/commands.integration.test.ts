import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ipcRenderer } from "electron";
import { expect, it, vi } from "vitest";
import {
  ManualRevisionCommandEnvelopeSchema,
  type CommandEnvelope
} from "@deepwrite/contracts";
import { computeManualRevisionChanges } from "@deepwrite/shared";
import { handleManualRevisionCommands } from "../../main/ipc/manual-revision-commands";
import { manualRevisions as api } from "../../preload/manual-revisions-api";
import { FolderCatalogStore } from "../folder-catalog-store";
import { LongWorkspaceService } from "../long-workspace-service";
import { MysteryWorkspaceService } from "../mystery-store";
import { withManualRevisionCommands } from "./commands";

vi.mock("electron", () => ({ ipcRenderer: { invoke: vi.fn() } }));

it("routes preload calls through Main and Core and duplicates all three project formats", async () => {
  // The long-project registry refuses roots that are not canonical real paths.
  // tmpdir() is not one on every platform (/var → /private/var on macOS,
  // 8.3 short names like RUNNER~1 on Windows), so resolve it first.
  const root = await realpath(await mkdtemp(join(tmpdir(), "dw-manual-ipc-")));
  try {
    const options = { userDataPath: join(root, "profile") };
    const catalog = new FolderCatalogStore(options);
    const longs = new LongWorkspaceService(options);
    const mysteries = new MysteryWorkspaceService(options);
    const core = withManualRevisionCommands(
      async () => catalog,
      longs,
      () => {
        throw new Error("Unhandled command");
      },
      mysteries
    );
    const supervisor = {
      requestCommand: async (worker: string, command: CommandEnvelope) => {
        expect(worker).toBe("core");
        return core(command, () => {});
      }
    };
    vi.mocked(ipcRenderer.invoke).mockImplementation(
      async (_channel, raw: unknown) => {
        const cmd = ManualRevisionCommandEnvelopeSchema.parse(raw);
        expect(cmd.context.resourceId).toBe(
          "target" in cmd.payload
            ? cmd.payload.target.bookId
            : cmd.payload.bookId
        );
        return handleManualRevisionCommands({ supervisor }, cmd);
      }
    );
    const short = await catalog.createShortBook(
      { title: "短篇", genre: "其他" },
      root
    );
    const long = await longs.create(root, { title: "长篇", genre: "其他" });
    const mystery = await mysteries.createAtPath(root, {
      title: "剧本杀",
      genre: "硬核推理",
      boardSpec: {
        playerCount: 4,
        actCountTarget: 2,
        narrativePerson: "second"
      }
    });
    const beforeText = "初稿",
      afterText = "改稿";
    for (const doc of [
      {
        workspace: "short",
        target: {
          workspace: "catalog",
          bookId: short.resource.id,
          documentId: "worldbuilding"
        }
      },
      {
        workspace: "long",
        target: {
          workspace: "long",
          bookId: long.book.id,
          fileId: long.book.workspaceIndex.chapters[0]!.body.id
        }
      },
      {
        workspace: "mystery",
        target: {
          workspace: "mystery",
          bookId: mystery.book.id,
          targetKey: "dm_manual",
          target: { kind: "dm_manual" }
        }
      }
    ] as const) {
      const {
        workspace,
        target: { bookId }
      } = doc;
      const book = { workspace, bookId };
      const documentTitle = "正文";
      const active = await api.start({
        ...doc,
        documentTitle,
        baselineText: beforeText
      });
      expect((await api.getActive(doc)).current).toEqual(active);
      const saved = await api.save({
        ...doc,
        documentTitle,
        documentPath: [documentTitle],
        title: "手搓修改",
        overallNote: "",
        beforeText,
        afterText,
        changes: computeManualRevisionChanges(beforeText, afterText)
      });
      expect(await api.discard(doc)).toEqual({ discarded: false });
      const record = { ...book, recordId: saved.id };
      const updated = await api.updateMeta({ ...record, title: "新标题" });
      expect(await api.list(book)).toEqual([updated]);
      expect(
        (await api.read({ ...record, includeFullText: true })).afterText
      ).toBe(afterText);
      await api.writeExperience({ ...book, content: "保留短句" });
      const copyId =
        workspace === "short"
          ? (
              await catalog.duplicateProject({
                domain: "book",
                projectId: bookId
              })
            ).projectId
          : workspace === "long"
            ? (await longs.duplicateBook({ bookId })).book.id
            : (await mysteries.duplicateBook(bookId)).book.id;
      expect(await api.delete(record)).toEqual({ deleted: true });
      expect(
        (await api.readExperience({ workspace, bookId: copyId })).content
      ).toBe("保留短句");
      expect(
        await api.read({ ...record, bookId: copyId, includeFullText: true })
      ).toMatchObject({
        bookId: copyId,
        title: "新标题",
        fullTextAvailable: false,
        target: { bookId: copyId }
      });
    }
  } finally {
    vi.mocked(ipcRenderer.invoke).mockReset();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

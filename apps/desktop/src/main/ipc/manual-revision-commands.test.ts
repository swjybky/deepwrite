import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEnvelope, type CommandEnvelope } from "@deepwrite/contracts";
import {
  handleManualRevisionCommands,
  resetManualRevisionImportDirectoryForTest
} from "./manual-revision-commands";

describe("handleManualRevisionCommands", () => {
  let root: string;
  let userDataPath: string;
  let documentsPath: string;

  beforeEach(async () => {
    resetManualRevisionImportDirectoryForTest();
    root = await mkdtemp(join(tmpdir(), "dw-mr-ipc-"));
    userDataPath = join(root, "userData");
    documentsPath = join(root, "docs");
    await mkdir(userDataPath, { recursive: true });
    await mkdir(documentsPath, { recursive: true });
  });

  afterEach(async () => {
    resetManualRevisionImportDirectoryForTest();
    await rm(root, { recursive: true, force: true });
  });

  it("opens native dialog with md/markdown/txt and All Files filters and remembers the last directory", async () => {
    const customDir = join(root, "imports");
    await mkdir(customDir, { recursive: true });
    const validMd = join(customDir, "经验包.md");
    const invalidBin = join(customDir, "bad.md");
    await writeFile(validMd, "# 改稿经验\n\n少用副词\n", "utf8");
    await writeFile(invalidBin, Buffer.from([0, 1, 2, 3]));

    const showOpenDialog = vi
      .fn()
      .mockResolvedValueOnce({
        canceled: false,
        filePaths: [validMd, invalidBin]
      })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] });

    const supervisor = { requestCommand: vi.fn() };
    const cmd = () =>
      createEnvelope(
        "manualRevisions.pickShareFiles",
        {},
        {
          id: "cmd_pick"
        }
      ) as CommandEnvelope;

    const first = await handleManualRevisionCommands(
      {
        supervisor,
        dialog: { showOpenDialog },
        documentsPath,
        userDataPath
      },
      cmd()
    );

    expect(first).toEqual({
      status: "accepted",
      requestId: "cmd_pick",
      payload: {
        canceled: false,
        files: [
          { name: "经验包.md", content: "# 改稿经验\n\n少用副词\n" },
          { name: "bad.md", invalid: true }
        ]
      }
    });
    expect(showOpenDialog).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        defaultPath: documentsPath,
        properties: ["openFile", "multiSelections"],
        filters: [
          expect.objectContaining({
            extensions: ["md", "markdown", "txt"]
          }),
          expect.objectContaining({
            extensions: ["*"]
          })
        ]
      })
    );

    // Persisted directory survives in-memory reset
    const savedPref = JSON.parse(
      await readFile(
        join(userDataPath, "config", "manual-revision-import.json"),
        "utf8"
      )
    ) as { lastDirectory: string };
    expect(savedPref.lastDirectory).toBe(customDir);

    resetManualRevisionImportDirectoryForTest();
    const second = await handleManualRevisionCommands(
      {
        supervisor,
        dialog: { showOpenDialog },
        documentsPath,
        userDataPath
      },
      cmd()
    );
    expect(second).toEqual({
      status: "accepted",
      requestId: "cmd_pick",
      payload: { canceled: true, files: [] }
    });
    expect(showOpenDialog).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        defaultPath: customDir
      })
    );
  });

  it("watches book folder and broadcasts resource change on mutating commands", async () => {
    const watcher = { watchBook: vi.fn() };
    const broadcastResourceChanged = vi.fn();
    const supervisor = {
      requestCommand: vi.fn(async (_worker, command: CommandEnvelope) => ({
        status: "accepted" as const,
        requestId: command.id,
        payload: {
          deletedRecordIds: [],
          deletedRecords: 0,
          clearedExperience: true
        }
      }))
    };

    const result = await handleManualRevisionCommands(
      { supervisor, watcher, broadcastResourceChanged },
      createEnvelope(
        "manualRevisions.clear",
        { workspace: "short", bookId: "book-1", clearExperience: true },
        { id: "cmd_clear" }
      ) as CommandEnvelope
    );

    expect(result?.status).toBe("accepted");
    expect(watcher.watchBook).toHaveBeenCalledWith("short", "book-1");
    expect(broadcastResourceChanged).toHaveBeenCalledWith({
      domain: "manual_revisions",
      resourceId: "book-1"
    });
  });
});

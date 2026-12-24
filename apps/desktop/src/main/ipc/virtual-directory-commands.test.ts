import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEnvelope,
  type VirtualDirectoryCommand
} from "@deepwrite/contracts";
import { VirtualDirectoryRootError } from "../../extras/virtual-directory/path-guard";
import type { VirtualDirectoryService } from "../../extras/virtual-directory/service";

const { showOpenDialog, openPath } = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  openPath: vi.fn()
}));

vi.mock("electron", () => ({
  dialog: { showOpenDialog },
  shell: { openPath }
}));

import { handleVirtualDirectoryCommand } from "./virtual-directory-commands";

describe("handleVirtualDirectoryCommand", () => {
  beforeEach(() => {
    showOpenDialog.mockReset();
    openPath.mockReset();
  });

  it("preserves structured root validation error codes and details on rejection", async () => {
    const service = {
      run: vi
        .fn()
        .mockRejectedValue(
          new VirtualDirectoryRootError(
            "virtualDirectory.root.overlaps_workspace",
            "Directory overlaps a protected path: /tmp/work",
            { path: "/tmp/work" }
          )
        )
    } as unknown as VirtualDirectoryService;
    const command = createEnvelope(
      "virtualDirectory.setEnabled",
      { enabled: true },
      { id: "cmd-1" }
    ) as VirtualDirectoryCommand;

    const result = await handleVirtualDirectoryCommand(service, command);
    expect(result).toEqual({
      requestId: "cmd-1",
      status: "rejected",
      error: {
        code: "virtualDirectory.root.overlaps_workspace",
        message: "Directory overlaps a protected path: /tmp/work",
        details: { path: "/tmp/work" }
      }
    });
  });

  it("uses the nearest existing directory when opening the root picker", async () => {
    const service = {
      dialogDefaultRootPath: vi.fn().mockResolvedValue("/home/alice/Documents")
    } as unknown as VirtualDirectoryService;
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ["/home/alice/DeepWrite-Virtual"]
    });
    const command = createEnvelope(
      "virtualDirectory.chooseRootPath",
      {},
      { id: "cmd-2" }
    ) as VirtualDirectoryCommand;

    const result = await handleVirtualDirectoryCommand(service, command);
    expect(showOpenDialog).toHaveBeenCalledWith({
      defaultPath: "/home/alice/Documents",
      properties: ["openDirectory", "createDirectory"]
    });
    expect(result).toEqual({
      requestId: "cmd-2",
      status: "accepted",
      payload: "/home/alice/DeepWrite-Virtual"
    });
  });
});

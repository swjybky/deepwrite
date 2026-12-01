import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  createBlankDwPreset,
  createEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { toJsonFileText } from "@deepwrite/shared";
import { withDwPresetCommands } from "../../utilities/dw-preset/commands";
import {
  handleDwPresetCommands,
  type DwPresetCommandContext
} from "./dw-preset-commands";

let root: string;
let workspace: string | null;
const dialog = { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() };

const core = withDwPresetCommands(async (command) => ({
  status: "rejected",
  requestId: command.id,
  error: { code: "test.unhandled", message: command.type }
}));

function context(): DwPresetCommandContext {
  return {
    supervisor: {
      requestCommand: async (_worker, command) => core(command)
    },
    window: {} as DwPresetCommandContext["window"],
    dialog,
    documentsPath: root,
    workspaceDirectory: async () => workspace,
    requireWorkspaceDirectory: async () => workspace
  };
}

async function send(type: string, payload: unknown): Promise<CommandResult> {
  const result = await handleDwPresetCommands(
    context(),
    CommandEnvelopeSchema.parse(createEnvelope(type, payload, { id: "cmd_1" }))
  );
  if (!result) throw new Error("not handled");
  return result;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-preset-main-"));
  workspace = join(root, "workspace");
  dialog.showOpenDialog.mockReset();
  dialog.showSaveDialog.mockReset();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("DW preset commands in Main", () => {
  it("returns an empty library before a workspace is chosen", async () => {
    workspace = null;
    await expect(send("dwPreset.list", {})).resolves.toMatchObject({
      status: "accepted",
      payload: { presets: [], invalid: [] }
    });
  });

  it("creates, lists and saves through the presets folder of the workspace", async () => {
    const created = await send("dwPreset.create", { name: "预设" });
    expect(created.status).toBe("accepted");
    const preset = (created as { payload: { id: string } }).payload;
    const list = await send("dwPreset.list", {});
    expect(
      (list as { payload: { presets: unknown[] } }).payload.presets
    ).toHaveLength(1);
    await expect(
      stat(join(workspace!, "presets", `${preset.id}.json`))
    ).resolves.toBeTruthy();
    const saved = await send("dwPreset.save", { preset });
    expect(saved.status).toBe("accepted");
    const conflict = await send("dwPreset.save", { preset });
    expect(conflict).toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.conflict" }
    });
  });

  it("lists the trash after a delete and restores from it", async () => {
    workspace = null;
    await expect(send("dwPreset.listTrash", {})).resolves.toMatchObject({
      status: "accepted",
      payload: { items: [] }
    });
    workspace = join(root, "workspace");
    const created = (await send("dwPreset.create", { name: "预设" })) as {
      payload: { id: string };
    };
    await send("dwPreset.delete", { id: created.payload.id });
    const trash = (await send("dwPreset.listTrash", {})) as {
      payload: { items: { fileName: string; id: string; name: string }[] };
    };
    expect(trash.payload.items).toMatchObject([
      { id: created.payload.id, name: "预设" }
    ]);
    const restored = await send("dwPreset.restore", {
      fileName: trash.payload.items[0]!.fileName
    });
    expect(restored).toMatchObject({
      status: "accepted",
      payload: { renamed: false, preset: { id: created.payload.id } }
    });
    await expect(send("dwPreset.listTrash", {})).resolves.toMatchObject({
      payload: { items: [] }
    });
    await expect(
      send("dwPreset.restore", { fileName: "missing.1700000000000.json" })
    ).resolves.toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.not_found" }
    });
  });

  it("imports a preset object and renames it when the id is taken", async () => {
    const preset = createBlankDwPreset({ id: "copy", name: "副本" });
    await expect(
      send("dwPreset.importPreset", { preset })
    ).resolves.toMatchObject({
      status: "accepted",
      payload: { renamed: false, preset: { id: "copy", name: "副本" } }
    });
    const again = (await send("dwPreset.importPreset", { preset })) as {
      payload: { renamed: boolean; preset: { id: string; name: string } };
    };
    expect(again.payload.renamed).toBe(true);
    expect(again.payload.preset.id).not.toBe("copy");
    expect(again.payload.preset.name).toBe("副本（2）");
    workspace = null;
    await expect(
      send("dwPreset.importPreset", { preset })
    ).resolves.toMatchObject({ status: "rejected" });
  });

  it("imports the chosen file and reports a refusal reason", async () => {
    const file = join(root, "in.json");
    await writeFile(
      file,
      toJsonFileText(createBlankDwPreset({ id: "p1", name: "导入" }))
    );
    dialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [file]
    });
    await expect(send("dwPreset.import", {})).resolves.toMatchObject({
      status: "accepted",
      payload: { status: "imported", renamed: false, preset: { id: "p1" } }
    });

    await writeFile(file, "{ broken");
    await expect(send("dwPreset.import", {})).resolves.toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.invalid", message: "文件不是有效的 JSON。" }
    });

    await writeFile(file, Buffer.alloc(1_048_577, 0x20));
    await expect(send("dwPreset.import", {})).resolves.toMatchObject({
      status: "rejected",
      error: { message: expect.stringContaining("1 MB") }
    });

    dialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await expect(send("dwPreset.import", {})).resolves.toMatchObject({
      status: "accepted",
      payload: { status: "cancelled" }
    });
  });

  it("exports the preset file to the chosen path", async () => {
    const created = (await send("dwPreset.create", { name: "导出/预设" })) as {
      payload: { id: string };
    };
    const target = join(root, "out.json");
    dialog.showSaveDialog.mockResolvedValue({
      canceled: false,
      filePath: target
    });
    await expect(
      send("dwPreset.export", { id: created.payload.id })
    ).resolves.toMatchObject({
      status: "accepted",
      payload: { status: "saved", filePath: target }
    });
    expect(JSON.parse(await readFile(target, "utf8"))).toMatchObject({
      format: "deepwrite.dw-preset",
      id: created.payload.id
    });
    expect(dialog.showSaveDialog.mock.calls[0]![1].defaultPath).toBe(
      join(root, "导出-预设.json")
    );
  });

  it("ignores commands of other families", async () => {
    await expect(
      handleDwPresetCommands(
        context(),
        CommandEnvelopeSchema.parse(
          createEnvelope("system.health", {}, { id: "x" })
        )
      )
    ).resolves.toBeUndefined();
  });
});

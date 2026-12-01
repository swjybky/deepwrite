import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserWindow, Dialog } from "electron";
import {
  CommandEnvelopeSchema,
  DW_PRESET_ERROR_CODES,
  DW_PRESET_LIMITS,
  DwPresetImportResultSchema,
  DwPresetExportResultSchema,
  DwPresetListResultSchema,
  DwPresetSchema,
  DwPresetDeleteResultSchema,
  DwPresetImportedSchema,
  DwPresetTrashResultSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type DwPresetCoreInput
} from "@deepwrite/contracts";
import { toJsonFileText } from "@deepwrite/shared";
import type { UtilitySupervisor } from "../supervisor";
import { writeExportFileAtomically } from "../export-file-paths";
import { nativeText } from "../native-i18n";
import { rejectedResult, safeErrorDetails } from "./errors";

export interface DwPresetCommandContext {
  supervisor: Pick<UtilitySupervisor, "requestCommand">;
  window: BrowserWindow;
  dialog: Pick<Dialog, "showOpenDialog" | "showSaveDialog">;
  documentsPath: string;
  workspaceDirectory(): Promise<string | null>;
  requireWorkspaceDirectory(): Promise<string | null>;
}

const NO_WORKSPACE = "请先选择 DeepWrite 工作目录。";

export function workspaceDwPresetDirectory(workspaceDirectory: string): string {
  return join(workspaceDirectory, "presets");
}

function fileNameStem(name: string): string {
  const stem = name
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/[. ]+$/gu, "")
    .trim();
  return [...stem].slice(0, 80).join("") || "dw-preset";
}

async function run(
  ctx: DwPresetCommandContext,
  command: CommandEnvelope
): Promise<unknown> {
  const core = async (
    directory: string,
    operation: DwPresetCoreInput["operation"]
  ) => {
    const result = await ctx.supervisor.requestCommand(
      "core",
      CommandEnvelopeSchema.parse(
        createEnvelope(
          "dwPreset.core",
          { directory, operation },
          { id: `${command.id}-core`, context: command.context }
        )
      ),
      0
    );
    if (result.status === "rejected") throw new CoreRejection(result);
    return result.payload;
  };

  switch (command.type) {
    case "dwPreset.list": {
      const workspace = await ctx.workspaceDirectory();
      if (!workspace) return { presets: [], invalid: [] };
      return DwPresetListResultSchema.parse(
        await core(workspaceDwPresetDirectory(workspace), { type: "list" })
      );
    }
    case "dwPreset.listTrash": {
      const workspace = await ctx.workspaceDirectory();
      if (!workspace) return { items: [] };
      return DwPresetTrashResultSchema.parse(
        await core(workspaceDwPresetDirectory(workspace), {
          type: "listTrash"
        })
      );
    }
    case "dwPreset.restore": {
      const workspace = await ctx.requireWorkspaceDirectory();
      if (!workspace) throw new Error(NO_WORKSPACE);
      return DwPresetImportedSchema.parse(
        await core(workspaceDwPresetDirectory(workspace), {
          type: "restore",
          fileName: command.payload.fileName
        })
      );
    }
    case "dwPreset.get":
    case "dwPreset.export": {
      const workspace = await ctx.workspaceDirectory();
      if (!workspace) throw new Error(NO_WORKSPACE);
      const preset = DwPresetSchema.parse(
        await core(workspaceDwPresetDirectory(workspace), {
          type: "get",
          id: command.payload.id
        })
      );
      if (command.type === "dwPreset.get") return preset;
      const selection = await ctx.dialog.showSaveDialog(ctx.window, {
        title: nativeText("exportDwPreset"),
        defaultPath: join(
          ctx.documentsPath,
          `${fileNameStem(preset.name)}.json`
        ),
        filters: [{ name: nativeText("dwPresetFile"), extensions: ["json"] }]
      });
      if (selection.canceled || !selection.filePath)
        return DwPresetExportResultSchema.parse({ status: "cancelled" });
      await writeExportFileAtomically(
        selection.filePath,
        Buffer.from(toJsonFileText(preset), "utf8")
      );
      return DwPresetExportResultSchema.parse({
        status: "saved",
        filePath: selection.filePath
      });
    }
    case "dwPreset.import": {
      const selection = await ctx.dialog.showOpenDialog(ctx.window, {
        title: nativeText("chooseDwPreset"),
        defaultPath: ctx.documentsPath,
        properties: ["openFile"],
        filters: [{ name: nativeText("dwPresetFile"), extensions: ["json"] }]
      });
      const sourcePath = selection.filePaths[0];
      if (selection.canceled || !sourcePath)
        return DwPresetImportResultSchema.parse({ status: "cancelled" });
      if ((await stat(sourcePath)).size > DW_PRESET_LIMITS.fileBytes)
        throw new Error(nativeText("dwPresetTooLarge"));
      const workspace = await ctx.requireWorkspaceDirectory();
      if (!workspace) throw new Error(NO_WORKSPACE);
      const imported = await core(workspaceDwPresetDirectory(workspace), {
        type: "import",
        data: (await readFile(sourcePath)).toString("base64")
      });
      return DwPresetImportResultSchema.parse({
        status: "imported",
        ...(imported as object)
      });
    }
    case "dwPreset.importPreset": {
      const workspace = await ctx.requireWorkspaceDirectory();
      if (!workspace) throw new Error(NO_WORKSPACE);
      return DwPresetImportedSchema.parse(
        await core(workspaceDwPresetDirectory(workspace), {
          type: "importPreset",
          preset: command.payload.preset
        })
      );
    }
    case "dwPreset.create":
    case "dwPreset.save":
    case "dwPreset.duplicate":
    case "dwPreset.delete": {
      const workspace = await ctx.requireWorkspaceDirectory();
      if (!workspace) throw new Error(NO_WORKSPACE);
      const directory = workspaceDwPresetDirectory(workspace);
      if (command.type === "dwPreset.create")
        return DwPresetSchema.parse(
          await core(directory, { type: "create", name: command.payload.name })
        );
      if (command.type === "dwPreset.save")
        return DwPresetSchema.parse(
          await core(directory, {
            type: "save",
            preset: command.payload.preset
          })
        );
      if (command.type === "dwPreset.duplicate")
        return DwPresetSchema.parse(
          await core(directory, { type: "duplicate", id: command.payload.id })
        );
      return DwPresetDeleteResultSchema.parse(
        await core(directory, { type: "delete", id: command.payload.id })
      );
    }
    default:
      return undefined;
  }
}

class CoreRejection extends Error {
  constructor(readonly result: Extract<CommandResult, { status: "rejected" }>) {
    super(result.error.message);
  }
}

/** Renderer → Main for the DW preset library; the folder path never leaves Main. */
export async function handleDwPresetCommands(
  ctx: DwPresetCommandContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("dwPreset.")) return undefined;
  try {
    const payload = await run(ctx, command);
    if (payload === undefined) return undefined;
    return { status: "accepted", requestId: command.id, payload };
  } catch (error: unknown) {
    if (error instanceof CoreRejection)
      return { ...error.result, requestId: command.id };
    return rejectedResult(
      command.id,
      DW_PRESET_ERROR_CODES.failed,
      error instanceof Error ? error.message : "预设库操作失败。",
      safeErrorDetails(error)
    );
  }
}

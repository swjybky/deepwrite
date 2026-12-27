import {
  CommandEnvelopeSchema,
  DwPresetSchema,
  PlazaInstalledPresetSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type DwPreset,
  type DwPresetCoreInput,
  type PlazaInstalledPreset
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { workspaceDwPresetDirectory } from "../../main/ipc/dw-preset-commands";

/** The local presets of the current workspace, as the plaza uses them. */
export interface PlazaPresetLibrary {
  get(id: string): Promise<DwPreset>;
  install(preset: DwPreset): Promise<PlazaInstalledPreset>;
}

export function createPlazaPresetLibrary(
  command: (command: CommandEnvelope) => Promise<CommandResult>,
  workspaceDirectory: () => Promise<string | null>
): PlazaPresetLibrary {
  async function run(
    operation: DwPresetCoreInput["operation"]
  ): Promise<unknown> {
    const workspace = await workspaceDirectory();
    if (!workspace) throw new Error("请先选择 DeepWrite 工作目录。");
    const id = createId("cmd_plaza_preset");
    const result = await command(
      CommandEnvelopeSchema.parse(
        createEnvelope(
          "dwPreset.core",
          { directory: workspaceDwPresetDirectory(workspace), operation },
          { id, correlationId: id }
        )
      )
    );
    if (result.status === "rejected") throw new Error(result.error.message);
    return result.payload;
  }
  return {
    get: async (id) => DwPresetSchema.parse(await run({ type: "get", id })),
    install: async (preset) =>
      PlazaInstalledPresetSchema.parse(await run({ type: "install", preset }))
  };
}

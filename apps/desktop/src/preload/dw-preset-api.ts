import type { DwPresetApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const dwPreset: DwPresetApi = {
  list: () => callCommand("dwPreset.list", {}, undefined, "cmd_dw_preset_list"),
  get: (input) =>
    callCommand("dwPreset.get", input, undefined, "cmd_dw_preset_get"),
  save: (input) =>
    callCommand("dwPreset.save", input, undefined, "cmd_dw_preset_save"),
  create: (input) =>
    callCommand("dwPreset.create", input, undefined, "cmd_dw_preset_create"),
  duplicate: (input) =>
    callCommand(
      "dwPreset.duplicate",
      input,
      undefined,
      "cmd_dw_preset_duplicate"
    ),
  delete: (input) =>
    callCommand("dwPreset.delete", input, undefined, "cmd_dw_preset_delete"),
  listTrash: () =>
    callCommand(
      "dwPreset.listTrash",
      {},
      undefined,
      "cmd_dw_preset_list_trash"
    ),
  restore: (input) =>
    callCommand("dwPreset.restore", input, undefined, "cmd_dw_preset_restore"),
  import: () =>
    callCommand("dwPreset.import", {}, undefined, "cmd_dw_preset_import"),
  importPreset: (input) =>
    callCommand(
      "dwPreset.importPreset",
      input,
      undefined,
      "cmd_dw_preset_import_preset"
    ),
  testRun: (input) =>
    callCommand("dwPreset.testRun", input, undefined, "cmd_dw_preset_test_run"),
  cancelTestRun: (input) =>
    callCommand(
      "dwPreset.cancelTestRun",
      input,
      undefined,
      "cmd_dw_preset_cancel_test_run"
    ),
  export: (input) =>
    callCommand("dwPreset.export", input, undefined, "cmd_dw_preset_export")
};

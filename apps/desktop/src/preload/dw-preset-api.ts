import {
  DwPresetDeleteResultSchema,
  DwPresetExportResultSchema,
  DwPresetIdInputSchema,
  DwPresetImportResultSchema,
  DwPresetListResultSchema,
  DwPresetImportedSchema,
  DwPresetRestoreInputSchema,
  DwPresetTrashResultSchema,
  DwPresetCreateInputSchema,
  DwPresetSaveInputSchema,
  DwPresetSchema,
  DwPresetTestRunCancelInputSchema,
  DwPresetTestRunCancelResultSchema,
  DwPresetTestRunInputSchema,
  DwPresetTestRunResultSchema,
  createEnvelope,
  type DwPresetApi
} from "@deepwrite/contracts";
import { browserId, invokeCommand } from "./invoke";

export const dwPreset: DwPresetApi = {
  async list() {
    const id = browserId("cmd_dw_preset_list");
    return DwPresetListResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.list", {}, { id, correlationId: id })
      )
    );
  },
  async get(rawInput) {
    const input = DwPresetIdInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_get");
    return DwPresetSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.get", input, { id, correlationId: id })
      )
    );
  },
  async save(rawInput) {
    const input = DwPresetSaveInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_save");
    return DwPresetSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.save", input, { id, correlationId: id })
      )
    );
  },
  async create(rawInput) {
    const input = DwPresetCreateInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_create");
    return DwPresetSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.create", input, { id, correlationId: id })
      )
    );
  },
  async duplicate(rawInput) {
    const input = DwPresetIdInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_duplicate");
    return DwPresetSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.duplicate", input, { id, correlationId: id })
      )
    );
  },
  async delete(rawInput) {
    const input = DwPresetIdInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_delete");
    return DwPresetDeleteResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.delete", input, { id, correlationId: id })
      )
    );
  },
  async listTrash() {
    const id = browserId("cmd_dw_preset_list_trash");
    return DwPresetTrashResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.listTrash", {}, { id, correlationId: id })
      )
    );
  },
  async restore(rawInput) {
    const input = DwPresetRestoreInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_restore");
    return DwPresetImportedSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.restore", input, { id, correlationId: id })
      )
    );
  },
  async import() {
    const id = browserId("cmd_dw_preset_import");
    return DwPresetImportResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.import", {}, { id, correlationId: id })
      )
    );
  },
  async importPreset(rawInput) {
    const input = DwPresetSaveInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_import_preset");
    return DwPresetImportedSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.importPreset", input, {
          id,
          correlationId: id
        })
      )
    );
  },
  async testRun(rawInput) {
    const input = DwPresetTestRunInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_test_run");
    return DwPresetTestRunResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.testRun", input, { id, correlationId: id })
      )
    );
  },
  async cancelTestRun(rawInput) {
    const input = DwPresetTestRunCancelInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_cancel_test_run");
    return DwPresetTestRunCancelResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.cancelTestRun", input, {
          id,
          correlationId: id
        })
      )
    );
  },
  async export(rawInput) {
    const input = DwPresetIdInputSchema.parse(rawInput);
    const id = browserId("cmd_dw_preset_export");
    return DwPresetExportResultSchema.parse(
      await invokeCommand(
        createEnvelope("dwPreset.export", input, { id, correlationId: id })
      )
    );
  }
};

import {
  DW_PRESET_ERROR_CODES,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { DwPresetError, DwPresetStore } from "./store";

type CommandHandler = (command: CommandEnvelope) => Promise<CommandResult>;

async function run(
  command: Extract<CommandEnvelope, { type: "dwPreset.core" }>
): Promise<unknown> {
  const { directory, operation } = command.payload;
  const store = new DwPresetStore({ directory });
  switch (operation.type) {
    case "list":
      return await store.list();
    case "get":
      return await store.get(operation.id);
    case "save":
      return await store.save(operation.preset);
    case "create":
      return await store.create(operation.name);
    case "duplicate":
      return await store.duplicate(operation.id);
    case "delete":
      return await store.delete(operation.id);
    case "listTrash":
      return { items: await store.listTrash() };
    case "restore":
      return await store.restore(operation.fileName);
    case "importPreset":
      return await store.importPreset(operation.preset);
    case "install":
      return await store.installPreset(operation.preset);
    case "import":
      return await store.importBytes(Buffer.from(operation.data, "base64"));
  }
}

export function withDwPresetCommands(handler: CommandHandler): CommandHandler {
  return async (command) => {
    if (command.type !== "dwPreset.core") return handler(command);
    try {
      return {
        status: "accepted",
        requestId: command.id,
        payload: await run(command)
      };
    } catch (error) {
      if (error instanceof DwPresetError)
        return {
          status: "rejected",
          requestId: command.id,
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {})
          }
        };
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: DW_PRESET_ERROR_CODES.failed,
          message: "预设库操作失败。"
        }
      };
    }
  };
}

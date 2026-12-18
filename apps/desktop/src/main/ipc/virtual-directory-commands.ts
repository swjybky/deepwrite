import type {
  CommandEnvelope,
  CommandResult,
  VirtualDirectoryCommand
} from "@deepwrite/contracts";
import { dialog, shell } from "electron";
import type { VirtualDirectoryService } from "../../extras/virtual-directory/service";
import { rejectedResult } from "./errors";

export function isVirtualDirectoryCommand(
  command: CommandEnvelope
): command is VirtualDirectoryCommand {
  return command.type.startsWith("virtualDirectory.");
}
export async function handleVirtualDirectoryCommand(
  service: VirtualDirectoryService,
  command: VirtualDirectoryCommand
): Promise<CommandResult> {
  try {
    let payload: unknown;
    if (command.type === "virtualDirectory.chooseRootPath") {
      const choice = await dialog.showOpenDialog({
        defaultPath: service.root,
        properties: ["openDirectory", "createDirectory"]
      });
      payload = choice.filePaths[0] ?? null;
    } else {
      payload = await service.run(command);
      if (
        command.type === "virtualDirectory.openRootFolder" ||
        command.type === "virtualDirectory.openBookFolder"
      ) {
        const error = await shell.openPath(String(payload));
        if (error) throw Error(error);
        payload = null;
      }
    }
    return { requestId: command.id, status: "accepted", payload };
  } catch (e) {
    return rejectedResult(
      command.id,
      "virtualDirectory.failed",
      e instanceof Error ? e.message : String(e)
    );
  }
}

import type { FolderCatalogStore } from "../folder-catalog-store";
import type { LongWorkspaceService } from "../long-workspace-service";
import type { MysteryWorkspaceService } from "../mystery-store";
import type { UtilityRuntimeOptions } from "../runtime";
import { createBookProjectResolver } from "../book-project-resolver";
import { ManualRevisionStore, ManualRevisionError } from "./store";

type Handler = NonNullable<UtilityRuntimeOptions["commandHandler"]>;

export function withManualRevisionCommands(
  requireCatalog: () => Promise<FolderCatalogStore>,
  longs: LongWorkspaceService,
  handler: Handler,
  mysteries?: MysteryWorkspaceService
): Handler {
  const store = new ManualRevisionStore(
    createBookProjectResolver(requireCatalog, longs, mysteries)
  );
  return async (command, emitEvent, context) => {
    try {
      let payload;
      switch (command.type) {
        case "manualRevisions.getActive":
          payload = await store.getActive(command.payload);
          break;
        case "manualRevisions.start":
          payload = await store.start(command.payload);
          break;
        case "manualRevisions.discard":
          payload = await store.discard(command.payload);
          break;
        case "manualRevisions.save":
          payload = await store.save(command.payload);
          break;
        case "manualRevisions.list":
          payload = await store.list(command.payload);
          break;
        case "manualRevisions.read":
          payload = await store.read(command.payload);
          break;
        case "manualRevisions.updateMeta":
          payload = await store.updateMeta(command.payload);
          break;
        case "manualRevisions.delete":
          payload = await store.delete(command.payload);
          break;
        case "manualRevisions.clear":
          payload = await store.clear(command.payload);
          break;
        case "manualRevisions.readExperience":
          payload = await store.readExperience(command.payload);
          break;
        case "manualRevisions.writeExperience":
          payload = await store.writeExperience(command.payload);
          break;
        case "manualRevisions.summarizeBooks":
          payload = await store.summarizeBooks(command.payload);
          break;
        case "manualRevisions.exportRecords":
          payload = await store.exportRecords(command.payload);
          break;
        case "manualRevisions.publicRecords":
          payload = await store.publicRecords(command.payload);
          break;
        case "manualRevisions.importRecords":
          payload = await store.importRecords(command.payload);
          break;

        default:
          return handler(command, emitEvent, context);
      }
      return { status: "accepted", requestId: command.id, payload };
    } catch (error) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code:
            error instanceof ManualRevisionError
              ? error.code
              : "manual_revisions.operation_failed",
          message:
            error instanceof ManualRevisionError
              ? error.message
              : "修改记录操作失败，请检查作品文件。"
        }
      };
    }
  };
}

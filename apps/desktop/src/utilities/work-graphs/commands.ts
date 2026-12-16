import {
  createEnvelope,
  WorkGraphUpdatedEventSchema,
  WorkGraphCommandEnvelopeSchema,
  type WorkGraphCommandEnvelope
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import type { FolderCatalogStore } from "../folder-catalog-store";
import type { LongWorkspaceService } from "../long-workspace-service";
import type { MysteryWorkspaceService } from "../mystery-store";
import type { UtilityRuntimeOptions } from "../runtime";
import { createBookProjectResolver } from "../book-project-resolver";
import { WorkGraphStore } from "./store";

function dispatch(store: WorkGraphStore, command: WorkGraphCommandEnvelope) {
  switch (command.type) {
    case "workGraphs.list":
      return store.list(command.payload);
    case "workGraphs.read":
      return store.read(command.payload);
    case "workGraphs.create":
      return store.create(command.payload);
    case "workGraphs.save":
      return store.save(command.payload);
    case "workGraphs.applyPatch":
      return store.applyPatch(command.payload);
    case "workGraphs.discardPendingPatch":
      return store.discardPendingPatch(command.payload);
    case "workGraphs.rename":
      return store.rename(command.payload);
    case "workGraphs.reorder":
      return store.reorder(command.payload);
    case "workGraphs.delete":
      return store.delete(command.payload);
    case "workGraphs.clearSuppressedKeys":
      return store.clearSuppressedKeys(command.payload);
    case "workGraphs.updateSettings":
      return store.updateSettings(command.payload);
    case "workGraphs.listHistory":
      return store.listHistory(command.payload);
    case "workGraphs.restoreHistory":
      return store.restoreHistory(command.payload);
    case "workGraphs.clearAll":
      return store.clearAll(command.payload);

    case "workGraphs.triggerAutoUpdate":
      throw new Error("Graph auto-update requires Main");
  }
}
type Handler = NonNullable<UtilityRuntimeOptions["commandHandler"]>;
export function withWorkGraphCommands(
  requireCatalog: () => Promise<FolderCatalogStore>,
  longs: LongWorkspaceService,
  handler: Handler,
  mysteries?: MysteryWorkspaceService
): Handler {
  const store = new WorkGraphStore(
    createBookProjectResolver(requireCatalog, longs, mysteries)
  );
  return async (command, emitEvent, context) => {
    if (!command.type.startsWith("workGraphs."))
      return handler(command, emitEvent, context);
    try {
      const parsed = WorkGraphCommandEnvelopeSchema.parse(command);
      const payload = await dispatch(store, parsed);
      if (
        parsed.type !== "workGraphs.list" &&
        parsed.type !== "workGraphs.read" &&
        parsed.type !== "workGraphs.listHistory"
      ) {
        const graphId =
          "graphId" in parsed.payload
            ? parsed.payload.graphId
            : "id" in payload
              ? payload.id
              : undefined;
        const reason =
          parsed.type === "workGraphs.applyPatch" && parsed.payload.stageOnly
            ? "stagePending"
            : parsed.type.slice("workGraphs.".length);
        emitEvent(
          WorkGraphUpdatedEventSchema.parse(
            createEnvelope(
              "workGraphs.updated",
              {
                book: parsed.payload.book,
                ...(graphId ? { graphId } : {}),
                reason
              },
              { id: createId("evt"), context: parsed.context }
            )
          )
        );
      }
      return { status: "accepted", requestId: command.id, payload };
    } catch (error) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: "work_graph.operation_failed",
          message:
            error instanceof Error ? error.message : "Graph operation failed"
        }
      };
    }
  };
}

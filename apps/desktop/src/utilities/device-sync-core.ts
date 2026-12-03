import { inspectDesktopInitialization } from "./device-sync-initialization-inspection";
import {
  recoverDesktopInitialization,
  replaceDesktopInitialization
} from "./device-sync-initialization";
import {
  DeviceSyncInventorySchema,
  syncErrorMessage,
  SyncItemValidationError,
  type CommandEnvelope,
  type CommandResult,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import { DesktopSyncWorkspace } from "./device-sync-workspace";
import { DeviceSyncRecoveryPausedError } from "./device-sync-recovery";
import type { FolderCatalogStore } from "./folder-catalog-store";
import type { LongWorkspaceService } from "./long-workspace-service";

/**
 * Coordinates Core commands against exclusive `deviceSync.workspace` operations.
 * Ordinary commands run concurrently (each store maintains its own finer-grained lock)
 * and skip per-command disk recovery checks once startup recovery has settled.
 */
export function withDeviceSyncCommands(
  userDataPath: string,
  catalog: () => Promise<FolderCatalogStore>,
  long: LongWorkspaceService,
  handler: (
    command: CommandEnvelope,
    emitEvent?: (event: SystemEventEnvelope) => void
  ) => Promise<CommandResult>
) {
  const workspace = new DesktopSyncWorkspace(userDataPath, catalog, long);
  let recoveryNeeded = true;
  let activeOrdinary = 0;
  let exclusiveActive = false;
  const exclusiveWaiters: Array<() => void> = [];
  const ordinaryWaiters: Array<() => void> = [];

  const acquireExclusive = async (): Promise<void> => {
    if (!exclusiveActive && activeOrdinary === 0) {
      exclusiveActive = true;
      return;
    }
    await new Promise<void>((resolve) => {
      exclusiveWaiters.push(resolve);
    });
  };

  const releaseExclusive = (): void => {
    exclusiveActive = false;
    const nextExclusive = exclusiveWaiters.shift();
    if (nextExclusive) {
      exclusiveActive = true;
      nextExclusive();
      return;
    }
    if (ordinaryWaiters.length > 0) {
      const queued = ordinaryWaiters.splice(0);
      activeOrdinary += queued.length;
      for (const resume of queued) resume();
    }
  };

  const acquireOrdinary = async (): Promise<void> => {
    if (!exclusiveActive && exclusiveWaiters.length === 0) {
      activeOrdinary += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      ordinaryWaiters.push(resolve);
    });
  };

  const releaseOrdinary = (): void => {
    activeOrdinary -= 1;
    if (
      activeOrdinary === 0 &&
      !exclusiveActive &&
      exclusiveWaiters.length > 0
    ) {
      const nextExclusive = exclusiveWaiters.shift()!;
      exclusiveActive = true;
      nextExclusive();
    }
  };

  const runRecovery = async (allowPaused: boolean): Promise<void> => {
    await recoverDesktopInitialization(userDataPath);
    try {
      await workspace.recover();
    } catch (error) {
      // The plan is durably isolated now. Unrelated Core commands may proceed;
      // a damaged target still has its own project transaction/version guards.
      if (!allowPaused || !(error instanceof DeviceSyncRecoveryPausedError)) {
        throw error;
      }
    }
    recoveryNeeded = false;
  };

  const formatRejection = (
    commandId: string,
    error: unknown
  ): CommandResult => ({
    status: "rejected",
    requestId: commandId,
    error: {
      code:
        error instanceof SyncItemValidationError
          ? "device_sync.validation_failed"
          : "device_sync.workspace_failed",
      message: syncErrorMessage(error),
      ...(error instanceof SyncItemValidationError
        ? { details: { paths: error.paths } }
        : {})
    }
  });

  return async (
    command: CommandEnvelope,
    emitEvent?: (event: SystemEventEnvelope) => void
  ): Promise<CommandResult> => {
    if (command.type === "deviceSync.workspace") {
      await acquireExclusive();
      try {
        await runRecovery(false);
        const input = command.payload;
        if (
          input.operation === "replace-initialization" ||
          input.operation === "recover" ||
          input.operation === "apply"
        ) {
          recoveryNeeded = true;
        }
        let payload: unknown = {};
        switch (input.operation) {
          case "inspect-initialization":
            payload = await inspectDesktopInitialization(userDataPath);
            break;
          case "replace-initialization":
            await replaceDesktopInitialization(userDataPath, input);
            break;
          case "list":
            payload = DeviceSyncInventorySchema.parse(await workspace.list());
            break;
          case "validate":
            await workspace.validate(input.item);
            break;
          case "recover":
            await workspace.recover();
            break;
          case "apply":
            await workspace.apply(
              input.key,
              input.expected,
              input.next,
              input.workspaceDirectory
            );
            break;
        }
        recoveryNeeded = false;
        return { status: "accepted", requestId: command.id, payload };
      } catch (error) {
        return formatRejection(command.id, error);
      } finally {
        releaseExclusive();
      }
    }

    if (recoveryNeeded) {
      await acquireExclusive();
      try {
        if (recoveryNeeded) {
          await runRecovery(true);
        }
      } catch (error) {
        return formatRejection(command.id, error);
      } finally {
        releaseExclusive();
      }
    }

    await acquireOrdinary();
    try {
      return await handler(command, emitEvent);
    } catch (error) {
      return formatRejection(command.id, error);
    } finally {
      releaseOrdinary();
    }
  };
}

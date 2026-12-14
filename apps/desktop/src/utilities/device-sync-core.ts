import { join } from "node:path";
import { DwPresetStore } from "./dw-preset/store";
import { inspectDesktopInitialization } from "./device-sync-initialization-inspection";
import {
  recoverDesktopInitialization,
  replaceDesktopInitialization
} from "./device-sync-initialization";
import {
  DeviceSyncInventorySchema,
  isAgentSyncItem,
  parseAgentSyncItem,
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
import { currentCommandDeadline } from "./command-deadline";

class BarrierWaitCancelled extends Error {
  constructor(
    readonly code: "utility.command_timeout" | "utility.shutting_down"
  ) {
    super(
      code === "utility.command_timeout"
        ? "等待同步任务完成超时，请稍后重试。"
        : "应用正在退出，已取消等待中的操作。"
    );
  }
}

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
  ) => Promise<CommandResult>,
  shutdownSignal?: AbortSignal
) {
  const workspace = new DesktopSyncWorkspace(userDataPath, catalog, long);
  let recoveryNeeded = true;
  let activeOrdinary = 0;
  let exclusiveActive = false;
  const exclusiveWaiters: Array<() => void> = [];
  const ordinaryWaiters: Array<() => void> = [];

  function wakeWaiters(): void {
    // Shutdown aborts all queued waiters. Do not grant another while their
    // individual abort listeners are still being dispatched.
    if (shutdownSignal?.aborted || exclusiveActive) return;
    if (exclusiveWaiters.length > 0) {
      if (activeOrdinary === 0) {
        exclusiveActive = true;
        exclusiveWaiters.shift()!();
      }
      return;
    }
    const queued = ordinaryWaiters.splice(0);
    activeOrdinary += queued.length;
    for (const resume of queued) resume();
  }

  function waitSignal(): AbortSignal | undefined {
    const deadline = currentCommandDeadline()?.signal;
    return deadline && shutdownSignal
      ? AbortSignal.any([deadline, shutdownSignal])
      : (deadline ?? shutdownSignal);
  }

  function cancellation(): BarrierWaitCancelled {
    return new BarrierWaitCancelled(
      shutdownSignal?.aborted
        ? "utility.shutting_down"
        : "utility.command_timeout"
    );
  }

  const waitForTurn = async (
    waiters: Array<() => void>,
    signal: AbortSignal | undefined
  ): Promise<void> => {
    if (signal?.aborted) throw cancellation();
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal?.removeEventListener("abort", abort);
        resolve();
      };
      const abort = () => {
        const index = waiters.indexOf(grant);
        if (index === -1) return;
        waiters.splice(index, 1);
        reject(cancellation());
        wakeWaiters();
      };
      waiters.push(grant);
      signal?.addEventListener("abort", abort, { once: true });
    });
  };

  const acquireExclusive = async (): Promise<void> => {
    const signal = waitSignal();
    if (signal?.aborted) throw cancellation();
    if (!exclusiveActive && activeOrdinary === 0) {
      exclusiveActive = true;
      return;
    }
    await waitForTurn(exclusiveWaiters, signal);
  };

  const releaseExclusive = (): void => {
    exclusiveActive = false;
    wakeWaiters();
  };

  const acquireOrdinary = async (): Promise<void> => {
    const signal = waitSignal();
    if (signal?.aborted) throw cancellation();
    if (!exclusiveActive && exclusiveWaiters.length === 0) {
      activeOrdinary += 1;
      return;
    }
    await waitForTurn(ordinaryWaiters, signal);
  };

  const releaseOrdinary = (): void => {
    activeOrdinary -= 1;
    wakeWaiters();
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
        error instanceof BarrierWaitCancelled
          ? error.code
          : error instanceof SyncItemValidationError
            ? "device_sync.validation_failed"
            : "device_sync.workspace_failed",
      message:
        error instanceof BarrierWaitCancelled
          ? error.message
          : syncErrorMessage(error),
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
      try {
        await acquireExclusive();
      } catch (error) {
        return formatRejection(command.id, error);
      }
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
          case "list": {
            const inventory = DeviceSyncInventorySchema.parse(
              await workspace.list()
            );
            if (input.workspaceDirectory) {
              try {
                const presets = await new DwPresetStore({
                  directory: join(input.workspaceDirectory, "presets")
                }).syncInventory();
                inventory.items.push(...presets.items);
                inventory.issues.push(...presets.issues);
              } catch {
                inventory.issues.push({
                  key: "dw-preset:*",
                  title: "DW 预设",
                  message: "无法读取预设目录，已跳过预设同步。"
                });
              }
            }
            payload = inventory;
            break;
          }
          case "validate":
            if (isAgentSyncItem(input.item)) parseAgentSyncItem(input.item);
            else await workspace.validate(input.item);
            break;
          case "recover":
            await workspace.recover();
            break;
          case "apply":
            if (input.key.startsWith("dw-preset:")) {
              await new DwPresetStore({
                directory: join(input.workspaceDirectory, "presets")
              }).applySyncedPreset(input.key, input.expected, input.next);
              break;
            }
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
      try {
        await acquireExclusive();
      } catch (error) {
        return formatRejection(command.id, error);
      }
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

    try {
      await acquireOrdinary();
    } catch (error) {
      return formatRejection(command.id, error);
    }
    try {
      return await handler(command, emitEvent);
    } catch (error) {
      return formatRejection(command.id, error);
    } finally {
      releaseOrdinary();
    }
  };
}

import { deviceSyncT } from "./messages";
import { syncItemTitle, syncResultMessage } from "./presentation";
import { formatError } from "../../i18n/errors";
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  syncRequestSchema,
  type SyncCommand,
  type SyncRequest,
  type SyncResponse,
  type SyncStatus
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../ui-feedback";
import { useSyncScope } from "./useSyncScope";
import { deepwriteApi } from "../../api/deepwrite";

const t = deviceSyncT;

export type SyncRefreshPhase = "idle" | "local" | "cloud";

/** Reuse the latest status across page visits so reopening renders immediately. */
let cachedStatus: SyncStatus | null = null;

export function clearDeviceSyncCache(): void {
  cachedStatus = null;
}

/** Ways out that only change what this device looks at, never a work. */
const SETTLING_EXITS = ["skip", "ignore-device", "update-app"];

function touchesWorks(input: SyncRequest): boolean {
  if (input.operation !== "run") return input.operation === "restore";
  const { command } = input;
  if (command.kind === "resolve")
    return !SETTLING_EXITS.includes(command.exit.kind);
  if (command.kind === "resolve-all")
    return command.items.some(
      ({ exit }) => !SETTLING_EXITS.includes(exit.kind)
    );
  return true;
}
/** Whole works may have moved or been replaced, so nothing cached about them is right any more. */
function replacesWorks(command: SyncCommand): boolean {
  return (
    (command.kind === "overwrite" && command.side === "local") ||
    (command.kind === "resolve" && command.exit.kind === "fetch-from-cloud") ||
    (command.kind === "resolve-all" &&
      command.items.some(({ exit }) => exit.kind === "fetch-from-cloud"))
  );
}

export function useDeviceSync(
  changed: () => Promise<void>,
  prepareSync: () => Promise<boolean>
) {
  const status = ref<SyncStatus | null>(cachedStatus);
  const pending = ref(false);
  /** The request running now; commands and checks show their progress. */
  const active = ref<SyncRequest | null>(null);
  const initialLoading = ref(!cachedStatus);
  const refreshPhase = ref<SyncRefreshPhase>("idle");
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let epoch = 0;
  let refreshToken = 0;
  let settled: Promise<void> = Promise.resolve();
  let polling = false;
  const request = async (input: SyncRequest): Promise<SyncResponse> => {
    const started = epoch;
    const api = deepwriteApi()?.deviceSync;
    if (!api) throw new Error(t("desktopSyncRequired"));
    // Clone nested reactive values before contextBridge copies the arguments.
    // Preload validation runs too late to remove proxies from this boundary.
    const parsed = syncRequestSchema.safeParse(input);
    if (!parsed.success) throw new Error(t("validConnectionRequired"));
    const result = await api.request(parsed.data);
    if (result.kind === "status" && started === epoch) {
      cachedStatus = result.status;
      if (!disposed) status.value = result.status;
    }
    return result;
  };
  async function restoreScope(error: unknown) {
    uiMessage.error(
      t("scopeSaveFailed", {
        reason: formatError(error, t("syncIncompleteRetry"))
      })
    );
    await request({ operation: "status" }).catch(() => {
      /* Keep the last known state; the error is already shown. */
    });
  }
  const scope = useSyncScope({
    status,
    idle: () => settled,
    configure(config) {
      // Status reads sent before this saw the old scope; only this answer may update the view.
      epoch++;
      return request({ operation: "configure", config });
    },
    restore: restoreScope
  });
  async function reload(command: SyncCommand | null): Promise<void> {
    if (command && replacesWorks(command)) {
      const [{ useLongWorkspaceStore }, { useCatalogIndexStore }] =
        await Promise.all([
          import("../../stores/longWorkspaceStore"),
          import("../../stores/catalogIndexStore")
        ]);
      useLongWorkspaceStore().clear();
      useCatalogIndexStore().clear();
    }
    await changed();
  }
  const run = async (input: SyncRequest): Promise<SyncResponse | null> => {
    if (input.operation === "cancel") return request(input).catch(() => null);
    if (pending.value) return null;
    const command = input.operation === "run" ? input.command : null;
    const works = touchesWorks(input);
    let finish: () => void = () => {};
    refreshToken++;
    refreshPhase.value = "idle";
    pending.value = true;
    settled = new Promise<void>((resolve) => {
      finish = () => resolve();
    });
    try {
      // The operation must run with the scope the user just chose.
      if (!(await scope.flush())) return null;
      epoch++;
      if (works && !(await prepareSync())) {
        uiMessage.info(t("saveBeforeSync"));
        return null;
      }
      active.value = input;
      const problem =
        command?.kind === "resolve"
          ? status.value?.problems.find(({ key }) => key === command.key)
          : undefined;
      const response = await request(input);
      if (works) await reload(command);
      if (input.operation === "restore")
        uiMessage.success(t("restoredLocally"));
      if (command && response.kind === "status") {
        const result = syncResultMessage(
          command,
          response.status,
          problem && syncItemTitle(problem)
        );
        if (result)
          (result.done ? uiMessage.success : uiMessage.info)(result.text);
      }
      return response;
    } catch (error) {
      uiMessage.error(formatError(error, t("syncIncompleteRetry")));
      return null;
    } finally {
      epoch++;
      pending.value = false;
      active.value = null;
      finish();
      if (!disposed)
        void request({ operation: "status" }).catch(() => {
          /* Preserve the last known state after a failed refresh. */
        });
    }
  };
  async function refreshInBackground(
    options: { skipLocalScan?: boolean } = {}
  ): Promise<void> {
    if (disposed || pending.value) return;
    const token = ++refreshToken;
    const startedEpoch = epoch;
    const isCurrent = () =>
      !disposed &&
      token === refreshToken &&
      startedEpoch === epoch &&
      !pending.value;
    try {
      let current = status.value;
      if (!options.skipLocalScan) {
        refreshPhase.value = "local";
        const fresh = await request({ operation: "status" });
        if (!isCurrent()) return;
        if (fresh.kind === "status") current = fresh.status;
      }
      if (!current?.config?.spaceId || !isCurrent()) return;
      refreshPhase.value = "cloud";
      await request({ operation: "check" });
    } catch (error) {
      if (isCurrent()) {
        uiMessage.error(formatError(error, t("syncIncompleteRetry")));
        void request({ operation: "status" }).catch(() => {
          /* Preserve the last known state after a failed refresh. */
        });
      }
    } finally {
      if (!disposed && token === refreshToken) refreshPhase.value = "idle";
    }
  }
  async function loadInitialStatus(): Promise<void> {
    if (status.value) {
      initialLoading.value = false;
      void refreshInBackground();
      return;
    }
    initialLoading.value = true;
    try {
      const result = await request({ operation: "status", cached: true });
      if (!disposed) initialLoading.value = false;
      if (!disposed && result.kind === "status") void refreshInBackground();
    } catch (error) {
      if (!disposed) uiMessage.error(formatError(error, t("readStatusFailed")));
    } finally {
      if (!disposed) initialLoading.value = false;
    }
  }
  onMounted(() => {
    void loadInitialStatus();
    let ticks = 0;
    timer = setInterval(() => {
      ticks++;
      const progressing =
        ["run", "check"].includes(active.value?.operation ?? "") ||
        status.value?.autoSync?.state === "running";
      // Automatic sync and other pages change things too; look now and then while nothing runs here.
      if (
        polling ||
        !(
          progressing ||
          (!pending.value &&
            ticks % (status.value?.autoSync?.enabled ? 10 : 40) === 0)
        )
      )
        return;
      polling = true;
      void request({ operation: "status" })
        .catch(() => {
          /* The active request reports its own error. */
        })
        .finally(() => {
          polling = false;
        });
    }, 1500);
  });
  onBeforeUnmount(() => {
    disposed = true;
    if (timer) clearInterval(timer);
    scope.dispose();
  });
  return {
    status,
    pending,
    active,
    initialLoading,
    refreshPhase,
    loadInitialStatus,
    refreshInBackground,
    run,
    request,
    scope: { items: scope.items, toggle: scope.toggle }
  };
}

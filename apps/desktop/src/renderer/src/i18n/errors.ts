import {
  getModelContentBlockReason,
  isGatewayTimeout524Error,
  isUnsupportedDeveloperRoleError,
  parseModelRequestTimeout
} from "@deepwrite/contracts/renderer";
import { isRecord } from "@deepwrite/shared";
import type { ErrorPayload } from "@deepwrite/contracts";
import type { TranslationKey } from "./messages";
import { locale, t } from "./index";

const errorKeys: Readonly<Record<string, TranslationKey>> = {
  "local_agent.install": "components.settingsPage.pi.teamBlocked",
  "catalog.conflict": "foundation.catalogConflict",
  "catalog.builtin_readonly": "foundation.catalogBuiltinReadOnly",
  "long.operation.impact_mismatch": "foundation.impactChanged",
  "long.operation.not_found": "foundation.targetNotFound",
  "long.operation.already_exists": "foundation.targetExists",
  "long.operation.invalid_reference": "foundation.invalidReference",
  "long.operation.invalid_order": "foundation.invalidOrder",
  "long.operation.recorded_chapter_order": "foundation.recordedChapterOrder",
  "long.operation.historical_continuity_readonly":
    "foundation.historicalContinuityReadOnly",
  "long.operation.document_changed": "foundation.catalogConflict",
  "long.operation.invalid_document_write": "foundation.invalidDocumentWrite",
  "long.operation.invalid_result": "foundation.invalidOperationResult",
  "long.operation.restore_conflict": "foundation.restoreConflict",
  "long.operation.restore_unavailable": "foundation.restoreUnavailable",
  "long.ledger.audit_failed": "foundation.ledgerAuditFailed",
  "local_backup.busy": "components.storageSettingsPanel.errBusy",
  "local_backup.workspace_required":
    "components.storageSettingsPanel.errWorkspace",
  "local_backup.insufficient_space": "components.storageSettingsPanel.errSpace",
  "local_backup.inconsistent_project":
    "components.storageSettingsPanel.errInconsistent",
  "local_backup.invalid_archive":
    "components.storageSettingsPanel.errInvalidArchive",
  "local_backup.checksum_mismatch":
    "components.storageSettingsPanel.errChecksum",
  "local_backup.unsupported_format_version":
    "components.storageSettingsPanel.errVersion",
  "local_backup.preview_expired": "components.storageSettingsPanel.errExpired",
  "local_backup.target_changed":
    "components.storageSettingsPanel.errTargetChanged",
  "local_backup.switch_failed": "components.storageSettingsPanel.errSwitch",
  "local_backup.canceled": "components.storageSettingsPanel.errCanceled",
  "local_backup.test_only": "components.storageSettingsPanel.errFailed",
  "local_backup.operation_failed": "components.storageSettingsPanel.errFailed",
  "virtualDirectory.root.not_absolute":
    "components.settingsPage.vdir.errRootNotAbsolute",
  "virtualDirectory.root.protected_home":
    "components.settingsPage.vdir.errRootProtectedHome",
  "virtualDirectory.root.protected_system":
    "components.settingsPage.vdir.errRootProtectedSystem",
  "virtualDirectory.root.overlaps_workspace":
    "components.settingsPage.vdir.errRootOverlapsWorkspace",
  "virtualDirectory.root.overlaps_user_data":
    "components.settingsPage.vdir.errRootOverlapsUserData",
  "virtualDirectory.root.overlaps_configuration":
    "components.settingsPage.vdir.errRootOverlapsConfiguration",
  "virtualDirectory.root.overlaps_installation":
    "components.settingsPage.vdir.errRootOverlapsInstallation",
  "virtualDirectory.root.symlink":
    "components.settingsPage.vdir.errRootSymlink",
  "virtualDirectory.root.git_repository":
    "components.settingsPage.vdir.errRootGitRepository",
  "virtualDirectory.root.not_empty":
    "components.settingsPage.vdir.errRootNotEmpty"
};

/** Diagnostics stay on the rejected payload; presentation never parses translated prose. */
export function getErrorPayload(error: unknown): ErrorPayload | undefined {
  if (!isRecord(error)) return undefined;
  const { code, message, details } = error;
  if (
    typeof code !== "string" ||
    code.length === 0 ||
    typeof message !== "string" ||
    message.length === 0 ||
    (details !== undefined && !isRecord(details))
  ) {
    return undefined;
  }
  return details === undefined ? { code, message } : { code, message, details };
}

export function getErrorCode(error: unknown): string | undefined {
  return getErrorPayload(error)?.code;
}

const MAX_ERROR_DETAIL_LENGTH = 240;

function formatTimeoutWindow(timeoutMs: number): string {
  const english = locale.value === "en-US";
  if (timeoutMs >= 60_000) {
    const minutes = Math.round(timeoutMs / 60_000);
    return english ? `${minutes} min` : `${minutes} 分钟`;
  }
  const seconds = Math.max(1, Math.round(timeoutMs / 1_000));
  return english ? `${seconds}s` : `${seconds} 秒`;
}

function formatKnownModelProviderError(cause: unknown): string | undefined {
  const reason = getModelContentBlockReason(cause);
  if (reason === "OUTPUT_CONTENT_FILTER")
    return t("foundation.modelOutputBlocked");
  if (reason) return t("foundation.modelContentBlocked", { reason });
  if (isUnsupportedDeveloperRoleError(cause)) {
    return t("foundation.devRoleError");
  }
  if (isGatewayTimeout524Error(cause)) {
    return t("foundation.gatewayTimeout524");
  }
  const timeout = parseModelRequestTimeout(cause);
  if (timeout) {
    return t(
      timeout.phase === "first-content"
        ? "foundation.modelFirstContentTimeout"
        : "foundation.modelIdleTimeout",
      { window: formatTimeoutWindow(timeout.timeoutMs) }
    );
  }
  return undefined;
}

/** Keep stored provider diagnostics intact and localize only their display. */
export function formatModelProviderError(message: string): string {
  return formatKnownModelProviderError(message) ?? message;
}

/**
 * Remote diagnostics (provider responses, network failures) cannot be
 * translated by code, so `formatError` falls back to the caller's headline.
 * Callers whose failure reason is the useful part append this detail instead.
 */
export function getErrorDetail(error: unknown): string | undefined {
  const raw =
    getErrorPayload(error)?.message ??
    (error instanceof Error ? error.message : "");
  const detail = formatModelProviderError(raw).replace(/\s+/gu, " ").trim();
  if (!detail) return undefined;
  return detail.length > MAX_ERROR_DETAIL_LENGTH
    ? `${detail.slice(0, MAX_ERROR_DETAIL_LENGTH)}…`
    : detail;
}

export function formatError(error: unknown, fallback: string): string {
  const knownProviderError = formatKnownModelProviderError(error);
  if (knownProviderError) return knownProviderError;
  const payload = getErrorPayload(error);
  if (payload) {
    if (payload.code === "local_backup.plot_stage_limit") {
      const { count, limit } = payload.details ?? {};
      return typeof count === "number" && typeof limit === "number"
        ? t("components.storageSettingsPanel.errPlotStageLimit", {
            count,
            limit
          })
        : fallback;
    }
    if (payload.code === "local_backup.inconsistent_project") {
      const title = payload.details?.title;
      if (typeof title === "string" && title.length > 0) {
        return t("components.storageSettingsPanel.errInconsistentProject", {
          title
        });
      }
    }
    if (payload.code === "session.prompt_budget_exceeded") {
      const { inputTokens, maxInputTokens, budgetTokens } =
        payload.details ?? {};
      if (
        typeof inputTokens === "number" &&
        typeof maxInputTokens === "number" &&
        typeof budgetTokens === "number" &&
        [inputTokens, maxInputTokens, budgetTokens].every(
          (value) => Number.isSafeInteger(value) && value >= 0
        )
      )
        return t("workspace.sendMessage.messageExceedsContextBudget", {
          used: inputTokens.toLocaleString(locale.value),
          limit: maxInputTokens.toLocaleString(locale.value),
          budget: budgetTokens.toLocaleString(locale.value)
        });
      return fallback;
    }
    if (payload.code === "renderer_state.command_failed") {
      const details = payload.details ?? {};
      const code =
        typeof details.storageCode === "string" &&
        /^[a-z][a-z_]{0,63}$/u.test(details.storageCode)
          ? details.storageCode
          : "storage_failed";
      const suffix =
        typeof details.sqliteCode === "number" &&
        Number.isSafeInteger(details.sqliteCode)
          ? `SQLite-${details.sqliteCode}`
          : typeof details.nativeCode === "string" &&
              /^[A-Z][A-Z_0-9]{0,63}$/u.test(details.nativeCode)
            ? details.nativeCode
            : undefined;
      const keys: Readonly<Record<string, TranslationKey>> = {
        permission_denied: "foundation.conversationStoragePermissionDenied",
        disk_full: "foundation.conversationStorageDiskFull",
        database_locked: "foundation.conversationStorageLocked",
        database_corrupt: "foundation.conversationStorageCorrupt",
        location_unavailable:
          "foundation.conversationStorageLocationUnavailable",
        disk_io_failed: "foundation.conversationStorageIoFailed",
        worker_unavailable: "foundation.conversationStorageWorkerUnavailable"
      };
      return t(
        code.startsWith("migration_")
          ? "foundation.conversationStorageMigrationFailed"
          : (keys[code] ?? "foundation.conversationStorageFailed"),
        { code: suffix ? `${code}/${suffix}` : code }
      );
    }
    const key = errorKeys[payload.code];
    return key ? t(key) : plainErrorMessage(error, fallback);
  }
  return plainErrorMessage(error, fallback);
}

// Electron wraps errors thrown by ipcMain handlers in this prefix.
const IPC_ERROR_PREFIX =
  /^Error invoking remote method '[^']+': (?:[A-Za-z_$][\w$]*Error|Error):\s*/u;

function plainErrorMessage(error: unknown, fallback: string): string {
  const message =
    error instanceof Error
      ? error.message.replace(IPC_ERROR_PREFIX, "").trim()
      : "";
  return message || fallback;
}

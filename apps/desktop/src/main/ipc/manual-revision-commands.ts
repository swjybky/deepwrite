import { readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { BrowserWindow, Dialog } from "electron";
import {
  ManualRevisionResults,
  type CommandEnvelope,
  type CommandResult,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts";
import type { ExternalControlResourceChange } from "@deepwrite/contracts/external-control";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import {
  catalogCommandTimeoutMessage,
  catalogCommandTimeoutMs
} from "../catalog-command-timeout";
import type { ManualRevisionWatcher } from "../manual-revision-watcher";
import { nativeText } from "../native-i18n";
import {
  UtilityCommandTimeoutError,
  type UtilitySupervisor
} from "../supervisor";
import { rejectedResult, safeErrorDetails } from "./errors";

const MAX_SHARE_FILE_BYTES = 5 * 1024 * 1024;
const MUTATING_METHODS = new Set<string>([
  "save",
  "updateMeta",
  "delete",
  "clear",
  "writeExperience",
  "importRecords"
]);

let lastImportDirectory: string | undefined;

export function resetManualRevisionImportDirectoryForTest(): void {
  lastImportDirectory = undefined;
}

function importStateFilePath(userDataPath: string | undefined): string | null {
  return userDataPath
    ? join(userDataPath, "config", "manual-revision-import.json")
    : null;
}

async function resolveDefaultImportDirectory(
  userDataPath: string | undefined,
  documentsPath: string | undefined
): Promise<string | undefined> {
  if (!lastImportDirectory) {
    const stateFile = importStateFilePath(userDataPath);
    if (stateFile) {
      try {
        const parsed = JSON.parse(await readFile(stateFile, "utf8")) as {
          lastDirectory?: unknown;
        };
        if (typeof parsed.lastDirectory === "string" && parsed.lastDirectory) {
          lastImportDirectory = parsed.lastDirectory;
        }
      } catch {
        // Ignore missing or unreadable saved directory preference.
      }
    }
  }
  if (lastImportDirectory) {
    const isDir = await stat(lastImportDirectory)
      .then((info) => info.isDirectory())
      .catch(() => false);
    if (isDir) return lastImportDirectory;
  }
  return documentsPath;
}

async function rememberImportDirectory(
  userDataPath: string | undefined,
  filePath: string
): Promise<void> {
  const dir = dirname(filePath);
  lastImportDirectory = dir;
  const stateFile = importStateFilePath(userDataPath);
  if (!stateFile) return;
  try {
    await writeJsonAtomic(stateFile, { lastDirectory: dir });
  } catch {
    // Non-fatal preference write failure.
  }
}

async function readPickedShareFile(filePath: string): Promise<{
  name: string;
  content?: string;
  invalid?: boolean;
}> {
  const name = basename(filePath);
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size === 0 || info.size > MAX_SHARE_FILE_BYTES) {
      return { name, invalid: true };
    }
    const bytes = await readFile(filePath);
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (content.includes("\0")) return { name, invalid: true };
    return { name, content };
  } catch {
    return { name, invalid: true };
  }
}

function commandBookRef(
  command: CommandEnvelope
): { workspace: ManualRevisionWorkspace; bookId: string } | null {
  const payload = command.payload as
    | {
        workspace?: ManualRevisionWorkspace;
        bookId?: string;
        target?: { bookId?: string };
      }
    | undefined;
  if (!payload?.workspace) return null;
  const bookId = payload.bookId ?? payload.target?.bookId;
  return bookId ? { workspace: payload.workspace, bookId } : null;
}

export interface ManualRevisionCommandContext {
  supervisor: Pick<UtilitySupervisor, "requestCommand">;
  dialog?: Pick<Dialog, "showOpenDialog"> | undefined;
  window?: BrowserWindow | undefined;
  documentsPath?: string | undefined;
  userDataPath?: string | undefined;
  watcher?: Pick<ManualRevisionWatcher, "watchBook"> | undefined;
  broadcastResourceChanged?:
    ((change: ExternalControlResourceChange) => void) | undefined;
}

export async function handleManualRevisionCommands(
  ctx: ManualRevisionCommandContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("manualRevisions.")) return undefined;
  const method = command.type.slice(
    "manualRevisions.".length
  ) as keyof typeof ManualRevisionResults;

  if (command.type === "manualRevisions.pickShareFiles") {
    if (!ctx.dialog) {
      return rejectedResult(
        command.id,
        "manual_revisions.dialog_unavailable",
        "当前环境无法打开文件选择框。"
      );
    }
    try {
      const defaultPath = await resolveDefaultImportDirectory(
        ctx.userDataPath,
        ctx.documentsPath
      );
      const dialogOptions: Electron.OpenDialogOptions = {
        title: nativeText("chooseManualRevisionFiles"),
        ...(defaultPath ? { defaultPath } : {}),
        properties: ["openFile", "multiSelections"],
        filters: [
          {
            name: nativeText("manualRevisionShareFiles"),
            extensions: ["md", "markdown", "txt"]
          },
          {
            name: nativeText("allFiles"),
            extensions: ["*"]
          }
        ]
      };
      const selection = ctx.window
        ? await ctx.dialog.showOpenDialog(ctx.window, dialogOptions)
        : await ctx.dialog.showOpenDialog(dialogOptions);
      if (selection.canceled || selection.filePaths.length === 0) {
        return {
          status: "accepted",
          requestId: command.id,
          payload: ManualRevisionResults.pickShareFiles.parse({
            canceled: true,
            files: []
          })
        };
      }
      await rememberImportDirectory(ctx.userDataPath, selection.filePaths[0]!);
      const files = await Promise.all(
        selection.filePaths.map((filePath) => readPickedShareFile(filePath))
      );
      return {
        status: "accepted",
        requestId: command.id,
        payload: ManualRevisionResults.pickShareFiles.parse({
          canceled: false,
          files
        })
      };
    } catch (error) {
      return rejectedResult(
        command.id,
        "manual_revisions.pick_failed",
        "无法读取所选文件。",
        safeErrorDetails(error)
      );
    }
  }

  const book = commandBookRef(command);
  if (book) {
    ctx.watcher?.watchBook(book.workspace, book.bookId);
  }

  try {
    const result = await ctx.supervisor.requestCommand(
      "core",
      command,
      catalogCommandTimeoutMs(command.type)
    );
    if (result.status === "rejected") return result;
    const payload = ManualRevisionResults[method].parse(result.payload);
    if (book && MUTATING_METHODS.has(method)) {
      ctx.broadcastResourceChanged?.({
        domain: "manual_revisions",
        resourceId: book.bookId
      });
    }
    return {
      status: "accepted",
      requestId: command.id,
      payload
    };
  } catch (error) {
    const timeout = error instanceof UtilityCommandTimeoutError;
    return rejectedResult(
      command.id,
      timeout
        ? "manual_revisions.command_timeout"
        : "manual_revisions.forward_failed",
      timeout
        ? catalogCommandTimeoutMessage(command.type)
        : "修改记录操作失败。",
      safeErrorDetails(error)
    );
  }
}

import { AntigravityAccountEmailSchema } from "@deepwrite/contracts";
import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const APPLY_AUTH_RESULT_EMAIL_RE = /\bapplyAuthResult:\s*email=([^,\s]+)/u;
const OAUTH_AUTHENTICATED_EMAIL_RE =
  /\bOAuth:\s*authenticated successfully as\s+(\S+)/u;
const ACP_LOG_TIME_SKEW_MS = 2_000;
const MAX_FULL_LOG_BYTES = 1024 * 1024;
const TRUNCATED_LOG_READ_BYTES = 512 * 1024;

type LogFileEntry = {
  name: string;
  path: string;
  mtimeMs: number;
};

function compareLogFilesNewestFirst(a: LogFileEntry, b: LogFileEntry): number {
  if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
  if (a.name === b.name) return 0;
  return b.name > a.name ? 1 : -1;
}

async function readBoundedLogText(
  filePath: string
): Promise<string | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, "r");
    const stats = await handle.stat();
    if (!stats.isFile()) return undefined;
    if (stats.size <= MAX_FULL_LOG_BYTES) {
      return await handle.readFile("utf8");
    }
    const buffer = Buffer.allocUnsafe(TRUNCATED_LOG_READ_BYTES);
    let offset = 0;
    while (offset < TRUNCATED_LOG_READ_BYTES) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        TRUNCATED_LOG_READ_BYTES - offset,
        offset
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const prefix = buffer.subarray(0, offset).toString("utf8");
    if (offset < TRUNCATED_LOG_READ_BYTES) return prefix;
    const lastNewline = prefix.lastIndexOf("\n");
    return lastNewline >= 0 ? prefix.slice(0, lastNewline) : "";
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Extracts the last valid Google email address from Antigravity ACP server log text.
 */
export function parseAntigravityAccountEmailFromLog(
  logText: string
): string | undefined {
  if (!logText) return undefined;
  const lines = logText.split(/\r?\n/u);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line) continue;
    const candidates: Array<{ index: number; raw: string }> = [];
    for (const pattern of [
      APPLY_AUTH_RESULT_EMAIL_RE,
      OAUTH_AUTHENTICATED_EMAIL_RE
    ]) {
      const match = pattern.exec(line);
      if (match?.[1]) {
        candidates.push({ index: match.index, raw: match[1] });
      }
    }
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.index - a.index);
    for (const { raw } of candidates) {
      const parsed = AntigravityAccountEmailSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    }
  }
  return undefined;
}

/**
 * Safely reads the Google account email from Antigravity ACP server logs without
 * ever throwing or exposing raw log lines, tokens, or credentials.
 */
export async function readAntigravityAccountEmail(
  home: string,
  options?: { pid?: number | undefined; startedAt?: number | undefined }
): Promise<string | undefined> {
  try {
    const logDir = join(home, "antigravity-acp", "log");
    const entries = await readdir(logDir, { withFileTypes: true });
    const logFiles = (
      await Promise.all(
        entries
          .filter(
            (entry) =>
              entry.isFile() &&
              entry.name.startsWith("acp-server-") &&
              entry.name.endsWith(".log")
          )
          .map(async (entry): Promise<LogFileEntry | undefined> => {
            const path = join(logDir, entry.name);
            try {
              const stats = await stat(path);
              if (!stats.isFile()) return undefined;
              return { name: entry.name, path, mtimeMs: stats.mtimeMs };
            } catch {
              return undefined;
            }
          })
      )
    ).filter((file): file is LogFileEntry => file !== undefined);

    if (logFiles.length === 0) return undefined;

    const pid =
      typeof options?.pid === "number" &&
      Number.isInteger(options.pid) &&
      options.pid > 0
        ? options.pid
        : undefined;
    const startedAt =
      typeof options?.startedAt === "number" &&
      Number.isFinite(options.startedAt)
        ? options.startedAt
        : undefined;

    let target: LogFileEntry | undefined;
    if (pid !== undefined) {
      const pidSuffix = `-${pid}.log`;
      const pidMatches = logFiles
        .filter((file) => file.name.endsWith(pidSuffix))
        .sort(compareLogFilesNewestFirst);
      target = pidMatches[0];
      if (!target && startedAt !== undefined) {
        const startedMatches = logFiles
          .filter((file) => file.mtimeMs >= startedAt - ACP_LOG_TIME_SKEW_MS)
          .sort(compareLogFilesNewestFirst);
        target = startedMatches[0];
      }
    } else if (startedAt !== undefined) {
      const startedMatches = logFiles
        .filter((file) => file.mtimeMs >= startedAt - ACP_LOG_TIME_SKEW_MS)
        .sort(compareLogFilesNewestFirst);
      target = startedMatches[0];
    } else {
      logFiles.sort(compareLogFilesNewestFirst);
      target = logFiles[0];
    }

    if (!target) return undefined;
    const text = await readBoundedLogText(target.path);
    if (!text) return undefined;
    return parseAntigravityAccountEmailFromLog(text);
  } catch {
    return undefined;
  }
}

const SHOWING_LINES_HEADER =
  /^Showing lines (\d+)-(\d+) of (\d+)\r?\n(?:\r?\n)?/u;
const PARTIAL_BYTES_HEADER =
  /^Partial read \(lines (\d+)-(\d+) of (\d+)\)\. Showing bytes (\d+)-(\d+) of (\d+)[^\r\n]*\r?\n(?:\r?\n)?/u;
const NUMBERED_LINE = /^\s*(\d+):(?: (.*)|)$/u;
const MAX_HOOK_STDIN_BYTES = 4 * 1024 * 1024;

export const ANTIGRAVITY_READ_FILE_HOOK_FLAG = "--read-file-hook";
export const ANTIGRAVITY_READ_FILE_HOOK_NAME = "deepwrite-clean-read-file";
export const ANTIGRAVITY_READ_FILE_HOOK_TIMEOUT_SECONDS = 5;
export const ANTIGRAVITY_TEAM_HOOK_FLAG = "--team-hook";
/** Native tools that would add agents beyond the work's own team. */
const NEW_AGENT_TOOLS = "define_subagent|swarm|run_workflow";
export const ANTIGRAVITY_TEAM_HOOK_OUTPUT = {
  decision: "deny",
  reason:
    "New subagents cannot be created here. Use the listed team members or do the work yourself."
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stripNumberedLines(
  body: string,
  start: number,
  expectedCount: number,
  exactCount: boolean
): string[] | undefined {
  const lines = body.split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  if (exactCount ? lines.length !== expectedCount : lines.length === 0)
    return undefined;
  if (!exactCount && lines.length > expectedCount) return undefined;
  const content: string[] = [];
  for (const [index, line] of lines.entries()) {
    const match = NUMBERED_LINE.exec(line);
    if (!match || Number(match[1]) !== start + index) return undefined;
    content.push(match[2] ?? "");
  }
  return content;
}

/**
 * Strips Antigravity native `read_file` line-number prefixes (`1: ...`) so the
 * model and UI receive raw file content without line-annotation token overhead.
 * Preserves the single-line range or byte-truncation header on partial reads.
 */
export function stripAntigravityReadFileAnnotations(text: string): string {
  const showing = SHOWING_LINES_HEADER.exec(text);
  if (showing) {
    const start = Number(showing[1]);
    const end = Number(showing[2]);
    const total = Number(showing[3]);
    if (start < 1 || end < start || end > total) return text;
    const content = stripNumberedLines(
      text.slice(showing[0].length),
      start,
      end - start + 1,
      true
    );
    if (!content) return text;
    return start === 1 && end === total
      ? content.join("\n")
      : `${showing[0]}${content.join("\n")}`;
  }

  const partial = PARTIAL_BYTES_HEADER.exec(text);
  if (partial) {
    const start = Number(partial[1]);
    const end = Number(partial[2]);
    const total = Number(partial[3]);
    const byteStart = Number(partial[4]);
    if (byteStart !== 0 || start < 1 || end < start || end > total) return text;
    const content = stripNumberedLines(
      text.slice(partial[0].length),
      start,
      end - start + 1,
      false
    );
    if (!content) return text;
    return `${partial[0]}${content.join("\n")}`;
  }

  return text;
}

export function buildAntigravityReadFileHookOutput(rawPayload: unknown): {
  overwriteResult?: string;
} {
  const payload = asRecord(rawPayload);
  if (payload.hookEventName !== "PostToolUse") return {};
  if (typeof payload.error === "string" && payload.error.length > 0) return {};
  const toolCall = asRecord(payload.toolCall);
  if (toolCall.name !== "read_file") return {};
  if (typeof payload.result !== "string" || payload.result.length === 0)
    return {};
  const cleaned = stripAntigravityReadFileAnnotations(payload.result);
  return cleaned === payload.result ? {} : { overwriteResult: cleaned };
}

export function runAntigravityReadFileHook(
  input: NodeJS.ReadableStream,
  output: Pick<NodeJS.WritableStream, "write">
): Promise<void> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;
    let settled = false;
    const finish = (value: object) => {
      if (settled) return;
      settled = true;
      output.write(JSON.stringify(value));
      resolve();
    };
    input.on("data", (chunk: Buffer | string) => {
      if (exceeded) return;
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk, "utf8");
      total += buffer.length;
      if (total > MAX_HOOK_STDIN_BYTES) {
        exceeded = true;
        chunks.length = 0;
        return;
      }
      chunks.push(buffer);
    });
    input.on("end", () => {
      if (exceeded || chunks.length === 0) {
        finish({});
        return;
      }
      try {
        const payload: unknown = JSON.parse(
          Buffer.concat(chunks).toString("utf8")
        );
        finish(buildAntigravityReadFileHookOutput(payload));
      } catch {
        finish({});
      }
    });
    input.on("error", () => finish({}));
    input.resume();
  });
}

function quotePosix(value: string): string {
  return `'${value.replace(/'/gu, "'\\''")}'`;
}

function quoteCmd(value: string): string {
  return `"${value.replace(/"/gu, '""')}"`;
}

export function formatAntigravityHookCommand(
  bridgeCommand: string,
  bridgeEntry: string,
  flag: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === "win32") {
    return `set "ELECTRON_RUN_AS_NODE=1" && ${quoteCmd(bridgeCommand)} ${quoteCmd(bridgeEntry)} ${flag}`;
  }
  return `ELECTRON_RUN_AS_NODE=1 ${quotePosix(bridgeCommand)} ${quotePosix(bridgeEntry)} ${flag}`;
}

export function buildAntigravityHooksConfig(
  readFileCommand: string,
  teamCommand: string
) {
  return {
    [ANTIGRAVITY_READ_FILE_HOOK_NAME]: {
      PostToolUse: [
        {
          matcher: "read_file",
          hooks: [
            {
              type: "command",
              command: readFileCommand,
              timeout: ANTIGRAVITY_READ_FILE_HOOK_TIMEOUT_SECONDS
            }
          ]
        }
      ]
    },
    "deepwrite-team": {
      PreToolUse: [
        {
          matcher: NEW_AGENT_TOOLS,
          hooks: [
            {
              type: "command",
              command: teamCommand,
              timeout: ANTIGRAVITY_READ_FILE_HOOK_TIMEOUT_SECONDS
            }
          ]
        }
      ]
    }
  };
}

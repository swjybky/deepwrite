export const TEST_ENVIRONMENT_ENV = "DEEPWRITE_TEST_ENV";

/** Set only by tools/dwtest for its isolated instance; packaged builds ignore it. */
export function isTestEnvironment(
  packaged: boolean,
  environment: NodeJS.ProcessEnv = process.env
): boolean {
  return !packaged && environment[TEST_ENVIRONMENT_ENV] === "1";
}

export interface RendererConsoleMessage {
  level: string;
  message: string;
  lineNumber: number;
  sourceId: string;
}

/**
 * Renderer console output never reaches the terminal; a test instance copies
 * it into `pnpm dev` output, the log the verification CLI reads.
 */
export function forwardRendererConsole(
  contents: {
    on(
      event: "console-message",
      listener: (event: RendererConsoleMessage) => void
    ): unknown;
  },
  write: (line: string) => void = (line) => process.stderr.write(line)
): void {
  contents.on("console-message", ({ level, message, lineNumber, sourceId }) => {
    const source = sourceId ? ` (${sourceId}:${lineNumber})` : "";
    write(`[renderer:${level}] ${message}${source}\n`);
  });
}

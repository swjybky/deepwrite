/** A failure the CLI reports as JSON with what to do next. */
export class CliError extends Error {
  constructor(code, message, { nextSteps = [], details, exitCode = 2 } = {}) {
    super(message);
    this.code = code;
    this.nextSteps = nextSteps;
    this.details = details;
    this.exitCode = exitCode;
  }
}

export function printResult(result) {
  process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
}

export function printError(error) {
  const known = error instanceof CliError;
  const body = {
    ok: false,
    error: {
      code: known ? error.code : "cli.unexpected",
      message: error.message,
      ...(known && error.nextSteps.length
        ? { nextSteps: error.nextSteps }
        : {}),
      ...(known && error.details ? { details: error.details } : {}),
      ...(known ? {} : { stack: error.stack?.split("\n").slice(0, 6) })
    }
  };
  process.stdout.write(`${JSON.stringify(body, null, 2)}\n`);
  return known ? error.exitCode : 1;
}

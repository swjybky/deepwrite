import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createStartupLog, safeShutdownDetails } from "./startup-log";

const directories: string[] = [];
function directory() {
  const path = mkdtempSync(join(tmpdir(), "deepwrite-startup-log-"));
  directories.push(path);
  return path;
}
afterEach(() =>
  directories
    .splice(0)
    .forEach((path) => rmSync(path, { recursive: true, force: true }))
);

describe("local startup diagnostics", () => {
  it("only records a positive safe integer for the renderer PID", () => {
    for (const rendererPid of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(safeShutdownDetails({ rendererPid })).toEqual({});
    }
    expect(safeShutdownDetails({ rendererPid: 13579 })).toEqual({
      rendererPid: 13579
    });
  });

  it("records safe error codes without copying exception messages, stacks or arbitrary fields", () => {
    const log = createStartupLog(directory());
    const error = Object.assign(
      new Error("https://example.test/?key=INVALID_TEST_CREDENTIAL"),
      { code: "EACCES", path: "/test/private-document" }
    );
    log.write("workspace.failed", { error });
    log.write("window.failed", {
      error: {
        code: "https://example.test/INVALID_TEST_CREDENTIAL",
        message: "test manuscript"
      }
    });
    log.write("renderer.gone", { reason: "crashed", exitCode: 3 });
    const text = readFileSync(log.path, "utf8");
    expect(text).toContain('"errorCode":"EACCES"');
    expect(text).not.toContain("https://");
    expect(text).not.toContain("INVALID_TEST_CREDENTIAL");
    expect(text).not.toContain("private-document");
    expect(text).not.toContain("test manuscript");
    expect(text).not.toContain('"stack"');
    expect(text).toContain('"reason":"crashed"');
  });

  it("rotates a large log while retaining one previous file", () => {
    const log = createStartupLog(directory());
    writeFileSync(log.path, "x".repeat(513 * 1024));
    writeFileSync(`${log.path}.previous`, "older test log");
    log.write("start");
    expect(readFileSync(`${log.path}.previous`, "utf8")).toHaveLength(
      513 * 1024
    );
    expect(readFileSync(log.path, "utf8")).toContain('"event":"start"');
  });

  it("never throws when the log directory is unusable", () => {
    const path = join(directory(), "file-not-directory");
    writeFileSync(path, "test");
    expect(() => createStartupLog(path).write("start")).not.toThrow();
  });
});

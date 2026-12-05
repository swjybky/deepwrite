import { describe, expect, it } from "vitest";
import {
  TEST_ENVIRONMENT_ENV,
  forwardRendererConsole,
  isTestEnvironment,
  type RendererConsoleMessage
} from "./test-environment";

describe("test environment", () => {
  it("is honored only by development builds", () => {
    const environment = { [TEST_ENVIRONMENT_ENV]: "1" };
    expect(isTestEnvironment(false, environment)).toBe(true);
    expect(isTestEnvironment(true, environment)).toBe(false);
    expect(isTestEnvironment(false, {})).toBe(false);
  });

  it("copies renderer console messages into the dev log", () => {
    let listener: ((event: RendererConsoleMessage) => void) | undefined;
    const lines: string[] = [];
    forwardRendererConsole(
      { on: (_event, next) => (listener = next) },
      (line) => lines.push(line)
    );
    listener?.({
      level: "error",
      message: "Uncaught TypeError: x is undefined",
      lineNumber: 12,
      sourceId: "http://localhost:5173/src/App.vue"
    });
    listener?.({
      level: "info",
      message: "[vite] connected.",
      lineNumber: 0,
      sourceId: ""
    });
    expect(lines).toEqual([
      "[renderer:error] Uncaught TypeError: x is undefined (http://localhost:5173/src/App.vue:12)\n",
      "[renderer:info] [vite] connected.\n"
    ]);
  });
});

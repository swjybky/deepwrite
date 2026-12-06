import { describe, expect, it } from "vitest";
import {
  REQUIRED_RUNTIME_FILES,
  validateRuntimeFiles
} from "../apps/desktop/scripts/package-runtime-files.mjs";

const entryCount = REQUIRED_RUNTIME_FILES.filter((file) =>
  file.endsWith(".js")
).length;

describe("packaged runtime inventory", () => {
  it("requires the remote MCP connector in the package", () => {
    const entry = "out/main/extras/external-relay/connector-entry.js";
    expect(() =>
      validateRuntimeFiles(
        REQUIRED_RUNTIME_FILES.filter((file) => file !== entry),
        () => ""
      )
    ).toThrow(entry);
  });
  it("requires the window icon in the packaged renderer directory", () => {
    expect(() =>
      validateRuntimeFiles(
        REQUIRED_RUNTIME_FILES.filter((file) => !file.endsWith("app-icon.png")),
        () => ""
      )
    ).toThrow("out/renderer/app-icon.png");
  });
  it("requires the nested worker entry in addition to the active utilities", () => {
    expect(() =>
      validateRuntimeFiles(
        REQUIRED_RUNTIME_FILES.filter(
          (file) => !file.includes("conversation-storage")
        ),
        () => ""
      )
    ).toThrow("conversation-storage/worker-entry.js");
  });
  it("follows relative shared chunks from the nested worker and rejects an omitted dependency", () => {
    const worker = "out/main/utilities/conversation-storage/worker-entry.js";
    const sources = new Map([
      [worker, 'import { Database } from "../../chunks/storage.js";'],
      ["out/main/chunks/storage.js", 'import "./codec.js";']
    ]);
    expect(() =>
      validateRuntimeFiles(
        REQUIRED_RUNTIME_FILES,
        (file) => sources.get(file) ?? ""
      )
    ).toThrow("out/main/chunks/storage.js");
    expect(() =>
      validateRuntimeFiles(
        [...REQUIRED_RUNTIME_FILES, "out/main/chunks/storage.js"],
        (file) => sources.get(file) ?? ""
      )
    ).toThrow("out/main/chunks/codec.js");
    expect(
      validateRuntimeFiles(
        [
          ...REQUIRED_RUNTIME_FILES,
          "out/main/chunks/storage.js",
          "out/main/chunks/codec.js"
        ],
        (file) => sources.get(file) ?? ""
      ).checkedModules
    ).toBe(entryCount + 2);
  });
  it("ignores documentation import examples while checking executable module edges", () => {
    expect(
      validateRuntimeFiles(
        REQUIRED_RUNTIME_FILES,
        () => "/** @param {import('./request').default} value */"
      ).checkedModules
    ).toBe(entryCount);
  });
});

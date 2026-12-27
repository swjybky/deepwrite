import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_READ_FILE_HOOK_FLAG,
  ANTIGRAVITY_READ_FILE_HOOK_NAME,
  buildAntigravityHooksConfig,
  buildAntigravityReadFileHookOutput,
  formatAntigravityHookCommand,
  runAntigravityReadFileHook,
  stripAntigravityReadFileAnnotations
} from "./antigravity-read-file";

describe("antigravity read_file annotation stripping", () => {
  it("strips header and line prefixes for full file reads", () => {
    const raw =
      "Showing lines 1-4 of 4\n1: ---\n2: name: demo\n3: \n4: 2: literal text";
    expect(stripAntigravityReadFileAnnotations(raw)).toBe(
      "---\nname: demo\n\n2: literal text"
    );
  });

  it("preserves range header while stripping per-line prefixes on partial line slices", () => {
    const raw = "Showing lines 5-7 of 20\n5: alpha\n6: \n7: beta\n";
    expect(stripAntigravityReadFileAnnotations(raw)).toBe(
      "Showing lines 5-7 of 20\nalpha\n\nbeta"
    );
  });

  it("preserves byte-truncation header while stripping per-line prefixes when ByteOffset is 0", () => {
    const header =
      "Partial read (lines 1-60 of 60). Showing bytes 0-46078 of 63581 in this line range, truncated at the 46080-byte limit. To read the rest of this line range, call this tool again with the same StartLine and EndLine and ByteOffset=46078.\n";
    const raw = `${header}1: P1: alpha\n2: P2: beta`;
    expect(stripAntigravityReadFileAnnotations(raw)).toBe(
      `${header}P1: alpha\nP2: beta`
    );
  });

  it("leaves non-zero ByteOffset slices, empty files, and literal numbered content untouched", () => {
    const nonZeroOffset =
      "Partial read (lines 1-60 of 60). Showing bytes 46078-63581 of 63581 in this line range.\n44: continued";
    expect(stripAntigravityReadFileAnnotations(nonZeroOffset)).toBe(
      nonZeroOffset
    );
    expect(stripAntigravityReadFileAnnotations("File is empty")).toBe(
      "File is empty"
    );
    expect(stripAntigravityReadFileAnnotations("1: literal source")).toBe(
      "1: literal source"
    );
    expect(
      stripAntigravityReadFileAnnotations(
        "Showing lines 1-2 of 2\n1: alpha\n3: beta"
      )
    ).toBe("Showing lines 1-2 of 2\n1: alpha\n3: beta");
  });

  it("builds PostToolUse overwriteResult only for successful annotated read_file calls", () => {
    expect(
      buildAntigravityReadFileHookOutput({
        hookEventName: "PostToolUse",
        error: "",
        toolCall: { name: "read_file", args: { Path: "materials/lore.md" } },
        result: "Showing lines 1-2 of 2\n1: # 设定\n2: 正文"
      })
    ).toEqual({ overwriteResult: "# 设定\n正文" });

    expect(
      buildAntigravityReadFileHookOutput({
        hookEventName: "PostToolUse",
        error: "file does not exist",
        toolCall: { name: "read_file" },
        result: "Showing lines 1-1 of 1\n1: alpha"
      })
    ).toEqual({});

    expect(
      buildAntigravityReadFileHookOutput({
        hookEventName: "PostToolUse",
        error: "",
        toolCall: { name: "edit_file" },
        result: "Showing lines 1-1 of 1\n1: alpha"
      })
    ).toEqual({});

    expect(
      buildAntigravityReadFileHookOutput({
        hookEventName: "PostToolUse",
        error: "",
        toolCall: { name: "read_file" },
        result: "File is empty"
      })
    ).toEqual({});
  });

  it("formats cross-platform hooks.json commands with safe path quoting", () => {
    const unixCmd = formatAntigravityHookCommand(
      "/Applications/DeepWrite's App/Electron",
      "/tmp/bridge entry.js",
      ANTIGRAVITY_READ_FILE_HOOK_FLAG,
      "darwin"
    );
    expect(unixCmd).toBe(
      `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepWrite'\\''s App/Electron' '/tmp/bridge entry.js' ${ANTIGRAVITY_READ_FILE_HOOK_FLAG}`
    );

    const winCmd = formatAntigravityHookCommand(
      "C:\\Program Files\\DeepWrite\\DeepWrite.exe",
      "C:\\Users\\Alice\\app\\bridge-entry.js",
      ANTIGRAVITY_READ_FILE_HOOK_FLAG,
      "win32"
    );
    expect(winCmd).toBe(
      `set "ELECTRON_RUN_AS_NODE=1" && "C:\\Program Files\\DeepWrite\\DeepWrite.exe" "C:\\Users\\Alice\\app\\bridge-entry.js" ${ANTIGRAVITY_READ_FILE_HOOK_FLAG}`
    );

    expect(buildAntigravityHooksConfig(unixCmd, "team")).toEqual({
      [ANTIGRAVITY_READ_FILE_HOOK_NAME]: {
        PostToolUse: [
          {
            matcher: "read_file",
            hooks: [
              {
                type: "command",
                command: unixCmd,
                timeout: 5
              }
            ]
          }
        ]
      },
      "deepwrite-team": {
        PreToolUse: [
          {
            matcher: "define_subagent|swarm|run_workflow",
            hooks: [{ type: "command", command: "team", timeout: 5 }]
          }
        ]
      }
    });
  });

  it("processes streamed PostToolUse stdin without trailing newline and fails open on malformed JSON", async () => {
    const input = new PassThrough();
    let out = "";
    const done = runAntigravityReadFileHook(input, {
      write(chunk: string | Uint8Array) {
        out +=
          typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
        return true;
      }
    });
    // Intentionally omit trailing newline to match agy PostToolUse stdin behavior.
    input.end(
      JSON.stringify({
        hookEventName: "PostToolUse",
        error: "",
        toolCall: {
          name: "read_file",
          args: { Path: ".agents/skills/demo/SKILL.md" }
        },
        result: "Showing lines 1-3 of 3\n1: ---\n2: name: demo\n3: ---"
      })
    );
    await done;
    expect(JSON.parse(out)).toEqual({
      overwriteResult: "---\nname: demo\n---"
    });

    const bad = new PassThrough();
    let badOut = "";
    const badDone = runAntigravityReadFileHook(bad, {
      write(chunk: string | Uint8Array) {
        badOut +=
          typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
        return true;
      }
    });
    bad.end("{not-json");
    await badDone;
    expect(badOut).toBe("{}");
  });
});

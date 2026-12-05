import { readFile, rename, writeFile } from "node:fs/promises";
import { readState } from "./instance.mjs";
import { CliError } from "./output.mjs";
import { insideEnv } from "./paths.mjs";

const ERROR_LINE =
  /\[renderer:error\]|\berror\b|Error:|Uncaught|Unhandled|ERR_|FATAL|panic/iu;
// electron-vite and Chromium chatter that says nothing about the app.
const NOISE = /DevTools listening|Autofill\.enable|Autofill\.setAddresses/u;

async function requireState(layout) {
  const state = await readState(layout);
  if (!state?.logFile) {
    throw new CliError("logs.unavailable", "这个环境还没有启动记录。", {
      nextSteps: ["运行 pnpm -s dwtest env start"]
    });
  }
  return state;
}

export async function markLog(layout, name) {
  if (!name) throw new CliError("cli.missing_name", "logs mark 需要一个名字。");
  const state = await requireState(layout);
  const size = Buffer.byteLength(await readFile(state.logFile, "utf8"));
  const next = { ...state, marks: { ...state.marks, [name]: size } };
  const path = insideEnv(layout, layout.stateFile);
  await writeFile(`${path}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
  return { mark: name, offset: size };
}

/** Lines after an optional mark; `errors` keeps only error-looking lines. */
export async function readLog(
  layout,
  { since, errors = false, tail = 80 } = {}
) {
  const state = await requireState(layout);
  let buffer = await readFile(state.logFile);
  if (since !== undefined) {
    const offset = state.marks?.[since];
    if (offset === undefined) {
      throw new CliError("logs.unknown_mark", `没有名为「${since}」的标记。`, {
        details: { marks: Object.keys(state.marks ?? {}) }
      });
    }
    buffer = buffer.subarray(offset);
  }
  let lines = buffer.toString("utf8").split("\n").filter(Boolean);
  if (errors) {
    lines = lines.filter((line) => ERROR_LINE.test(line) && !NOISE.test(line));
  }
  return {
    logFile: state.logFile,
    ...(since ? { since } : {}),
    ...(errors ? { clean: lines.length === 0 } : {}),
    lines: lines.slice(-Number(tail))
  };
}

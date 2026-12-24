// Runs the desktop launcher in this process and stops the instance once no
// dwtest command has used it for a while. launchd keeps instances alive after
// the agent that started them is gone, so nothing else would ever stop them.
// argv: <env name> <idle minutes> <launcher> [launcher arguments…]
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { callTool } from "./control.mjs";
import { idleFor, shouldStopIdle } from "./idle.mjs";
import { layoutFor } from "./paths.mjs";

const [name, minutes, launcher, ...launcherArgs] = process.argv.slice(2);
const layout = layoutFor(name);
const limitMs = Number(minutes) * 60_000;
const startedAt = Date.now();
const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));

async function activeRuns() {
  try {
    return (await callTool(layout, "get_app_status", {})).activeRunCount ?? 0;
  } catch {
    return 0;
  }
}

async function check() {
  const idleMs = await idleFor(layout, startedAt);
  if (
    idleMs >= limitMs &&
    shouldStopIdle({ idleMs, limitMs, activeRuns: await activeRuns() })
  ) {
    console.log(
      `[dwtest] 闲置 ${Math.round(idleMs / 60_000)} 分钟，自动关闭。`
    );
    // `env stop` saves first and escalates only when the app does not exit.
    spawn(process.execPath, [cli, "env", "stop", "--env", name], {
      detached: true,
      stdio: "ignore"
    }).unref();
    return;
  }
  // Sleep until the limit could next be reached instead of polling; while a
  // run holds the instance past it, look again after a quarter of the limit.
  schedule(idleMs < limitMs ? limitMs - idleMs : limitMs / 4);
}

function schedule(delayMs) {
  setTimeout(() => void check(), delayMs + 1_000).unref();
}

schedule(limitMs);
process.argv = [process.execPath, launcher, ...launcherArgs];
await import(pathToFileURL(launcher).href);

#!/usr/bin/env node
import { parseArgs } from "node:util";
import { callTool, waitIdle } from "./lib/control.mjs";
import { touchLastUsed } from "./lib/idle.mjs";
import { doctor, reset, seed, start, status, stop } from "./lib/instance.mjs";
import { markLog, readLog } from "./lib/logs.mjs";
import { CliError, printError, printResult } from "./lib/output.mjs";
import { layoutFor } from "./lib/paths.mjs";
import { runUi } from "./lib/ui.mjs";

const HELP = `DeepWrite 测试 CLI：在隔离实例上像用户一样操作 App。输出均为 JSON。
用法：pnpm -s dwtest <组> <命令> [参数]      全局：--env <名字>（默认 default）

env start [--timeout 毫秒] [--idle 分钟]
                               启动隔离实例（首次自动准备配置），等到可用；
                               闲置 60 分钟（没有任何 dwtest 命令）自动关闭
env doctor                     只读体检：进程、控制接口、界面、调试端口
env status                     实例状态
env stop                       停止本 CLI 启动的实例
env restart                    stop 后 start
env seed                       重新准备配置（实例需已停止）
env reset [--all]              清空作品和数据，保留配置；--all 连配置一起删

ui click|hover|wheel|drag|fill|wait|text|snapshot|screenshot|press|resize|reload|backup-paths|share-paths|export-paths|native-window|power-event
  --window <main|agent-teams|more-feature:功能ID>  选择操作的窗口，默认为 main
  定位：--role <角色> --name <可访问名> | --label | --text | --placeholder
        --dialog 只在最上层弹窗里找；--exact 精确匹配；--nth <序号>
  drag --to-role <目标角色> --to-name <目标可访问名> [--edge top|bottom]
  wheel --y=600            在目标上滚动鼠标滚轮，负数向上
  fill --value <文本>     wait [--gone]     press <按键，如 Meta+n>
  text [--max 4000]       snapshot [--out <路径>]     screenshot --out <路径>.png
  resize --width <像素> --height <像素>   调整窗口内容区尺寸（验证多宽度布局）
  native-window state|close|move [--x X --y Y]  核对原生窗口状态 / 发出原生关窗请求（不强制销毁）
  power-event lock-screen|unlock-screen|suspend|resume  仅对隔离实例模拟系统电源事件
  backup-paths [--save <路径>] [--open <路径>] [--clear]  预设本地备份测试对话框路径（限定在当前 env 内）
  share-paths [--save <路径>] [--open <路径>] [--clear]   预设作品迁移分享对话框路径（限定在当前 env 内）
  export-paths --save <文件> | --open <目录> | --clear   预设一次发布导出路径（限当前 env 内，60 秒有效）
  --out 是证据目录 ~/.deepwrite-verify/evidence/ 下的相对路径

app call <工具名> [--args '<JSON>'] [--timeout 毫秒]   经控制接口调用 App 工具
app wait-idle [--timeout 毫秒]                        等到没有进行中的智能体运行

logs [--errors] [--since <标记>] [--tail 80]     读实例日志
logs mark <标记>                                 记下当前日志位置
`;

const options = {
  env: { type: "string" },
  timeout: { type: "string" },
  idle: { type: "string" },
  all: { type: "boolean" },
  role: { type: "string" },
  "to-role": { type: "string" },
  "to-name": { type: "string" },
  edge: { type: "string" },
  name: { type: "string" },
  label: { type: "string" },
  text: { type: "string" },
  placeholder: { type: "string" },
  dialog: { type: "boolean" },
  exact: { type: "boolean" },
  nth: { type: "string" },
  value: { type: "string" },
  gone: { type: "boolean" },
  max: { type: "string" },
  window: { type: "string" },
  x: { type: "string" },
  y: { type: "string" },
  width: { type: "string" },
  height: { type: "string" },
  out: { type: "string" },
  save: { type: "string" },
  open: { type: "string" },
  clear: { type: "boolean" },
  args: { type: "string" },
  errors: { type: "boolean" },
  since: { type: "string" },
  tail: { type: "string" },
  help: { type: "boolean", short: "h" }
};

function parseJsonArgs(raw) {
  if (raw === undefined) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new CliError("cli.invalid_args", "--args 不是合法的 JSON。");
  }
}

async function run(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true });
  } catch (error) {
    throw new CliError("cli.invalid_flag", error.message, {
      nextSteps: ["运行 pnpm -s dwtest help"]
    });
  }
  const { values, positionals } = parsed;
  const [group, command, ...rest] = positionals;
  if (!group || group === "help" || values.help) {
    process.stdout.write(HELP);
    return undefined;
  }
  const layout = layoutFor(values.env);
  const timeoutMs = values.timeout ? Number(values.timeout) : undefined;
  const startOptions = {
    timeoutMs,
    idleMinutes: values.idle === undefined ? undefined : Number(values.idle)
  };
  const stops = group === "env" && (command === "stop" || command === "reset");
  if (!stops) await touchLastUsed(layout);

  if (group === "env") {
    switch (command) {
      case "start":
        return start(layout, startOptions);
      case "doctor":
        return doctor(layout);
      case "status":
        return status(layout);
      case "stop":
        return stop(layout);
      case "restart":
        return {
          stopped: await stop(layout),
          started: await start(layout, startOptions)
        };
      case "seed":
        if ((await status(layout)).running) {
          throw new CliError("env.running", "实例在运行，不能重新准备配置。", {
            nextSteps: ["先运行 pnpm -s dwtest env stop"]
          });
        }
        return seed(layout);
      case "reset":
        return reset(layout, { all: Boolean(values.all) });
    }
  }
  if (group === "ui" && command) {
    return runUi(layout, command, { ...values, _: rest });
  }
  if (group === "app" && command === "call" && rest[0]) {
    return {
      tool: rest[0],
      result: await callTool(layout, rest[0], parseJsonArgs(values.args), {
        timeoutMs: timeoutMs ?? 60_000
      })
    };
  }
  if (group === "app" && command === "wait-idle") {
    return waitIdle(layout, timeoutMs ?? 300_000);
  }
  if (group === "logs") {
    if (command === "mark") return markLog(layout, rest[0]);
    if (command === undefined) {
      return readLog(layout, {
        since: values.since,
        errors: Boolean(values.errors),
        tail: values.tail ?? 80
      });
    }
  }
  throw new CliError(
    "cli.unknown_command",
    `未知命令：${positionals.join(" ")}`,
    {
      nextSteps: ["运行 pnpm -s dwtest help"]
    }
  );
}

try {
  const result = await run(process.argv.slice(2));
  if (result !== undefined) printResult(result);
} catch (error) {
  process.exitCode = printError(error);
}

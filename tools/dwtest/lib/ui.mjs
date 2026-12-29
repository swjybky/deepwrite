import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright-core";
import { readState } from "./instance.mjs";
import { CliError } from "./output.mjs";
import { evidencePath, insideEnv } from "./paths.mjs";
import { fetchJson, isAlive } from "./processes.mjs";

const notRunning = (message, details) =>
  new CliError("ui.unavailable", message, {
    nextSteps: [
      "运行 pnpm -s dwtest env doctor",
      "没在运行时运行 pnpm -s dwtest env start"
    ],
    ...(details ? { details } : {})
  });

/** Closing a connectOverCDP browser only disconnects; the app keeps running. */
async function connect(layout, timeoutMs, windowKey) {
  const state = await readState(layout);
  if (!state?.cdpPort || !isAlive(state.launcherPid)) {
    throw notRunning("测试实例没在运行。");
  }
  let browser;
  try {
    browser = await chromium.connectOverCDP(
      `http://127.0.0.1:${state.cdpPort}`,
      {
        timeout: timeoutMs
      }
    );
  } catch (error) {
    throw notRunning("连不上测试实例的调试端口。", {
      reason: error.message.split("\n")[0]
    });
  }
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => {
      const url = new URL(candidate.url());
      return (
        ["file:", "http:", "https:"].includes(url.protocol) &&
        (url.searchParams.get("key") ?? "main") === windowKey
      );
    });
  if (!page) {
    await browser.close();
    throw notRunning("调试端口上没有应用窗口。");
  }
  page.setDefaultTimeout(timeoutMs);
  return { browser, page, state };
}

/** Accessible handles first: role + name, then label, text, placeholder. */
export function locate(page, options) {
  const scope = options.dialog ? page.getByRole("dialog").last() : page;
  const exact = Boolean(options.exact);
  let locator;
  if (options.role) {
    locator = scope.getByRole(options.role, {
      ...(options.name !== undefined ? { name: options.name } : {}),
      exact
    });
  } else if (options.label) {
    locator = scope.getByLabel(options.label, { exact });
  } else if (options.text) {
    locator = scope.getByText(options.text, { exact });
  } else if (options.placeholder) {
    locator = scope.getByPlaceholder(options.placeholder, { exact });
  } else {
    return undefined;
  }
  return options.nth === undefined ? locator : locator.nth(Number(options.nth));
}

function requireLocator(page, options) {
  const locator = locate(page, options);
  if (!locator) {
    throw new CliError("cli.missing_target", "缺少定位参数。", {
      nextSteps: ["用 --role R --name N，或 --label / --text / --placeholder"]
    });
  }
  return locator;
}

function describeTarget(options) {
  return Object.fromEntries(
    ["dialog", "role", "name", "label", "text", "placeholder", "nth", "exact"]
      .filter((key) => options[key] !== undefined)
      .map((key) => [key, options[key]])
  );
}

function translate(error, options) {
  const message = error.message.split("\n")[0];
  if (/strict mode violation/u.test(error.message)) {
    return new CliError("ui.ambiguous", "定位到多个元素。", {
      nextSteps: ["加 --dialog 限定在弹窗里，或加 --exact / --nth <序号>"],
      details: { target: describeTarget(options), reason: message }
    });
  }
  if (error.name === "TimeoutError") {
    return new CliError("ui.timeout", "等待元素超时。", {
      exitCode: 1,
      nextSteps: [
        "运行 pnpm -s dwtest ui snapshot 看当前界面上有什么",
        "被弹层挡住时先关闭弹层"
      ],
      details: { target: describeTarget(options), reason: message }
    });
  }
  return error;
}

async function save(layout, out, data) {
  const path = evidencePath(layout, out);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  return path;
}

/** Runs an expression in Main through the Node inspector; returns its value. */
async function evaluateInMain(inspectPort, expression, timeoutMs) {
  const targets = await fetchJson(`http://127.0.0.1:${inspectPort}/json/list`);
  const url = Array.isArray(targets)
    ? targets[0]?.webSocketDebuggerUrl
    : undefined;
  if (!url) return undefined;
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const reply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data));
        if (message.id !== 1) return;
        clearTimeout(timer);
        resolve(message);
      });
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: {
            // `require` comes from the inspector's command-line API; Main is ESM.
            expression,
            includeCommandLineAPI: true,
            awaitPromise: true,
            returnByValue: true
          }
        })
      );
    });
    return reply.result?.result?.value;
  } catch {
    return undefined;
  } finally {
    socket.close();
  }
}

function nativeWindow(windowKey) {
  return `require("electron").BrowserWindow.getAllWindows().find(w => !w.isDestroyed() &&
    (new URL(w.webContents.getURL()).searchParams.get("key") ?? "main") === ${JSON.stringify(windowKey)})`;
}

/** Main's capturePage works even when macOS stopped painting the window. */
async function captureInMain(inspectPort, timeoutMs, windowKey) {
  const value = await evaluateInMain(
    inspectPort,
    `(async () => {
      const win = ${nativeWindow(windowKey)};
      if (!win) throw new Error("no visible window");
      const image = await win.webContents.capturePage(undefined, { stayHidden: true });
      return image.toPNG().toString("base64");
    })()`,
    timeoutMs
  );
  return typeof value === "string" ? Buffer.from(value, "base64") : undefined;
}

export function resolveBackupDialogPaths(
  layout,
  options,
  command = "backup-paths"
) {
  if (options.clear) {
    return { savePath: null, openPath: null };
  }
  const payload = {};
  if (options.save !== undefined) {
    payload.savePath = insideEnv(
      layout,
      resolve(layout.envRoot, String(options.save))
    );
  }
  if (options.open !== undefined) {
    payload.openPath = insideEnv(
      layout,
      resolve(layout.envRoot, String(options.open))
    );
  }
  if (Object.keys(payload).length === 0) {
    throw new CliError(
      "cli.missing_args",
      `${command} 需要 --save <路径>、--open <路径> 或 --clear。`,
      {
        nextSteps: [
          `例如：pnpm -s dwtest ui ${command} --save backups/test.zip`
        ]
      }
    );
  }
  return payload;
}

export async function runUi(layout, command, options) {
  const timeoutMs = Number(options.timeout ?? 15_000);
  const windowKey = options.window ?? "main";
  const { browser, page, state } = await connect(layout, timeoutMs, windowKey);
  try {
    const target = describeTarget(options);
    switch (command) {
      case "hover":
        await requireLocator(page, options).hover();
        return { hovered: target };
      case "wheel": {
        const deltaY = Number(options.y);
        if (!Number.isFinite(deltaY) || !deltaY)
          throw new CliError(
            "cli.invalid_args",
            "wheel 需要非零滚动量，例如 --y=-600。"
          );
        await requireLocator(page, options).hover();
        await page.mouse.wheel(0, deltaY);
        return { wheeled: target, deltaY };
      }
      case "click":
        await requireLocator(page, options).click();
        return { clicked: target };
      case "drag": {
        if (
          !options["to-role"] ||
          !options["to-name"] ||
          (options.edge && !["top", "bottom"].includes(options.edge))
        ) {
          throw new CliError(
            "cli.invalid_args",
            "drag 需要 --to-role 和 --to-name，可用 --edge top 或 bottom 指定落点。"
          );
        }
        const destination = {
          role: options["to-role"],
          name: options["to-name"],
          exact: options.exact
        };
        const to = requireLocator(page, destination);
        const bounds = options.edge ? await to.boundingBox() : null;
        await requireLocator(page, options).dragTo(
          to,
          bounds
            ? {
                targetPosition: {
                  x: bounds.width / 2,
                  y: bounds.height * (options.edge === "top" ? 0.25 : 0.75)
                }
              }
            : {}
        );
        return { dragged: target, to: destination, edge: options.edge };
      }
      case "fill":
        if (options.value === undefined) {
          throw new CliError("cli.missing_value", "fill 需要 --value。");
        }
        await requireLocator(page, options).fill(String(options.value));
        return { filled: target, value: options.value };
      case "press": {
        const key = options._[0];
        if (!key)
          throw new CliError(
            "cli.missing_key",
            "press 需要按键，例如 Meta+n。"
          );
        const locator = locate(page, options);
        await (locator ? locator.press(key) : page.keyboard.press(key));
        return { pressed: key, ...(locator ? { on: target } : {}) };
      }
      case "wait": {
        const state = options.gone ? "hidden" : "visible";
        await requireLocator(page, options).first().waitFor({ state });
        return { waited: target, state };
      }
      case "text": {
        const locator = locate(page, options) ?? page.locator("body");
        const text = await locator.first().innerText();
        const max = Number(options.max ?? 4_000);
        return { text: text.slice(0, max), truncated: text.length > max };
      }
      case "snapshot": {
        const locator = locate(page, options) ?? page.locator("body");
        const snapshot = await locator.first().ariaSnapshot();
        if (options.out) {
          return { path: await save(layout, options.out, snapshot) };
        }
        return { snapshot: snapshot.split("\n") };
      }
      case "screenshot": {
        if (!options.out) {
          throw new CliError(
            "cli.missing_out",
            "screenshot 需要 --out <证据目录下的相对路径>.png。"
          );
        }
        const locator = locate(page, options);
        const image = locator
          ? await locator.first().screenshot()
          : ((await captureInMain(state.inspectPort, timeoutMs, windowKey)) ??
            (await page.screenshot()));
        return { path: await save(layout, options.out, image) };
      }
      case "resize": {
        const width = Number(options.width);
        const height = Number(options.height);
        if (!(width >= 400) || !(height >= 300)) {
          throw new CliError(
            "cli.missing_args",
            "resize 需要 --width 和 --height（窗口内容区像素）。",
            {
              nextSteps: [
                "例如：pnpm -s dwtest ui resize --width 1200 --height 800"
              ]
            }
          );
        }
        const size = await evaluateInMain(
          state.inspectPort,
          `(() => {
            const win = ${nativeWindow(windowKey)};
            if (!win) return null;
            if (win.isMaximized()) win.unmaximize();
            // Small screens lower the minimum below 1120; emulate that.
            const [minWidth, minHeight] = win.getMinimumSize();
            win.setMinimumSize(Math.min(minWidth, ${width}), Math.min(minHeight, ${height}));
            win.setContentSize(${width}, ${height});
            return win.getContentSize();
          })()`,
          timeoutMs
        );
        if (!Array.isArray(size)) {
          throw new CliError("ui.resize_failed", "没有找到可见窗口。");
        }
        await page.waitForTimeout(300);
        return { contentSize: { width: size[0], height: size[1] } };
      }
      case "power-event": {
        const event = options._[0];
        if (
          !["lock-screen", "unlock-screen", "suspend", "resume"].includes(event)
        )
          throw new CliError(
            "cli.invalid_args",
            "power-event 支持 lock-screen、unlock-screen、suspend 或 resume。"
          );
        const emitted = await evaluateInMain(
          state.inspectPort,
          `(() => {
            if (process.env.DEEPWRITE_TEST_ENV !== "1" ||
                process.env.DEEPWRITE_DEV_USER_DATA !== ${JSON.stringify(layout.profile)})
              return false;
            require("electron").powerMonitor.emit(${JSON.stringify(event)});
            return true;
          })()`,
          timeoutMs
        );
        if (!emitted) throw notRunning("不能向当前隔离实例发送电源事件。");
        return { event };
      }
      case "native-window": {
        const action = options._[0] ?? "state";
        const x = Number(options.x),
          y = Number(options.y);
        if (
          !["state", "close", "move"].includes(action) ||
          (action === "move" &&
            (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)))
        ) {
          throw new CliError(
            "cli.invalid_args",
            "native-window 支持 state、close 或 move --x X --y Y。"
          );
        }
        const result = await evaluateInMain(
          state.inspectPort,
          `(() => {
            const { BrowserWindow, Menu } = require("electron");
            if (process.env.DEEPWRITE_TEST_ENV !== "1" ||
                process.env.DEEPWRITE_DEV_USER_DATA !== ${JSON.stringify(layout.profile)})
              return null;
            const win = ${nativeWindow(windowKey)};
            if (!win) return null;
            if (${JSON.stringify(action)}==="move") win.setPosition(${x},${y});
            const state = { bounds:win.getBounds(), alwaysOnTop:win.isAlwaysOnTop(), focused:win.isFocused(),
              parent:win.getParentWindow()?.id??null, count:BrowserWindow.getAllWindows().length, pid: process.pid, id: win.id, visible: win.isVisible(),
              minimized: win.isMinimized(),
              quitRole: Menu.getApplicationMenu()?.items.some(item =>
                item.submenu?.items.some(child => child.role === "quit")) ?? false };
            // BrowserWindow.close() is the native close-button operation, not a
            // renderer setter or forced destroy. It invokes the production close guards.
            if (${JSON.stringify(action)} === "close") setImmediate(() => win.close());
            return state;
          })()`,
          timeoutMs
        );
        if (!result) throw notRunning("找不到当前隔离实例的原生窗口。");
        return { action, window: result };
      }
      case "reload":
        await page.reload({ waitUntil: "domcontentloaded" });
        return { reloaded: page.url() };
      case "export-paths": {
        const paths = resolveBackupDialogPaths(layout, options, command);
        const { savePath, openPath } = paths;
        if (savePath && openPath) {
          throw new CliError(
            "cli.invalid_args",
            "一次只能预设一个导出文件或目录。"
          );
        }
        if (savePath || openPath) {
          await mkdir(savePath ? dirname(savePath) : openPath, {
            recursive: true
          });
        }
        // Substitute only the native picker, once, in this CLI's isolated Main.
        const ready = await evaluateInMain(
          state.inspectPort,
          `(() => {
            if (process.env.DEEPWRITE_TEST_ENV !== "1" ||
                process.env.DEEPWRITE_DEV_USER_DATA !== ${JSON.stringify(layout.profile)})
              return false;
            const { dialog } = require("electron");
            const { savePath, openPath } = ${JSON.stringify(paths)};
            const key = Symbol.for("dwtest.restoreExportDialog");
            dialog[key]?.();
            if (!savePath && !openPath) return true;
            const method = savePath ? "showSaveDialog" : "showOpenDialog";
            const original = dialog[method];
            const restore = () => {
              clearTimeout(timer);
              dialog[method] = original;
              delete dialog[key];
            };
            const timer = setTimeout(restore, 60000);
            dialog[key] = restore;
            dialog[method] = async (...args) => {
              const picker = args.at(-1);
              const match = savePath
                ? picker.filters?.some(f => f.extensions.some(ext => savePath.toLowerCase().endsWith("." + ext)))
                : picker.properties?.includes("openDirectory");
              if (!match) return original.apply(dialog, args);
              restore();
              return savePath ? { canceled: false, filePath: savePath }
                : { canceled: false, filePaths: [openPath] };
            };
            return true;
          })()`,
          timeoutMs
        );
        if (!ready) throw notRunning("无法预设当前隔离实例的导出路径。");
        return { exportPaths: paths };
      }
      case "backup-paths":
      case "share-paths": {
        const payload = resolveBackupDialogPaths(layout, options, command);
        const service = command === "share-paths" ? "bookShare" : "localBackup";
        if (payload.savePath) {
          await mkdir(dirname(payload.savePath), { recursive: true });
        }
        await page.evaluate(
          async ({ service, input }) => {
            const api = globalThis.deepwrite?.[service]?.setTestDialogPaths;
            if (typeof api !== "function") {
              throw new Error(
                `window.deepwrite.${service}.setTestDialogPaths 不可用`
              );
            }
            await api(input);
          },
          { service, input: payload }
        );
        return service === "bookShare"
          ? { sharePaths: payload }
          : { backupPaths: payload };
      }
      default:
        throw new CliError(
          "cli.unknown_command",
          `未知的 ui 命令：${command}`,
          {
            nextSteps: ["运行 pnpm -s dwtest help"]
          }
        );
    }
  } catch (error) {
    throw translate(error, options);
  } finally {
    await browser.close();
  }
}

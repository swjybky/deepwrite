import { app, screen, type BrowserWindow } from "electron";
import type {
  AppearanceSettings,
  DetachedWindowKey,
  DetachedWindowSummary
} from "@deepwrite/contracts";
import { createDesktopWindow } from "./create-desktop-window";
import {
  detachedWindowPlacement,
  DetachedWindowStateStore
} from "./detached-window-state-store";
import type { StartupLog } from "./startup-log";
import type { TrustedWindowRegistry } from "./trusted-window-registry";

interface Options {
  registry: TrustedWindowRegistry;
  log: StartupLog;
  getMainWindow(): BrowserWindow | undefined;
  getAppearance(): AppearanceSettings;
  onCreated(window: BrowserWindow): void;
  onChange(windows: DetachedWindowSummary[]): void;
  beforeClose(
    window: BrowserWindow,
    key: DetachedWindowKey,
    restore: boolean
  ): Promise<{ approved: boolean; teamId?: string | undefined }>;
  onReturn(key: DetachedWindowKey, teamId?: string): void | Promise<void>;
}
interface ManagedWindow {
  window: BrowserWindow;
  closing?: Promise<boolean>;
}

export class DetachedWindowManager {
  private readonly windows = new Map<DetachedWindowKey, ManagedWindow>();
  private store?: DetachedWindowStateStore;

  constructor(private readonly options: Options) {}

  getWindow(key: DetachedWindowKey): BrowserWindow | undefined {
    const window = this.windows.get(key)?.window;
    return window && !window.isDestroyed() ? window : undefined;
  }

  list(): DetachedWindowSummary[] {
    const result: DetachedWindowSummary[] = [];
    for (const [key, { window }] of this.windows)
      if (!window.isDestroyed())
        result.push({ key, alwaysOnTop: window.isAlwaysOnTop() });
    return result;
  }

  focus(key: DetachedWindowKey): boolean {
    const window = this.getWindow(key);
    if (!window) return false;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return true;
  }

  setAlwaysOnTop(key: DetachedWindowKey, value: boolean): boolean {
    const window = this.getWindow(key);
    if (!window) return false;
    window.setAlwaysOnTop(value);
    this.publish();
    return true;
  }

  open(key: DetachedWindowKey, teamId?: string): BrowserWindow {
    const existing = this.getWindow(key);
    if (existing) {
      this.focus(key);
      return existing;
    }
    const store = (this.store ??= new DetachedWindowStateStore(
      app.getPath("userData")
    ));
    const main = this.options.getMainWindow();
    const primary = screen.getPrimaryDisplay().workArea;
    const mainBounds = main && !main.isDestroyed() ? main.getBounds() : primary;
    const host = screen.getDisplayMatching(mainBounds);
    const others = screen
      .getAllDisplays()
      .filter((display) => display.id !== host.id);
    const { bounds, maximized } = detachedWindowPlacement(
      key,
      store.get(key),
      mainBounds,
      host.workArea,
      primary,
      others.map((display) => display.workArea)
    );
    const window = createDesktopWindow(
      this.options.getAppearance(),
      {
        log: this.options.log,
        fail: (error) => {
          this.options.log.write("detached.load.failed", { error });
          if (!window.isDestroyed()) window.destroy();
        }
      },
      { key, teamId, bounds }
    );
    this.windows.set(key, { window });
    this.options.registry.register(window, key);
    const remember = () => {
      if (!window.isDestroyed() && !window.isMinimized())
        store.remember(key, {
          ...window.getNormalBounds(),
          maximized: window.isMaximized()
        });
    };
    window.on("move", remember);
    window.on("resize", remember);
    window.on("maximize", remember);
    window.on("unmaximize", remember);
    window.on("close", (event) => {
      event.preventDefault();
      void this.requestClose(key, "close");
    });
    window.once("closed", () => {
      void store.flush();
      if (this.windows.get(key)?.window !== window) return;
      this.windows.delete(key);
      this.publish();
    });
    this.options.onCreated(window);
    if (maximized) window.maximize();
    this.publish();
    return window;
  }

  private publish(): void {
    this.options.onChange(this.list());
  }

  returnToMain(key: DetachedWindowKey): Promise<boolean> {
    return this.requestClose(key, "return");
  }

  private requestClose(
    key: DetachedWindowKey,
    action: "close" | "return" | "prepare-quit"
  ): Promise<boolean> {
    const entry = this.windows.get(key);
    if (!entry || entry.window.isDestroyed()) return Promise.resolve(false);
    if (entry.closing) return entry.closing;
    const { window } = entry;
    entry.closing = this.options
      .beforeClose(window, key, action === "return")
      .then(async (result) => {
        if (!result.approved || window.isDestroyed()) return false;
        if (action === "prepare-quit") return true;
        await this.destroy(key, window);
        if (action === "return")
          await this.options.onReturn(key, result.teamId);
        return true;
      })
      .catch((error: unknown) => {
        this.options.log.write("detached.close.failed", { error });
        return false;
      })
      .finally(() => {
        delete entry.closing;
      });
    return entry.closing;
  }

  private async destroy(key: DetachedWindowKey, window: BrowserWindow) {
    if (window.isDestroyed()) return;
    if (!window.isMinimized())
      this.store?.remember(key, {
        ...window.getNormalBounds(),
        maximized: window.isMaximized()
      });
    const closed = new Promise<void>((resolve) =>
      window.once("closed", () => resolve())
    );
    window.destroy();
    await closed;
    if (!this.windows.size) await this.store?.flush();
  }

  async closeAll(): Promise<boolean> {
    // A later cancellation must preserve earlier windows and their approved drafts.
    const paused: BrowserWindow[] = [];
    try {
      for (const [key, { window }] of this.windows) {
        if (!(await this.requestClose(key, "prepare-quit"))) return false;
        if (!window.isDestroyed() && window.isEnabled()) {
          window.setEnabled(false);
          paused.push(window);
        }
      }
      await this.destroyAll();
      return true;
    } finally {
      for (const window of paused)
        if (!window.isDestroyed()) window.setEnabled(true);
    }
  }

  async destroyAll(): Promise<void> {
    await Promise.all(
      Array.from(this.windows, ([key, { window }]) => this.destroy(key, window))
    );
    await this.store?.flush();
  }
}

import type { BrowserWindow } from "electron";

/** Load the local build when the development server is unavailable at startup. */
export async function loadWindowRenderer(
  window: Pick<BrowserWindow, "loadURL" | "loadFile" | "isDestroyed">,
  indexPath: string,
  developmentUrl?: string,
  query?: Record<string, string>
): Promise<void> {
  if (developmentUrl) {
    try {
      if (query) {
        const url = new URL(developmentUrl);
        for (const [name, value] of Object.entries(query))
          url.searchParams.set(name, value);
        await window.loadURL(url.href);
      } else await window.loadURL(developmentUrl);
      return;
    } catch {
      if (window.isDestroyed()) return;
      // The built renderer uses the same validated preload bridge.
    }
  }
  if (window.isDestroyed()) return;
  if (query) await window.loadFile(indexPath, { query });
  else await window.loadFile(indexPath);
}

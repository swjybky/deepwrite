import type { DetachedWindowKey } from "@deepwrite/contracts";
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from "electron";

type Sender = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;
type Role = "main" | DetachedWindowKey;

export class TrustedWindowRegistry {
  private readonly windows = new Map<
    WebContents,
    { window: BrowserWindow; role: Role }
  >();

  register(window: BrowserWindow, role: Role): void {
    const contents = window.webContents;
    this.windows.set(contents, { window, role });
    window.once("closed", () => this.windows.delete(contents));
  }

  hasContents(contents: WebContents): boolean {
    const entry = this.windows.get(contents);
    return (
      !!entry &&
      !entry.window.isDestroyed() &&
      !contents.isDestroyed() &&
      entry.window.webContents === contents
    );
  }

  resolve(event: Sender) {
    const { sender, senderFrame } = event;
    if (
      !this.hasContents(sender) ||
      !senderFrame ||
      senderFrame !== sender.mainFrame
    )
      return;
    return this.windows.get(sender);
  }

  isTrustedSender(
    event: Sender,
    access: "main-only" | "all-trusted" = "all-trusted"
  ): boolean {
    const entry = this.resolve(event);
    return !!entry && (access === "all-trusted" || entry.role === "main");
  }
}

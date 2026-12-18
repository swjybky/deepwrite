import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { writeTextFileDurable } from "@deepwrite/shared/node";
import { readdir } from "node:fs/promises";
import { z } from "zod";
import { BookFolder } from "./path-guard";
import { json, type Book } from "./projection";
import { ExternalControlError } from "../external-control/errors";
const request = z.object({
  id: z.string().optional(),
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({})
});
export class FileQueueBridge {
  private timer?: NodeJS.Timeout;
  private fallback?: NodeJS.Timeout;
  private heartbeat?: NodeJS.Timeout;
  private watcher?: FSWatcher;
  private online = false;
  private busy = false;
  private writes = Promise.resolve();
  private readonly receipts: BookFolder;
  constructor(
    readonly folder: BookFolder,
    readonly book: Book,
    private metadata: () => Record<string, unknown>,
    private dispatch: (
      tool: string,
      args: Record<string, unknown>
    ) => Promise<{
      result: unknown;
      virtualPath?: string | undefined;
      syncFlushed?: boolean;
    }>,
    stateDir: string
  ) {
    this.receipts = new BookFolder(join(stateDir, "receipts"));
  }
  status() {
    const { bookId, title: bookTitle, bookType } = this.book;
    const state = this.online ? "online" : "offline";
    this.writes = this.writes
      .catch(() => {})
      .then(() =>
        this.folder.write(
          "tasks/status.json",
          json({
            protocolVersion: 1,
            bookId,
            bookTitle,
            bookType,
            pid: process.pid,
            updatedAt: new Date().toISOString(),
            ...this.metadata(),
            state,
            syncState: state === "online" ? "watching" : "paused"
          })
        )
      );
    return this.writes;
  }
  async start() {
    await this.folder.mkdir("tasks/inbox");
    await this.folder.mkdir("tasks/outbox");
    this.online = true;
    await this.status();
    if (!this.online) return;
    const scan = () => void this.consume().catch(console.warn);
    try {
      this.watcher = watch(await this.folder.checked("tasks/inbox"), () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(scan, 20);
      });
      this.watcher.on("error", () => this.watcher?.close());
    } catch {
      /* Polling covers an exhausted watch limit. */
    }
    this.fallback = setInterval(scan, 500);
    this.heartbeat = setInterval(
      () => void this.status().catch(console.warn),
      5000
    );
    scan();
  }
  async consume() {
    if (this.busy || !this.online) return;
    this.busy = true;
    try {
      for (const name of await readdir(
        await this.folder.checked("tasks/inbox")
      )) {
        if (!this.online) return;
        if (!/^[a-zA-Z0-9_-]{1,100}\.json$/u.test(name)) continue;
        const id = name.slice(0, -5),
          input = "tasks/inbox/" + name,
          output = "tasks/outbox/" + name;
        if ((await this.folder.read(output)) === null) {
          let response = await this.receipts.read(name);
          if (response === null) {
            const receipt = await this.receipts.checked(name);
            // A crash between dispatch and receipt persistence has an unknown
            // outcome. Never replay that request automatically on restart.
            await writeTextFileDurable(
              receipt,
              json({
                id,
                error: {
                  code: "bridge.outcome_unknown",
                  message: "Check the work before retrying this request."
                },
                syncFlushed: false
              })
            );
            response = json(await this.execute(id, input));
            await writeTextFileDurable(receipt, response);
          }
          await this.folder.write(output, response);
        }
        await this.folder.remove(input);
        await this.receipts.remove(name);
      }
    } finally {
      this.busy = false;
    }
  }
  private async execute(id: string, input: string) {
    try {
      const data = request.parse(
        JSON.parse((await this.folder.read(input)) ?? "")
      );
      if (data.id && data.id !== id) throw Error("Mismatched request id");
      if (!this.online) throw Error("bridge.app_offline");
      const outcome = await this.dispatch(data.tool, data.args);
      return { id, syncFlushed: true, ...outcome };
    } catch (e) {
      return {
        id,
        error: {
          code: e instanceof ExternalControlError ? e.code : "bridge.failed",
          message: String(e)
        },
        syncFlushed: false
      };
    }
  }
  stop() {
    this.online = false;
    this.watcher?.close();
    clearTimeout(this.timer);
    clearInterval(this.fallback);
    clearInterval(this.heartbeat);
    return this.status();
  }
}

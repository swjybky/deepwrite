import { join } from "node:path";
import { it, expect, vi } from "vitest";
import {
  createEnvelope,
  type VirtualDirectoryBookPreview,
  type VirtualDirectoryCommand
} from "@deepwrite/contracts";
import { fixture } from "./test-support";
import { VirtualDirectoryService } from "./service";

it("opens and previews a mapped book while a slow sync holds the queue", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
  let hold: Promise<void> | undefined;
  let release!: () => void;
  const external = {
    ...f.external,
    call: async (...args: Parameters<typeof f.external.call>) => {
      if (args[0] === "list_works" && hold) await hold;
      return f.external.call(...args);
    }
  };
  const service = new VirtualDirectoryService({
    external,
    ...f.limits,
    limits: async () => f.limits,
    defaultRootPath: root,
    activeRun: () => false,
    presetsEnabled: () => false,
    publish: vi.fn(),
    appVersion: "test"
  });
  const run = (name: string, payload: Record<string, unknown> = {}) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    );
  const bookId = f.book.bookId;
  try {
    await run("setEnabled", { enabled: true });
    await run("addBooks", { bookIds: [bookId] });
    hold = new Promise((resolve) => (release = resolve));
    let synced = false;
    const sync = run("syncBook", { bookId }).then(() => (synced = true));

    expect(await run("openBookFolder", { bookId })).toBe(join(root, "Rain"));
    expect(await run("openRootFolder")).toBe(root);
    const preview = (await run("previewBook", {
      bookId
    })) as VirtualDirectoryBookPreview;
    expect(
      preview.groups.flatMap((g) => g.files.map((file) => file.path))
    ).toContain("README.md");
    expect(synced).toBe(false);

    release();
    await sync;
    expect(synced).toBe(true);
  } finally {
    release?.();
    await service.stop();
    await f.cleanup();
  }
}, 30000);

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import {
  createEnvelope,
  type VirtualDirectoryBookPreview,
  type VirtualDirectoryCommand,
  type VirtualDirectoryOverview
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

it("resumes a book whose sync record was zero-filled and keeps the folder edit", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
  const make = () =>
    new VirtualDirectoryService({
      external: f.external,
      ...f.limits,
      limits: async () => f.limits,
      defaultRootPath: root,
      activeRun: () => false,
      presetsEnabled: () => false,
      publish: vi.fn(),
      appVersion: "test"
    });
  let service = make();
  const run = (name: string, payload: Record<string, unknown> = {}) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    ) as Promise<VirtualDirectoryOverview>;
  const bookId = f.book.bookId;
  try {
    await run("setEnabled", { enabled: true });
    await run("addBooks", { bookIds: [bookId] });
    await service.stop();

    const states = join(f.userDataPath, "virtual-directory");
    const [dir] = (await readdir(states, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory()
    );
    const record = join(states, dir!.name, "sync-state.json");
    const zeros = Buffer.alloc((await readFile(record)).length);
    await writeFile(record, zeros);
    const draft = join(root, "Rain", "book", "draft");
    const [section] = (await readdir(draft)).filter(
      (name) => name.endsWith(".md") && !name.endsWith(".state.md")
    );
    await writeFile(join(draft, section!), "Edited while disconnected");

    service = make();
    await service.start();
    const [entry] = (await run("overview")).mappedBooks;
    expect(entry).toMatchObject({ status: "warning", error: undefined });
    const { relPath, conflictCopyRelPath } = entry!.conflict!;
    expect(relPath).toBe("book/draft/" + section);
    expect(
      await readFile(join(root, "Rain", conflictCopyRelPath), "utf8")
    ).toBe("Edited while disconnected");
    expect(
      await readFile(join(states, dir!.name, "sync-state.corrupt.json"))
    ).toEqual(zeros);
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);

it("falls back to a safe default root candidate and keeps overview and setEnabled aligned", async () => {
  const f = await fixture();
  const fakeHome = join(f.root, "fake-home");
  const fakeDocs = join(fakeHome, "Documents");
  await mkdir(fakeDocs, { recursive: true });
  let workspaceDirectory = fakeDocs;
  const primaryDefault = join(fakeDocs, "DeepWrite-Virtual");
  const fallbackDefault = join(fakeHome, "DeepWrite-Virtual");

  const service = new VirtualDirectoryService({
    external: f.external,
    ...f.limits,
    limits: async () => ({
      ...f.limits,
      workspaceDirectory,
      home: fakeHome
    }),
    defaultRootPath: primaryDefault,
    defaultRootCandidates: [primaryDefault, fallbackDefault],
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
    ) as Promise<VirtualDirectoryOverview>;
  try {
    const initial = await run("overview");
    expect(initial.enabled).toBe(false);
    expect(initial.defaultRootPath).toBe(fallbackDefault);
    expect(initial.rootPath).toBe(fallbackDefault);
    expect(await service.dialogDefaultRootPath()).toBe(fakeHome);

    const enabled = await run("setEnabled", { enabled: true });
    expect(enabled.enabled).toBe(true);
    expect(enabled.defaultRootPath).toBe(fallbackDefault);
    expect(enabled.rootPath).toBe(fallbackDefault);

    // Disable and move workspace to cover all candidates: enabling rejects with structured code,
    // and choosing an independent root unlocks enabling.
    await run("setEnabled", { enabled: false });
    workspaceDirectory = fakeHome;
    await expect(run("setEnabled", { enabled: true })).rejects.toMatchObject({
      code: "virtualDirectory.root.overlaps_workspace"
    });

    const independent = join(f.root, "external-vdir");
    const updated = await run("setRootPath", { rootPath: independent });
    expect(updated.rootPath).toBe(independent);
    const reenabled = await run("setEnabled", { enabled: true });
    expect(reenabled.enabled).toBe(true);
    expect(reenabled.rootPath).toBe(independent);
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);

import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudBackupService } from "./service";
import type { CloudBackupObjectStore } from "./api-client";
import { CLOUD_BACKUP_QUOTA_BYTES } from "@deepwrite/contracts";
import { packBackupSnapshot, snapshotObjectKeys } from "./packager";
import { createZip, readZip } from "@deepwrite/shared/node";
import { restoreBackupFiles } from "../../utilities/backup-restore";
import { listBackupProjectRegistrations } from "../../utilities/backup-inventory";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

it("refuses to restore through a linked project directory before writing any files", async () => {
  const root = await mkdtemp(join(tmpdir(), "backup-linked-directory-"));
  roots.push(root);
  const projectDirectory = join(root, "book");
  const outside = join(root, "other");
  await mkdir(projectDirectory);
  await mkdir(outside);
  await symlink(outside, join(projectDirectory, "images"), "junction");
  await writeFile(join(projectDirectory, "chapter.md"), "original");
  await expect(
    restoreBackupFiles({
      target: { mode: "replace", projectDirectory },
      files: [
        {
          relativePath: "chapter.md",
          contentBase64: Buffer.from("new").toString("base64")
        },
        { relativePath: "images/cover.png", contentBase64: "" }
      ]
    })
  ).rejects.toThrow("符号链接");
  await expect(
    readFile(join(projectDirectory, "chapter.md"), "utf8")
  ).resolves.toBe("original");
  await expect(readFile(join(outside, "cover.png"))).rejects.toMatchObject({
    code: "ENOENT"
  });
});

class MemoryStore implements CloudBackupObjectStore {
  readonly objects = new Map<string, Buffer>();

  async getObject(key: string): Promise<Buffer | null> {
    return this.objects.get(key) ?? null;
  }

  async putObject(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, body);
  }
}

async function setupWorkspace(): Promise<{
  userData: string;
  workspace: string;
}> {
  const userData = await mkdtemp(
    join(tmpdir(), "deepwrite-cloud-backup-user-")
  );
  const workspace = await mkdtemp(join(tmpdir(), "deepwrite-cloud-backup-ws-"));
  roots.push(userData, workspace);
  const bookDir = join(workspace, "books", "测试书");
  await mkdir(bookDir, { recursive: true });
  await writeFile(
    join(bookDir, "deepwrite.json"),
    `${JSON.stringify({ id: "book_test", title: "测试书", kind: "book" }, null, 2)}\n`
  );
  await writeFile(join(bookDir, "body.md"), "# hello\n");
  await writeFile(
    join(userData, "catalog-registry.json"),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        revision: 1,
        updatedAt: "2026-08-13T00:00:00.000Z",
        sourceCatalogMigrated: true,
        creativePlotStages: [],
        projects: [
          {
            id: "book_test",
            domain: "book",
            projectDirectory: bookDir,
            registeredAt: "2026-08-13T00:00:00.000Z"
          }
        ]
      },
      null,
      2
    )}\n`
  );
  return { userData, workspace };
}

async function previewFixture() {
  const fixture = await setupWorkspace();
  const store = new MemoryStore();
  const hooks = {
    getWorkspaceDirectory: async () => fixture.workspace,
    registerCatalogProject: vi.fn(async () => undefined),
    registerLongBook: vi.fn(async () => undefined),
    restoreFiles: restoreBackupFiles,
    listRegisteredProjects: () =>
      listBackupProjectRegistrations(fixture.userData)
  };
  const service = new CloudBackupService(
    fixture.userData,
    hooks,
    store,
    () => new Date("2026-08-13T01:00:00.000Z")
  );
  const { machineKey } = await service.status();
  return { ...fixture, store, hooks, service, machineKey };
}

function replaceRemoteSnapshot(store: MemoryStore, machineKey: string) {
  const keys = snapshotObjectKeys(machineKey);
  const packed = packBackupSnapshot(machineKey, "2026-08-13T02:00:00.000Z", []);
  store.objects.set(keys.archive, packed.zip);
  store.objects.set(
    keys.manifest,
    Buffer.from(JSON.stringify(packed.manifest))
  );
}

describe("cloud backup service", () => {
  it.each(["upload", "download"] as const)(
    "rejects a changed manifest with an unchanged timestamp before %s",
    async (direction) => {
      const { service, store, machineKey } = await previewFixture();
      const initial = await service.previewBackup();
      await service.applyBackup(initial.previewId);
      const preview =
        direction === "upload"
          ? await service.previewBackup()
          : await service.previewRestore(machineKey);
      const key = snapshotObjectKeys(machineKey).manifest;
      const manifest = JSON.parse(store.objects.get(key)!.toString("utf8"));
      manifest.items[0].hash = "0".repeat(64);
      store.objects.set(key, Buffer.from(JSON.stringify(manifest)));
      const upload = vi.spyOn(store, "putObject");

      await expect(
        direction === "upload"
          ? service.applyBackup(preview.previewId)
          : service.applyRestore(preview.previewId)
      ).rejects.toThrow("云端备份在预览后发生变化");
      expect(upload).not.toHaveBeenCalled();
    }
  );

  it("preserves local changes made after a restore preview", async () => {
    const { service, workspace, machineKey } = await previewFixture();
    const upload = await service.previewBackup();
    await service.applyBackup(upload.previewId);
    const body = join(workspace, "books", "测试书", "body.md");
    await writeFile(body, "预览前的本地内容。");
    const preview = await service.previewRestore(machineKey);
    const latest = "预览后继续编辑的新内容。";
    await writeFile(body, latest);

    await expect(service.applyRestore(preview.previewId)).rejects.toThrow(
      "本地内容在预览后发生变化"
    );
    expect(await readFile(body, "utf8")).toBe(latest);
  });

  it("rejects archive content that no longer matches the preview before writing local files", async () => {
    const { service, store, workspace, machineKey } = await previewFixture();
    const upload = await service.previewBackup();
    await service.applyBackup(upload.previewId);
    const body = join(workspace, "books", "测试书", "body.md");
    const latest = "本地尚未备份的内容。";
    await writeFile(body, latest);
    const preview = await service.previewRestore(machineKey);
    const key = snapshotObjectKeys(machineKey).archive;
    const files = readZip(store.objects.get(key)!);
    files.set(
      "items/book/book_test/body.md",
      Buffer.from("不是预览中的远端内容。")
    );
    store.objects.set(
      key,
      createZip([...files].map(([name, data]) => ({ name, data })))
    );

    await expect(service.applyRestore(preview.previewId)).rejects.toThrow(
      "备份文件与预览不一致"
    );
    expect(await readFile(body, "utf8")).toBe(latest);
  });

  it("uploads a packed snapshot and restores it onto another workspace after confirm", async () => {
    const { userData, workspace } = await setupWorkspace();
    const store = new MemoryStore();
    const registered: string[] = [];
    const service = new CloudBackupService(
      userData,
      {
        getWorkspaceDirectory: async () => workspace,
        registerCatalogProject: async ({ projectDirectory }) => {
          registered.push(projectDirectory);
        },
        registerLongBook: async () => undefined,
        restoreFiles: restoreBackupFiles,
        listRegisteredProjects: () => listBackupProjectRegistrations(userData)
      },
      store,
      () => new Date("2026-08-13T01:00:00.000Z")
    );

    const status = await service.status();
    expect(status.configured).toBe(true);
    expect(status.localItemCount).toBe(1);
    expect(status.quotaBytes).toBe(CLOUD_BACKUP_QUOTA_BYTES);

    const uploadPreview = await service.previewBackup();
    expect(
      uploadPreview.changes.some((change) => change.change === "add")
    ).toBe(true);
    const uploaded = await service.applyBackup(uploadPreview.previewId);
    expect(uploaded.added).toBe(1);
    expect(store.objects.size).toBe(2);

    const otherUser = await mkdtemp(
      join(tmpdir(), "deepwrite-cloud-backup-other-")
    );
    const otherWorkspace = await mkdtemp(
      join(tmpdir(), "deepwrite-cloud-backup-other-ws-")
    );
    roots.push(otherUser, otherWorkspace);
    await writeFile(
      join(otherUser, "catalog-registry.json"),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          revision: 1,
          updatedAt: "2026-08-13T00:00:00.000Z",
          sourceCatalogMigrated: true,
          creativePlotStages: [],
          projects: []
        },
        null,
        2
      )}\n`
    );
    const other = new CloudBackupService(
      otherUser,
      {
        getWorkspaceDirectory: async () => otherWorkspace,
        registerCatalogProject: async ({ projectDirectory }) => {
          registered.push(projectDirectory);
        },
        registerLongBook: async () => undefined,
        restoreFiles: restoreBackupFiles,
        listRegisteredProjects: () => listBackupProjectRegistrations(otherUser)
      },
      store,
      () => new Date("2026-08-13T02:00:00.000Z")
    );
    const restorePreview = await other.previewRestore(status.machineKey);
    expect(restorePreview.changes.map((change) => change.change)).toEqual([
      "add"
    ]);
    await other.applyRestore(restorePreview.previewId);
    expect(registered.length).toBe(1);
    const restored = await readFile(
      join(registered[0]!, "deepwrite.json"),
      "utf8"
    );
    expect(restored).toContain("测试书");
  });

  it("rejects applying an unknown preview instead of writing blindly", async () => {
    const { userData, workspace } = await setupWorkspace();
    const service = new CloudBackupService(
      userData,
      {
        getWorkspaceDirectory: async () => workspace,
        registerCatalogProject: async () => undefined,
        registerLongBook: async () => undefined,
        restoreFiles: restoreBackupFiles,
        listRegisteredProjects: () => listBackupProjectRegistrations(userData)
      },
      new MemoryStore()
    );
    await expect(service.applyRestore("preview_missing")).rejects.toThrow(
      "同步预览已过期"
    );
  });

  it.each(["created", "updated", "removed"])(
    "rejects an upload preview when the remote snapshot was %s without changing cloud files",
    async (change) => {
      const { service, store, machineKey } = await previewFixture();
      if (change !== "created") {
        const initial = await service.previewBackup();
        await service.applyBackup(initial.previewId);
      }
      const preview = await service.previewBackup();
      if (change === "removed") store.objects.clear();
      else replaceRemoteSnapshot(store, machineKey);
      const before = new Map(store.objects);
      const upload = vi.spyOn(store, "putObject");

      await expect(service.applyBackup(preview.previewId)).rejects.toThrow(
        "云端备份在预览后发生变化"
      );
      expect(upload).not.toHaveBeenCalled();
      expect(store.objects).toEqual(before);
    }
  );

  it.each(["updated", "removed"])(
    "rejects a restore preview when the remote snapshot was %s and preserves local edits",
    async (change) => {
      const { service, store, hooks, machineKey, workspace } =
        await previewFixture();
      const upload = await service.previewBackup();
      await service.applyBackup(upload.previewId);
      const body = join(workspace, "books", "测试书", "body.md");
      const localContent = "本地尚未备份的修改。";
      await writeFile(body, localContent);
      const preview = await service.previewRestore(machineKey);
      expect(preview.changes.some(({ change }) => change === "overwrite")).toBe(
        true
      );
      if (change === "removed") store.objects.clear();
      else replaceRemoteSnapshot(store, machineKey);
      const download = vi.spyOn(store, "getObject");

      await expect(service.applyRestore(preview.previewId)).rejects.toThrow(
        "云端备份在预览后发生变化"
      );
      expect(download).not.toHaveBeenCalledWith(
        snapshotObjectKeys(machineKey).archive
      );
      expect(await readFile(body, "utf8")).toBe(localContent);
      expect(hooks.registerCatalogProject).not.toHaveBeenCalled();
      expect(hooks.registerLongBook).not.toHaveBeenCalled();
    }
  );
});

it("aborts an in-flight cloud read and refuses any further backup work after close", async () => {
  const fixture = await setupWorkspace();
  let notify!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    notify = resolve;
  });
  const store: CloudBackupObjectStore = {
    getObject: async (_key, signal) => {
      notify(signal!);
      return new Promise<Buffer | null>((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason), {
          once: true
        })
      );
    },
    putObject: async () => undefined
  };
  const service = new CloudBackupService(
    fixture.userData,
    {
      getWorkspaceDirectory: async () => fixture.workspace,
      registerCatalogProject: vi.fn(async () => undefined),
      registerLongBook: vi.fn(async () => undefined),
      restoreFiles: restoreBackupFiles,
      listRegisteredProjects: () =>
        listBackupProjectRegistrations(fixture.userData)
    },
    store
  );
  const status = expect(service.status()).rejects.toHaveProperty(
    "name",
    "AbortError"
  );
  const signal = await started;
  await service.close();
  expect(signal.aborted).toBe(true);
  await status;
  await expect(service.previewBackup()).rejects.toHaveProperty(
    "name",
    "AbortError"
  );
});

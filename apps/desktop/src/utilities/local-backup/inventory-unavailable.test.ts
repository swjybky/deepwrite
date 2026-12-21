import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FolderCatalogStore } from "../folder-catalog-store";
import { exportLocalBackupAtPath } from "./commands";
import { getLocalBackupInventory } from "./inventory";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function makeEnvWithOneBrokenLibrary() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dw-unavail-")));
  tempDirs.push(root);
  const userDataPath = join(root, "user-data");
  const workspaceDir = join(root, "workspace");
  await mkdir(userDataPath, { recursive: true });
  const catalog = new FolderCatalogStore({ userDataPath });
  const healthy = await catalog.createLibrary({
    domain: "material",
    name: "完好素材库",
    materialKind: "plot",
    parentDirectory: join(workspaceDir, "materials")
  });
  await catalog.createLibraryEntry({
    domain: "material",
    libraryId: healthy.resource.id,
    stageId: "intro",
    title: "线索",
    content: "铜钥匙"
  });
  const broken = await catalog.createLibrary({
    domain: "material",
    name: "损坏素材库",
    materialKind: "plot",
    parentDirectory: join(workspaceDir, "materials")
  });
  const manifestPath = join(broken.projectDirectory, "deepwrite.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<
    string,
    unknown
  >;
  await writeFile(
    manifestPath,
    JSON.stringify({ ...manifest, id: "mismatch" })
  );
  return { root, userDataPath, healthy, broken };
}

describe("本地备份清单遇到损坏项目", () => {
  it("跳过损坏项目并列出其名称，其余项目照常可选", async () => {
    const env = await makeEnvWithOneBrokenLibrary();

    const inventory = await getLocalBackupInventory(env.userDataPath);

    expect(inventory.items.map((item) => item.id)).toEqual([
      env.healthy.resource.id
    ]);
    expect(inventory.unavailable).toEqual([
      {
        key: `material-library:${env.broken.resource.id}`,
        kind: "material-library",
        id: env.broken.resource.id,
        title: "损坏素材库"
      }
    ]);
  });

  it("导出时选中损坏项目，报错带上项目名称", async () => {
    const env = await makeEnvWithOneBrokenLibrary();

    await expect(
      exportLocalBackupAtPath({
        userDataPath: env.userDataPath,
        targetPath: join(env.root, "out.dwbackup.zip"),
        selectedKeys: [`material-library:${env.broken.resource.id}`],
        appVersion: "0.0.0-test",
        platform: "darwin"
      })
    ).rejects.toMatchObject({
      code: "local_backup.inconsistent_project",
      details: { title: "损坏素材库" }
    });
  });
});

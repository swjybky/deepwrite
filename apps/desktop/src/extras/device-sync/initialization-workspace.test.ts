import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile
} from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createEnvelope,
  DeviceSyncWorkspaceCommandEnvelopeSchema,
  type DeviceSyncWorkspaceRequest
} from "@deepwrite/contracts";
import { recoverSyncWorkspace } from "./initialization-workspace";
import { device, MemoryDav } from "./engine/sync-test-support";
import {
  makeTemporaryRoot,
  FolderCatalogStore,
  catalogFixture
} from "../../utilities/folder-catalog-store.test-support";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import { withDeviceSyncCommands } from "../../utilities/device-sync-core";
import { INITIALIZATION_RECEIPT } from "../../utilities/device-sync-initialization-inspection";

const INTENT = "device-sync-initialization-metadata.json";

async function setup() {
  const root = await realpath(
    await makeTemporaryRoot("deepwrite-init-bridge-")
  );
  const catalog = new FolderCatalogStore({ userDataPath: root });
  const long = new LongWorkspaceService({ userDataPath: root });
  await catalog.migrateSnapshot(catalogFixture());
  const client = device("pc", new MemoryDav());
  await client.service.status();
  const previous = client.metadata()!;
  const next = { ...previous, firstSyncConfirmed: true };
  const core = withDeviceSyncCommands(
    root,
    async () => catalog,
    long,
    async (command) => ({
      status: "accepted",
      requestId: command.id,
      payload: {}
    })
  );
  const request = async (input: DeviceSyncWorkspaceRequest) => {
    const result = await core(
      DeviceSyncWorkspaceCommandEnvelopeSchema.parse(
        createEnvelope("deviceSync.workspace", input, {
          id: "test_request",
          correlationId: "test_request"
        })
      )
    );
    if (result.status !== "accepted") throw new Error(result.error.message);
    return result.payload;
  };
  const recover = () =>
    recoverSyncWorkspace(root, client.options.metadata, request);
  return { root, client, previous, next, options: { request }, recover };
}

describe("旧版初始化中断后的恢复", () => {
  it.each([true, false])(
    "只有 Core 已换完作品时才接着换同步状态（已换完：%s）",
    async (replaced) => {
      const { root, client, previous, next, recover } = await setup();
      await writeFile(
        join(root, INTENT),
        JSON.stringify({ schemaVersion: 1, token: "this_run", metadata: next })
      );
      await writeFile(
        join(root, INITIALIZATION_RECEIPT),
        JSON.stringify({
          schemaVersion: 1,
          token: replaced ? "this_run" : "earlier_run",
          recoveryDirectory: "device-sync-recovery/test"
        })
      );
      await recover();
      expect(client.metadata()).toEqual(replaced ? next : previous);
      expect(await readdir(root)).not.toContain(INTENT);
      await recover();
    },
    20_000
  );

  it("Core 中断的注册表事务在接受下一条读取命令前完成", async () => {
    const { root, options } = await setup();
    const receipt = JSON.stringify({
      schemaVersion: 1,
      token: "interrupted",
      recoveryDirectory: "device-sync-recovery/test"
    });
    const hash = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    const transactionId = "txn-1000-a1b2c3d4";
    const prefix = `.deepwrite/transactions/${transactionId}`;
    await mkdir(join(root, prefix, "stage"), { recursive: true });
    await mkdir(join(root, prefix, "backup"), { recursive: true });
    const previous = await readFile(
      join(root, "catalog-registry.json"),
      "utf8"
    );
    const current = `${previous}\n`;
    await writeFile(join(root, "catalog-registry.json"), current);
    await writeFile(join(root, prefix, "backup/0.previous"), previous);
    await writeFile(join(root, prefix, "stage/1.next"), receipt);
    await writeFile(
      join(root, ".deepwrite/transaction.json"),
      JSON.stringify({
        schemaVersion: 1,
        transactionId,
        phase: "committing",
        appliedCount: 1,
        operations: [
          {
            path: "catalog-registry.json",
            stagePath: `${prefix}/stage/0.next`,
            backupPath: `${prefix}/backup/0.previous`,
            beforeSha256: hash(previous),
            afterSha256: hash(current)
          },
          {
            path: INITIALIZATION_RECEIPT,
            stagePath: `${prefix}/stage/1.next`,
            backupPath: `${prefix}/backup/1.previous`,
            beforeSha256: null,
            afterSha256: hash(receipt)
          }
        ]
      })
    );
    expect(
      await options.request({ operation: "inspect-initialization" })
    ).toMatchObject({ lastToken: "interrupted" });
    expect(await readFile(join(root, INITIALIZATION_RECEIPT), "utf8")).toBe(
      receipt
    );
    expect(await readFile(join(root, "catalog-registry.json"), "utf8")).toBe(
      current
    );
    await expect(
      readFile(join(root, ".deepwrite/transaction.json"))
    ).rejects.toMatchObject({ code: "ENOENT" });
  }, 20_000);
});

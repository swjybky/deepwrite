import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { LocalCodexAccounts } from "./local-codex-accounts";

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

it("switches between the system Codex profile and an isolated profile", async () => {
  root = await mkdtemp(join(tmpdir(), "dw-codex-accounts-"));
  const id = "11111111-1111-4111-8111-111111111111";
  const accountRoot = join(root, "local-codex-accounts");
  await mkdir(join(accountRoot, "accounts", id), { recursive: true });
  await writeFile(
    join(accountRoot, "accounts.json"),
    JSON.stringify({ activeId: id, ids: [id] })
  );
  await writeFile(
    join(accountRoot, "accounts", id, "account.json"),
    JSON.stringify({ state: "ready", account: "ChatGPT account" })
  );
  const accounts = new LocalCodexAccounts(root);
  await accounts.load();
  expect(accounts.snapshot().activeId).toBe(id);
  expect(accounts.activeConfigDir).toContain(id);
  await accounts.switchAccount("system");
  expect(accounts.activeConfigDir).toBeUndefined();
  await accounts.removeAccount(id);
  expect(accounts.snapshot().profiles).toHaveLength(1);
});

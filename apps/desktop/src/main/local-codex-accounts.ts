import type { LocalAgentAccounts, LocalAgentProbe } from "@deepwrite/contracts";
import {
  ensureDirectory,
  readJsonIfExists,
  removePath,
  renamePath,
  writeJsonAtomic
} from "@deepwrite/shared/node";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { localAgentEnv } from "../extras/local-agent-env";

const execute = promisify(execFile);
const idSchema = z.uuid();
const indexSchema = z
  .object({
    activeId: z.union([z.literal("system"), idSchema]),
    ids: z.array(idSchema)
  })
  .strict();
const recordSchema = z.object({
  state: z.enum([
    "unknown",
    "ready",
    "signed_out",
    "restricted",
    "offline",
    "incompatible",
    "unavailable"
  ]),
  account: z.string().max(160).optional(),
  checkedAt: z.iso.datetime().optional()
});
type Record = z.infer<typeof recordSchema>;
const privateDirectory = { directoryMode: 0o700 };
const rootFor = (root: string, id: string) => join(root, "accounts", id);

export class LocalCodexAccounts {
  private readonly root: string;
  private readonly index: string;
  private readonly records = new Map<string, Record>();
  private system: Record = { state: "unknown" };
  private current = "system";
  private loaded = false;

  constructor(directory: string) {
    this.root = join(directory, "local-codex-accounts");
    this.index = join(this.root, "accounts.json");
  }

  async load() {
    if (this.loaded) return;
    const raw = await readJsonIfExists(this.index);
    const index =
      raw === undefined
        ? { activeId: "system", ids: [] }
        : indexSchema.parse(raw);
    this.current = index.activeId;
    for (const id of index.ids) {
      const record = recordSchema.safeParse(
        await readJsonIfExists(
          join(rootFor(this.root, id), "account.json")
        ).catch(() => undefined)
      ).data;
      if (record) this.records.set(id, record);
    }
    this.system = recordSchema.safeParse(
      await readJsonIfExists(join(this.root, "system.json")).catch(
        () => undefined
      )
    ).data ?? { state: "unknown" };
    this.loaded = true;
  }

  get activeConfigDir() {
    return this.current === "system"
      ? undefined
      : rootFor(this.root, this.current);
  }

  snapshot(changing = false): LocalAgentAccounts {
    return {
      activeId: this.current,
      profiles: [
        { id: "system" as const, ...this.system },
        ...Array.from(this.records, ([id, record]) => ({ id, ...record }))
      ],
      changing,
      supported: true
    };
  }

  private saveIndex() {
    return writeJsonAtomic(
      this.index,
      { activeId: this.current, ids: [...this.records.keys()] },
      privateDirectory
    );
  }

  async switchAccount(id: string) {
    await this.load();
    if (id !== "system" && !this.records.has(id))
      throw new Error("Unknown Codex account");
    this.current = id;
    await this.saveIndex();
  }

  async removeAccount(id: string) {
    await this.load();
    if (id === "system" || !this.records.has(id))
      throw new Error("Cannot remove Codex account");
    await removePath(rootFor(this.root, id));
    this.records.delete(id);
    if (this.current === id) this.current = "system";
    await this.saveIndex();
  }

  async addAccount(
    executable: string,
    cwd: string,
    tmp: string,
    proxyUrl?: string
  ) {
    await this.load();
    const pending = join(this.root, "pending", randomUUID());
    await ensureDirectory(pending);
    try {
      const env = localAgentEnv(tmp, "codex", proxyUrl, process.env, pending);
      await execute(executable, ["login"], {
        cwd,
        env,
        timeout: 300_000,
        maxBuffer: 32_768,
        windowsHide: true,
        killSignal: "SIGKILL"
      });
      const status = await execute(executable, ["login", "status"], {
        cwd,
        env,
        timeout: 10_000,
        maxBuffer: 32_768,
        windowsHide: true,
        killSignal: "SIGKILL"
      }).catch((error: unknown) => {
        if (
          error &&
          typeof error === "object" &&
          "stderr" in error &&
          typeof error.stderr === "string"
        )
          return { stderr: error.stderr };
        throw error;
      });
      const output = `${"stdout" in status ? status.stdout : ""}\n${status.stderr ?? ""}`;
      if (
        !output.includes("Logged in") &&
        !output.includes("API key configured")
      )
        throw new Error("Codex login did not complete");
      const id = randomUUID();
      const target = rootFor(this.root, id);
      await writeJsonAtomic(
        join(pending, "account.json"),
        { state: "ready", account: "Codex account" },
        privateDirectory
      );
      await ensureDirectory(join(this.root, "accounts"));
      await renamePath(pending, target);
      this.records.set(id, { state: "ready", account: "Codex account" });
      this.current = id;
      await this.saveIndex();
    } finally {
      await removePath(pending).catch(() => undefined);
    }
  }

  async recordProbe(probe: LocalAgentProbe, checkedAt: string) {
    await this.load();
    const record: Record = {
      state: probe.state === "timeout" ? "offline" : probe.state,
      checkedAt,
      ...(probe.account ? { account: probe.account } : {})
    };
    if (this.current === "system") {
      this.system = record;
      await writeJsonAtomic(
        join(this.root, "system.json"),
        record,
        privateDirectory
      );
    } else {
      this.records.set(this.current, record);
      await writeJsonAtomic(
        join(rootFor(this.root, this.current), "account.json"),
        record,
        privateDirectory
      );
    }
  }
}

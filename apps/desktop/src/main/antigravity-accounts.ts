import {
  AntigravityAccountEmailSchema,
  AntigravityAccountRecordSchema,
  AntigravityCatalogRecordSchema,
  type AntigravityAccountRecord
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { readJsonIfExists, writeJsonAtomic } from "@deepwrite/shared/node";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readAntigravityAccountEmail } from "../utilities/antigravity-account-email";

const Index = z
  .strictObject({
    activeId: z.union([z.literal("system"), z.uuid()]),
    ids: z.array(z.uuid())
  })
  .refine(
    ({ activeId, ids }) =>
      new Set(ids).size === ids.length &&
      (activeId === "system" || ids.includes(activeId))
  );

const privateDirectory = { directoryMode: 0o700 };
function accountTokenPath(home: string) {
  return join(home, "antigravity-acp", "antigravity-oauth-token");
}

function profilePaths(root: string) {
  const home = join(root, "home");
  return {
    root,
    home,
    tmp: join(root, "tmp"),
    sessionsFile: join(root, "sessions.json"),
    token: accountTokenPath(home),
    account: join(root, "account.json"),
    catalog: join(root, "catalog.json")
  };
}
export type AccountPaths = ReturnType<typeof profilePaths>;

export async function discardStage(paths: AccountPaths) {
  await rm(paths.root, { force: true, recursive: true, maxRetries: 3 });
}

// Standalone agy usage reads HOME/.gemini/antigravity-cli instead of the ACP profile.
// Keep the one-shot copy in staging so an interrupted query is cleaned on restart.
export async function prepareUsageHome(
  accountHome: string,
  stage: AccountPaths,
  expectedEmail?: string
) {
  const token = await readJsonIfExists(accountTokenPath(accountHome));
  if (token === undefined) return undefined;
  if (!isRecord(token)) throw new Error("Invalid Antigravity credential");
  // A previous file login may remain after switching to a different keyring account.
  const email = AntigravityAccountEmailSchema.safeParse(
    token.id_token_email
  ).data;
  if (
    expectedEmail &&
    email &&
    email.toLowerCase() !== expectedEmail.toLowerCase()
  )
    return undefined;
  const gemini = join(stage.home, ".gemini");
  await writeJsonAtomic(
    join(gemini, "antigravity-cli", "antigravity-oauth-token"),
    token,
    privateDirectory
  );
  return {
    HOME: stage.home,
    USERPROFILE: stage.home,
    GEMINI_HOME: gemini,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1"
  };
}

export async function prepareAccount(paths: AccountPaths) {
  await mkdir(paths.tmp, { recursive: true, mode: 0o700 });
  await writeJsonAtomic(
    join(paths.home, "config", "mcp_config.json"),
    { mcpServers: {} },
    privateDirectory
  );
  return { home: paths.home, tmp: paths.tmp, isolated: true as const };
}

export async function seedRefreshToken(
  paths: AccountPaths,
  refreshToken: string
) {
  // agy refreshes the expired access token itself, with its own OAuth client.
  await writeJsonAtomic(
    paths.token,
    {
      auth_method: "consumer",
      token: {
        access_token: "",
        token_type: "Bearer",
        refresh_token: refreshToken,
        expiry: "2000-01-01T00:00:00Z"
      }
    },
    privateDirectory
  );
}

export class AntigravityAccounts {
  private readonly root: string;
  private readonly index: string;
  private readonly records = new Map<string, AntigravityAccountRecord>();
  private current = "system";

  constructor(userDataPath: string) {
    this.root = join(userDataPath, "antigravity");
    this.index = join(this.root, "accounts.json");
  }

  get activeId() {
    return this.current;
  }
  get active() {
    return this.paths(this.current);
  }
  get record(): AntigravityAccountRecord {
    return this.records.get(this.current) ?? { state: "unknown" };
  }
  get profiles() {
    return Array.from(this.records, ([id, record]) => ({ id, ...record }));
  }
  private paths(id: string) {
    if (id === "system") return profilePaths(this.root);
    return profilePaths(join(this.root, "accounts", z.uuid().parse(id)));
  }

  async load() {
    const raw = await readJsonIfExists(this.index);
    const index =
      raw === undefined ? { activeId: "system", ids: [] } : Index.parse(raw);
    this.current = index.activeId;
    for (const id of ["system", ...index.ids]) {
      const paths = this.paths(id);
      const record = AntigravityAccountRecordSchema.safeParse(
        await readJsonIfExists(paths.account).catch(() => undefined)
      ).data ?? { state: "unknown" as const };
      if (record.state === "signed_in" && !record.email) {
        const email = await readAntigravityAccountEmail(paths.home);
        if (email) record.email = email;
      }
      this.records.set(id, record);
    }
    // Staging is never selected. Clean up a login interrupted by a crash.
    await rm(join(this.root, "pending-accounts"), {
      recursive: true,
      force: true
    });
    return this.readCatalog(this.current);
  }

  private async readCatalog(id: string) {
    return AntigravityCatalogRecordSchema.safeParse(
      await readJsonIfExists(this.paths(id).catalog).catch(() => undefined)
    ).data;
  }

  async save(record: AntigravityAccountRecord) {
    const id = this.current;
    await writeJsonAtomic(this.paths(id).account, record, privateDirectory);
    this.records.set(id, record);
  }

  stage() {
    return profilePaths(join(this.root, "pending-accounts", randomUUID()));
  }

  private ids() {
    return [...this.records.keys()].filter((id) => id !== "system");
  }

  async activate(id: string) {
    if (!this.records.has(id)) throw new Error("Unknown Antigravity account");
    const catalog = await this.readCatalog(id);
    await writeJsonAtomic(
      this.index,
      { activeId: id, ids: this.ids() },
      privateDirectory
    );
    this.current = id;
    return catalog;
  }

  async add(paths: AccountPaths, at: string, verifiedEmail?: string) {
    const credential = await readJsonIfExists(paths.token);
    if (
      !isRecord(credential) ||
      !isRecord(credential.token) ||
      typeof credential.token.refresh_token !== "string" ||
      !credential.token.refresh_token
    )
      throw new Error("Missing isolated Antigravity credential");
    const email =
      verifiedEmail ??
      AntigravityAccountEmailSchema.safeParse(credential.id_token_email).data;
    const existing =
      email &&
      this.profiles.find(
        (p) =>
          p.id !== "system" && p.email?.toLowerCase() === email.toLowerCase()
      );
    const record: AntigravityAccountRecord = {
      state: "signed_in",
      lastVerifiedAt: at,
      lastLoginAt: at,
      ...(email ? { email } : {})
    };
    if (existing) {
      // Renew in place only after verification, preserving this account's native sessions.
      const target = this.paths(existing.id);
      await writeJsonAtomic(target.token, credential, privateDirectory);
      await writeJsonAtomic(target.account, record, privateDirectory);
      this.records.set(existing.id, record);
      return this.activate(existing.id);
    }
    const id = randomUUID();
    const target = this.paths(id);
    await writeJsonAtomic(paths.account, record, privateDirectory);
    await mkdir(join(this.root, "accounts"), { recursive: true, mode: 0o700 });
    await rename(paths.root, target.root);
    this.records.set(id, record);
    try {
      return await this.activate(id);
    } catch (error) {
      this.records.delete(id);
      await rm(target.root, { recursive: true, force: true });
      throw error;
    }
  }

  async remove(id: string) {
    if (id === "system" || id === this.current || !this.records.has(id))
      throw new Error("Cannot remove this Antigravity account");
    const ids = this.ids().filter((other) => other !== id);
    const path = this.paths(id).root;
    await writeJsonAtomic(
      this.index,
      { activeId: this.current, ids },
      privateDirectory
    );
    this.records.delete(id);
    try {
      await rm(path, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      // Keep a failed removal visible and retryable.
      await writeJsonAtomic(
        this.index,
        { activeId: this.current, ids: [...ids, id] },
        privateDirectory
      );
      this.records.set(id, { state: "unknown" });
      throw error;
    }
  }
}

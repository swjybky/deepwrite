import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "@deepwrite/shared";
import { readJsonIfExists, writeJsonAtomic } from "@deepwrite/shared/node";
import { withConfigurationLock } from "./configuration-lock";
import { mergeSettingsById } from "./merge-agent-settings";

interface SchemaLike<T> {
  parse(value: unknown): T;
  safeParse(value: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: {
          issues: ReadonlyArray<{
            path: ReadonlyArray<PropertyKey>;
            message: string;
          }>;
        };
      };
}

export function cloneWelcomeShortcuts3(
  shortcuts: readonly [string, string, string]
): [string, string, string] {
  return [shortcuts[0], shortcuts[1], shortcuts[2]];
}

export async function readLenientJsonIfExists(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error: unknown) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" ||
      error instanceof SyntaxError
    ) {
      return undefined;
    }
    throw error;
  }
}

export interface AgentConfigStoreSpec<
  TKey extends string,
  TInputAgent,
  TInput extends {
    agents: TInputAgent[];
    baseAgents?: TInputAgent[] | undefined;
  },
  TPublicAgent,
  TPublic extends { agents: TPublicAgent[] }
> {
  fileName: string;
  diskVersion: number;
  label: string;
  strictDiskParse?: boolean;
  missingResetBehavior?: "throw" | "push";
  keySchema: SchemaLike<TKey>;
  inputSchema: SchemaLike<TInput>;
  getInputKey: (agent: TInputAgent) => TKey;
  getPublicKey: (agent: TPublicAgent) => TKey;
  defaultsAsInput: () => TInput;
  defaultInputAgent: (key: TKey) => TInputAgent;
  defaultPublicProfile: (key: TKey) => TPublicAgent;
  cloneInputAgent: (agent: TInputAgent) => TInputAgent;
  clonePublicProfile: (profile: TPublicAgent) => TPublicAgent;
  normalizeDiskRecord?: (
    rawSettings: Record<string, unknown>
  ) => Record<string, unknown>;
  buildInput: (agents: TInputAgent[]) => TInput;
  buildDiskPayload: (input: TInput) => Record<string, unknown>;
  toPublicSettings: (input: TInput) => TPublic;
}

/**
 * Shared persistence, file-locking, 3-way merge, and reset engine for all
 * single-file Agent Config Stores (long, academic, mystery, library).
 */
export class AgentConfigStoreBase<
  TKey extends string,
  TInputAgent,
  TInput extends {
    agents: TInputAgent[];
    baseAgents?: TInputAgent[] | undefined;
  },
  TPublicAgent,
  TPublic extends { agents: TPublicAgent[] }
> {
  protected readonly settingsPath: string;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    userDataPath: string,
    private readonly spec: AgentConfigStoreSpec<
      TKey,
      TInputAgent,
      TInput,
      TPublicAgent,
      TPublic
    >
  ) {
    this.settingsPath = join(userDataPath, "config", spec.fileName);
  }

  async list(): Promise<TPublic> {
    await this.writeChain;
    const input = await this.readInput();
    return this.spec.toPublicSettings(input);
  }

  async save(rawInput: TInput): Promise<TPublic> {
    const input = this.spec.inputSchema.parse(rawInput);
    const baseline = input.baseAgents;
    return this.runWrite(async () => {
      const normalized = this.spec.buildInput(
        input.agents.map((agent) => this.spec.cloneInputAgent(agent))
      );
      const current = baseline ? await this.readInput() : normalized;
      const next = baseline
        ? this.spec.buildInput(
            mergeSettingsById(
              current.agents,
              normalized.agents,
              baseline,
              this.spec.getInputKey
            )
          )
        : normalized;
      await this.writeInput(next);
      return this.spec.toPublicSettings(next);
    });
  }

  async reset(rawKey?: TKey): Promise<TPublic> {
    const key = rawKey ? this.spec.keySchema.parse(rawKey) : undefined;
    return this.runWrite(async () => {
      const next = key ? await this.readInput() : this.spec.defaultsAsInput();
      if (key) {
        const replacement = this.spec.defaultInputAgent(key);
        const index = next.agents.findIndex(
          (agent) => this.spec.getInputKey(agent) === key
        );
        if (index >= 0) {
          next.agents[index] = replacement;
        } else if (this.spec.missingResetBehavior === "push") {
          next.agents.push(replacement);
        } else {
          throw new Error(`${this.spec.label}缺少角色：${key}`);
        }
      }
      const validated = this.spec.inputSchema.parse(next);
      await this.writeInput(validated);
      return this.spec.toPublicSettings(validated);
    });
  }

  async resolve(rawKey: TKey): Promise<TPublicAgent> {
    const key = this.spec.keySchema.parse(rawKey);
    const settings = await this.list();
    const profile = settings.agents.find(
      (agent) => this.spec.getPublicKey(agent) === key
    );
    return profile
      ? this.spec.clonePublicProfile(profile)
      : this.spec.clonePublicProfile(this.spec.defaultPublicProfile(key));
  }

  private async runWrite<TResult>(
    fn: () => Promise<TResult>
  ): Promise<TResult> {
    let result: TResult | undefined;
    const operation = this.writeChain.then(() =>
      withConfigurationLock(this.settingsPath, async () => {
        result = await fn();
      })
    );
    this.writeChain = operation.then(
      () => undefined,
      () => undefined
    );
    await operation;
    return result!;
  }

  private async readInput(): Promise<TInput> {
    const strict = this.spec.strictDiskParse ?? true;
    const raw = strict
      ? await readJsonIfExists(this.settingsPath)
      : await readLenientJsonIfExists(this.settingsPath);
    if (raw === undefined) return this.spec.defaultsAsInput();
    if (!isRecord(raw)) {
      if (!strict) return this.spec.defaultsAsInput();
      throw new Error(
        `${this.spec.label}内容无效，已停止加载以避免覆盖原文件。`
      );
    }
    if (raw.version !== this.spec.diskVersion) {
      return this.spec.defaultsAsInput();
    }
    const { version: _version, ...rawSettings } = raw;
    const normalizedRecord = this.spec.normalizeDiskRecord
      ? this.spec.normalizeDiskRecord(rawSettings)
      : rawSettings;
    const parsed = this.spec.inputSchema.safeParse(normalizedRecord);
    if (!parsed.success) {
      if (!strict) return this.spec.defaultsAsInput();
      const issue = parsed.error.issues[0];
      throw new Error(
        `${this.spec.label}内容无效，已停止加载以避免覆盖原文件${
          issue ? `：${issue.path.join(".") || "root"} ${issue.message}` : "。"
        }`
      );
    }
    return this.spec.buildInput(
      parsed.data.agents.map((agent) => this.spec.cloneInputAgent(agent))
    );
  }

  private async writeInput(input: TInput): Promise<void> {
    await writeJsonAtomic(this.settingsPath, this.spec.buildDiskPayload(input));
  }
}

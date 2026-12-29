import { z } from "zod";
import {
  AntigravityModelSchema,
  AntigravityVersionSchema,
  AntigravityMappingPathSchema
} from "./antigravity";
import { EnvelopeBaseSchema } from "./envelope";

export const LocalAgentProviderSchema = z.enum(["codex", "claude-code", "pi"]);
export type LocalAgentProvider = z.infer<typeof LocalAgentProviderSchema>;

const actionSchema = z.enum([
  "state",
  "enable",
  "disable",
  "proxy-on",
  "proxy-off",
  "detect",
  "update",
  "select",
  "auto",
  "reuse-codex-auth",
  "login-chatgpt",
  "cancel-login",
  "install-subagents"
]);
export type LocalAgentAction = z.infer<typeof actionSchema>;
const accountIdSchema = z.union([z.literal("system"), z.uuid()]);
export const LocalAgentAccountActionSchema = z.enum([
  "add",
  "switch",
  "remove"
]);
export type LocalAgentAccountAction = z.infer<
  typeof LocalAgentAccountActionSchema
>;
export const LocalAgentAccountRecordSchema = z.object({
  id: accountIdSchema,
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
export const LocalAgentAccountsSchema = z.object({
  activeId: accountIdSchema,
  profiles: z.array(LocalAgentAccountRecordSchema),
  changing: z.boolean(),
  supported: z.boolean()
});
export type LocalAgentAccounts = z.infer<typeof LocalAgentAccountsSchema>;
export const PiSubagentsStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ready"), version: z.string().min(1) }),
  z.object({ state: z.literal("missing") }),
  z.object({ state: z.literal("incompatible") }),
  z.object({ state: z.literal("failed") })
]);
export type PiSubagentsState = z.infer<typeof PiSubagentsStateSchema>;
const piStateSchema = z
  .object({
    subagents: PiSubagentsStateSchema,
    codexAuthReuse: z.enum([
      "available",
      "synced",
      "api_key_only",
      "unavailable"
    ]),
    hasOpenAI: z.boolean(),
    providerCount: z.int().nonnegative()
  })
  .strict();
export type PiAgentState = z.infer<typeof piStateSchema>;
export const LocalAgentProbeSchema = z
  .object({
    state: z.enum([
      "ready",
      "signed_out",
      "restricted",
      "offline",
      "timeout",
      "incompatible",
      "unavailable"
    ]),
    identity: z.string().min(1).max(256).optional(),
    account: z.string().max(160).optional(),
    auth: z
      .enum(["chatgpt", "claude", "api", "cloud", "pi", "openai-codex"])
      .optional(),
    pi: piStateSchema.optional(),
    models: z.array(AntigravityModelSchema),
    proxyTargets: z.record(z.string().min(1), z.string().min(1)).optional(),
    limits: z
      .array(
        z.object({
          name: z.string(),
          scope: z.string().min(1).max(80).optional(),
          remaining: z.number().min(0).max(100),
          resetsAt: z.string().optional()
        })
      )
      .optional()
  })
  .strict();
export type LocalAgentProbe = z.infer<typeof LocalAgentProbeSchema>;
export interface LocalAgentState extends Omit<
  LocalAgentProbe,
  "state" | "identity" | "proxyTargets"
> {
  provider: LocalAgentProvider;
  state: LocalAgentProbe["state"] | "disabled" | "missing" | "changed";
  enabled: boolean;
  useSystemProxy: boolean;
  pinned: boolean;
  version?: string | undefined;
  checkedAt?: string | undefined;
  staleLimitsAt?: string | undefined;
  accounts?: LocalAgentAccounts | undefined;
}
export interface LocalAgentApi {
  setup(
    provider: LocalAgentProvider,
    action: LocalAgentAction
  ): Promise<LocalAgentState>;
  account(
    provider: LocalAgentProvider,
    action: LocalAgentAccountAction,
    id?: string
  ): Promise<LocalAgentState>;
}

const launch = z
  .object({
    provider: LocalAgentProviderSchema,
    executable: z.string().min(1),
    version: AntigravityVersionSchema,
    cwd: z.string().min(1),
    home: z.string().min(1).optional(),
    tmp: z.string().min(1),
    proxyUrl: z.string().min(1).optional()
  })
  .strict();
export type LocalAgentLaunch = z.infer<typeof launch>;
export const LocalAgentRuntimeSchema = launch.extend({
  piSubagentsPath: z.string().min(1).optional(),
  workId: z.string().min(1),
  identity: z.string().min(1),
  bridgeCommand: z.string().min(1),
  bridgeEntry: z.string().min(1),
  rules: z.string(),
  activePaths: z.array(AntigravityMappingPathSchema),
  members: z.array(
    z.object({
      nativeName: z.string().min(1),
      description: z.string(),
      prompt: z.string(),
      tools: z.enum(["full", "read", "none"])
    })
  )
});
export type LocalAgentRuntime = z.infer<typeof LocalAgentRuntimeSchema>;

export const LocalCopyEditSchema = z
  .object({
    workId: z.string().min(1),
    path: AntigravityMappingPathSchema,
    previous: z.string().regex(/^[a-f0-9]{64}$/u),
    content: z.string().min(1).max(100_000)
  })
  .strict();
export type LocalCopyEdit = z.infer<typeof LocalCopyEditSchema>;
export const LocalAgentCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("core.local_edit_copy"),
    payload: LocalCopyEditSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("localAgent.setup"),
    payload: z
      .object({ provider: LocalAgentProviderSchema, action: actionSchema })
      .strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("localAgent.account"),
    payload: z
      .object({
        provider: LocalAgentProviderSchema,
        action: LocalAgentAccountActionSchema,
        id: accountIdSchema.optional()
      })
      .strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.local_inspect"),
    payload: launch
  })
] as const;

import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { LongAgentIdSchema, type LongAgentId } from "./long-workspace/agents";
import { LongBookIdSchema } from "./long-workspace/ids";
import { MysteryBookIdSchema } from "./mystery/manifest";
import { AntigravitySubagentModelTierSchema } from "./subagent-settings";

export const NON_LONG_EXTERNAL_AGENT_WORK_TYPES = [
  "short",
  "script",
  "wemedia",
  "academic",
  "mystery"
] as const;
export type NonLongExternalAgentWorkType =
  (typeof NON_LONG_EXTERNAL_AGENT_WORK_TYPES)[number];
export const EXTERNAL_AGENT_WORK_TYPES = [
  ...NON_LONG_EXTERNAL_AGENT_WORK_TYPES,
  "long"
] as const;
export type ExternalAgentWorkType = (typeof EXTERNAL_AGENT_WORK_TYPES)[number];

export function isNonLongExternalAgentWorkType(
  value: unknown
): value is NonLongExternalAgentWorkType {
  return (
    typeof value === "string" &&
    (NON_LONG_EXTERNAL_AGENT_WORK_TYPES as readonly string[]).includes(value)
  );
}

const OptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1)
});
export const AntigravityModelSchema = OptionSchema.extend({
  thoughtLevels: z.array(OptionSchema),
  defaultThoughtLevel: z.string().optional()
});
export type AntigravityModel = z.infer<typeof AntigravityModelSchema>;

const AntigravityFailureReasonSchema = z.enum([
  "timeout",
  "acp_error",
  "no_models",
  "spawn_failed",
  "sign_in_required",
  "network"
]);
export type AntigravityFailureReason = z.infer<
  typeof AntigravityFailureReasonSchema
>;

export const AntigravityStatusSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("unavailable"),
    reason: z.literal("spawn_failed")
  }),
  z.object({
    state: z.literal("failed"),
    reason: AntigravityFailureReasonSchema.exclude([
      "sign_in_required",
      "network"
    ])
  }),
  z.object({
    state: z.literal("ready"),
    version: z.string().min(1),
    models: z.array(AntigravityModelSchema).min(1)
  })
]);
export type AntigravityStatus = z.infer<typeof AntigravityStatusSchema>;

const AntigravitySourceSchema = z.enum(["managed", "local"]);
export const AntigravityVersionSchema = z
  .string()
  .max(32)
  .regex(/^\d+\.\d+\.\d+$/u);
export const AntigravityCatalogRecordSchema = z.object({
  fetchedAt: z.iso.datetime(),
  executable: z.object({
    version: AntigravityVersionSchema,
    source: AntigravitySourceSchema,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/u)
  }),
  models: z.array(AntigravityModelSchema).min(1)
});
export type AntigravityCatalogRecord = z.infer<
  typeof AntigravityCatalogRecordSchema
>;

export const AntigravityAccountEmailSchema = z.string().trim().email().max(320);

const AccountTimes = {
  lastVerifiedAt: z.iso.datetime().optional(),
  lastLoginAt: z.iso.datetime().optional(),
  email: AntigravityAccountEmailSchema.optional()
};
export const AntigravityAccountRecordSchema = z.object({
  state: z.enum([
    "unknown",
    "signed_in",
    "signed_out",
    "unreachable",
    "unsupported"
  ]),
  ...AccountTimes
});
export type AntigravityAccountRecord = z.infer<
  typeof AntigravityAccountRecordSchema
>;
const AntigravityLoginFailureSchema = z.enum([
  "subscription_required",
  "access_denied",
  "network",
  "timeout",
  "failed"
]);
export type AntigravityLoginFailure = z.infer<
  typeof AntigravityLoginFailureSchema
>;
const ProfileIdSchema = z.union([z.literal("system"), z.uuid()]);
const LoginIdSchema = z.string().uuid();
const LoginStateSchema = z.discriminatedUnion("phase", [
  z.object({
    id: LoginIdSchema,
    phase: z.literal("starting"),
    notice: z.literal("network").optional()
  }),
  z.object({ id: LoginIdSchema, phase: z.enum(["waiting", "verifying"]) }),
  z.object({
    id: LoginIdSchema,
    phase: z.literal("failed"),
    error: AntigravityLoginFailureSchema
  })
]);
export const AntigravitySetupStateSchema = z.object({
  enabled: z.boolean(),
  platformSupported: z.boolean(),
  executable: z.object({
    state: z.enum(["unknown", "checking", "missing", "too_old", "ready"]),
    source: AntigravitySourceSchema.optional(),
    version: AntigravityVersionSchema.optional(),
    supportsLogin: z.boolean().optional()
  }),
  install: z.object({
    state: z.enum([
      "idle",
      "checking",
      "up_to_date",
      "update_available",
      "downloading",
      "downloaded",
      "installing",
      "failed"
    ]),
    version: AntigravityVersionSchema.optional(),
    receivedBytes: z.int().nonnegative().optional(),
    totalBytes: z.int().nonnegative().optional(),
    checkedAt: z.iso.datetime().optional(),
    error: z
      .enum([
        "network",
        "checksum",
        "verify",
        "busy",
        "disk",
        "space",
        "permission",
        "locked",
        "path",
        "unsupported",
        "other"
      ])
      .optional(),
    retry: z.enum(["download", "install"]).optional()
  }),
  accounts: z
    .object({
      activeId: ProfileIdSchema,
      profiles: z.array(
        AntigravityAccountRecordSchema.extend({ id: ProfileIdSchema })
      ),
      changing: z.boolean(),
      supported: z.boolean()
    })
    .optional(),
  account: z.object({
    state: AntigravityAccountRecordSchema.shape.state.or(z.literal("checking")),
    ...AccountTimes
  }),
  catalog: z.object({
    models: z.array(AntigravityModelSchema),
    fetchedAt: z.iso.datetime().optional(),
    fetching: z.boolean(),
    autoAttempted: z.boolean(),
    notice: z.enum(["version_changed", "relogin", "model_missing"]).optional(),
    lastRefreshError: z
      .object({ reason: AntigravityFailureReasonSchema, at: z.iso.datetime() })
      .optional()
  }),
  loginActive: z.boolean(),
  login: LoginStateSchema.optional(),
  runActive: z.boolean()
});
export type AntigravitySetupState = z.infer<typeof AntigravitySetupStateSchema>;
export const AntigravitySetupChangedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.setupChanged"),
    payload: AntigravitySetupStateSchema
  });

const AntigravityCatalogInputSchema = z.strictObject({
  mode: z.enum(["read", "auto", "refresh"])
});
const LoginInputSchema = z.strictObject({ loginId: LoginIdSchema });
const LoginSubmitInputSchema = LoginInputSchema.extend({
  code: z.string().max(8192)
});
const _AntigravityLoginStartResultSchema = LoginInputSchema.extend({
  url: z.url(),
  needsCode: z.boolean()
});
export type AntigravityLoginStartResult = z.infer<
  typeof _AntigravityLoginStartResultSchema
>;

export const AntigravityWorkInputSchema = z.object({
  workId: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/u)
    .refine((id) => !/^longbook_/iu.test(id))
});
const AntigravityLongWorkInputSchema = z.object({ workId: LongBookIdSchema });
const AntigravityMysteryWorkInputSchema = z.object({
  workId: MysteryBookIdSchema.pipe(AntigravityWorkInputSchema.shape.workId)
});
/** A short, script, wemedia, academic, mystery, or long work, for the mapping operations they share. */
export const AntigravityMappedWorkInputSchema = z.object({
  workId: AntigravityWorkInputSchema.shape.workId.or(LongBookIdSchema)
});
const MappedAgentSchema = z.enum(["antigravity", "claude-code", "codex", "pi"]);
/** The local agent whose folder is refreshed. Defaults to Antigravity. */
const mappedAgent = MappedAgentSchema.optional();
/** A team member mapped to a native subagent; `mcp` gives it the DeepWrite tools. */
const AntigravityTeamMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  mcp: z.boolean(),
  tools: z.enum(["full", "read", "none"]).optional(),
  modelTier: AntigravitySubagentModelTierSchema.optional()
});
export const AntigravityPrepareWorkInputSchema = z.union([
  AntigravityWorkInputSchema.extend({
    workType: z.enum(NON_LONG_EXTERNAL_AGENT_WORK_TYPES).optional(),
    longAgentId: z.undefined().optional()
  }),
  AntigravityLongWorkInputSchema.extend({ longAgentId: LongAgentIdSchema })
]);
export const AntigravityMappedSubagentSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(80),
  nativeName: z.string().min(1).max(120),
  modelTier: AntigravitySubagentModelTierSchema.optional()
});
export type AntigravityMappedSubagent = z.infer<
  typeof AntigravityMappedSubagentSchema
>;
export const AntigravityMappingResultSchema =
  AntigravityMappedWorkInputSchema.extend({
    cwd: z.string().min(1),
    home: z.string().min(1),
    tmp: z.string().min(1),
    sessionsFile: z.string().min(1),
    activePaths: z.array(z.string()).optional(),
    subagents: z.array(AntigravityMappedSubagentSchema).optional()
  });
type AntigravityMappingResult = z.infer<typeof AntigravityMappingResultSchema>;
const ProxyUrlSchema = z.string().min(1).optional();
const UseSystemProxySchema = z.boolean().optional();
export const AntigravityRuntimeSchema = AntigravityMappingResultSchema.extend({
  isolated: z.literal(true).optional(),
  proxyUrl: ProxyUrlSchema,
  useSystemProxy: UseSystemProxySchema,
  executable: z.string().min(1),
  bridgeCommand: z.string().min(1),
  bridgeEntry: z.string().min(1)
});

export const AntigravityMappingPathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((path) =>
    path
      .split("/")
      .every(
        (part) =>
          part && part !== "." && part !== ".." && !/[\\:\0]/u.test(part)
      )
  );
const WritebackEntrySchema = z.object({
  path: AntigravityMappingPathSchema,
  /** `overwrite` saves a copy even though its library entry has changed. */
  action: z.enum(["apply", "discard", "overwrite"])
});
export type AntigravityWritebackEntry = z.infer<typeof WritebackEntrySchema>;
export const AntigravityWritebackInputSchema =
  AntigravityMappedWorkInputSchema.extend({
    entries: z
      .array(WritebackEntrySchema)
      .min(1)
      .refine(
        (entries) =>
          new Set(entries.map(({ path }) => path)).size === entries.length
      )
  });
export const AntigravityMappingChangesSchema = z.array(
  z.object({
    path: AntigravityMappingPathSchema,
    /** The agent that holds this copy. Shared materials have none. */
    source: MappedAgentSchema.or(z.literal("legacy")).optional(),
    libraryId: z.string(),
    libraryTitle: z.string(),
    entryId: z.string(),
    title: z.string(),
    additions: z.int().nonnegative(),
    deletions: z.int().nonnegative(),
    conflict: z.boolean(),
    /** The library entry is gone, so there is nothing to save back to. */
    removed: z.boolean().optional(),
    readOnly: z.boolean(),
    sharedWorks: z.array(z.string())
  })
);
export type AntigravityMappingChange = z.infer<
  typeof AntigravityMappingChangesSchema
>[number];
export const AntigravityWritebackResultSchema = z.array(
  z.object({
    path: AntigravityMappingPathSchema,
    libraryId: z.string().optional(),
    status: z.enum([
      "applied",
      "discarded",
      "conflict",
      "read_only",
      "unchanged"
    ])
  })
);
export type AntigravityWritebackResult = z.infer<
  typeof AntigravityWritebackResultSchema
>;
const AcpFailureSchema = z.object({
  state: z.literal("failed"),
  reason: AntigravityFailureReasonSchema
});
export const AntigravityCatalogResultSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("ready"),
    models: z.array(AntigravityModelSchema).min(1),
    email: AntigravityAccountEmailSchema.optional()
  }),
  AcpFailureSchema
]);
export const AntigravityAccountVerificationResultSchema = z.discriminatedUnion(
  "state",
  [
    z.object({
      state: z.literal("verified"),
      email: AntigravityAccountEmailSchema.optional()
    }),
    AcpFailureSchema
  ]
);
export type AntigravityAccountVerificationResult = z.infer<
  typeof AntigravityAccountVerificationResultSchema
>;
export const AntigravityUsageBucketSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  window: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  remainingFraction: z.number().min(0).max(1),
  resetAt: z.iso.datetime().optional()
});
export type AntigravityUsageBucket = z.infer<
  typeof AntigravityUsageBucketSchema
>;

export const AntigravityUsageGroupSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  buckets: z.array(AntigravityUsageBucketSchema)
});
export type AntigravityUsageGroup = z.infer<typeof AntigravityUsageGroupSchema>;

export const AntigravityUsageFailureReasonSchema = z.enum([
  "not_installed",
  "unsupported",
  "sign_in_required",
  "timeout",
  "network",
  "parse_failed",
  "command_failed"
]);
export type AntigravityUsageFailureReason = z.infer<
  typeof AntigravityUsageFailureReasonSchema
>;

export const AntigravityUsageResultSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("ready"),
    fetchedAt: z.iso.datetime(),
    description: z.string().min(1).optional(),
    groups: z.array(AntigravityUsageGroupSchema)
  }),
  z.object({
    state: z.literal("failed"),
    reason: AntigravityUsageFailureReasonSchema
  })
]);
export type AntigravityUsageResult = z.infer<
  typeof AntigravityUsageResultSchema
>;

export const AntigravityDirectoriesSchema = AntigravityMappingResultSchema.omit(
  { workId: true, sessionsFile: true, subagents: true }
);
const AntigravityLaunchSchema = AntigravityDirectoriesSchema.extend({
  executable: z.string().min(1),
  isolated: z.literal(true).optional(),
  proxyUrl: ProxyUrlSchema,
  useSystemProxy: UseSystemProxySchema
});
export type AntigravityLaunch = z.infer<typeof AntigravityLaunchSchema>;

export interface AntigravityProcessEnvironmentOptions {
  isolatedHome?: string | undefined;
  proxyUrl?: string | undefined;
  useSystemProxy?: boolean | undefined;
}

const ANTIGRAVITY_PROXY_ENV_PATTERN =
  /^(?:(?:HTTP|HTTPS|ALL|SOCKS)_PROXY|NODE_USE_ENV_PROXY)$/iu;

export function createAntigravityProcessEnvironment(
  base: Record<string, string | undefined>,
  tmp: string,
  windows: boolean,
  proxy?: string | AntigravityProcessEnvironmentOptions
): Record<string, string | undefined> {
  const useSystemProxy =
    typeof proxy === "string" ? true : (proxy?.useSystemProxy ?? true);
  const rawProxyUrl = useSystemProxy
    ? typeof proxy === "string"
      ? proxy
      : proxy?.proxyUrl
    : undefined;
  const proxyUrl = rawProxyUrl?.trim() || undefined;
  const existingBypass: string[] = [];
  const filteredEntries: [string, string | undefined][] = [];
  for (const [key, value] of Object.entries(base)) {
    if (/^no_proxy$/iu.test(key)) {
      if (value) {
        existingBypass.push(
          ...value
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean)
        );
      }
      continue;
    }
    if (
      /^(?:(?:GEMINI|GOOGLE|AGY|ANTIGRAVITY|DEEPWRITE_AG_MCP)_|(?:BROWSER|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|TMPDIR|TMP|TEMP)$)/iu.test(
        key
      )
    ) {
      continue;
    }
    // Inherited proxy variables may carry a stale port (old shell exports, a
    // previous proxy client, or a value resolved earlier by the main process).
    // Only the freshly resolved URL is injected; without one, agy reads the OS
    // proxy itself.
    if (ANTIGRAVITY_PROXY_ENV_PATTERN.test(key)) {
      continue;
    }
    filteredEntries.push([key, value]);
  }
  const env = {
    ...Object.fromEntries(filteredEntries),
    TMPDIR: tmp,
    ...(windows ? { TMP: tmp, TEMP: tmp } : {}),
    AGY_CLI_DISABLE_AUTO_UPDATE: "true"
  } as Record<string, string | undefined>;
  if (typeof proxy === "object" && proxy.isolatedHome) {
    env.GEMINI_HOME = proxy.isolatedHome;
    env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1";
  }
  if (proxyUrl) {
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"]) {
      env[name] = proxyUrl;
      env[name.toLowerCase()] = proxyUrl;
    }
  }
  const bypass = [
    ...new Set([...existingBypass, "localhost", "127.0.0.1", "::1"])
  ].join(",");
  env.NO_PROXY = bypass;
  env.no_proxy = bypass;
  return env;
}

const EmptyPayload = z.strictObject({});
const AntigravitySetupCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.setupState"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.detect"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.checkUpdate"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.download"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.cancelDownload"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.install"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.updateLocal"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.verifyAccount"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.login.start"),
    payload: z.strictObject({ isolated: z.literal(true).optional() })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.account.import"),
    payload: z.strictObject({
      refreshToken: z
        .string()
        .trim()
        .min(1)
        .max(8192)
        .regex(/^[A-Za-z0-9._~+/=-]+$/u)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.account.switch"),
    payload: z.strictObject({ id: ProfileIdSchema })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.account.remove"),
    payload: z.strictObject({ id: z.uuid() })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.login.submit"),
    payload: LoginSubmitInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.login.cancel"),
    payload: LoginInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.catalog"),
    payload: AntigravityCatalogInputSchema
  })
] as const;
export type AntigravitySetupCommand = z.infer<
  (typeof AntigravitySetupCommandSchemas)[number]
>;

export const AntigravityCommandSchemas = [
  ...AntigravitySetupCommandSchemas,
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.status"),
    payload: z.strictObject({ refresh: z.boolean().optional() })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.usage"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.prepareWork"),
    payload: AntigravityPrepareWorkInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.mappingChanges"),
    payload: AntigravityMappedWorkInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.applyMappingWriteback"),
    payload: AntigravityWritebackInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.antigravity_prepare_work"),
    payload: z.discriminatedUnion("workType", [
      AntigravityWorkInputSchema.extend({
        workType: z.literal("short"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("script"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("wemedia"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("academic"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }),
      AntigravityMysteryWorkInputSchema.extend({
        workType: z.literal("mystery"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }),
      AntigravityLongWorkInputSchema.extend({
        workType: z.literal("long"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema),
        agent: mappedAgent
      }).strict()
    ])
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.antigravity_prepare_runtime"),
    payload: z.strictObject({ agent: mappedAgent })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.antigravity_catalog"),
    payload: AntigravityLaunchSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.antigravity_release"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.antigravity_verify_account"),
    payload: AntigravityLaunchSchema
  })
] as const;

export interface AntigravityApi {
  setupState(): Promise<AntigravitySetupState>;
  detect(): Promise<AntigravitySetupState>;
  checkUpdate(): Promise<AntigravitySetupState>;
  download(): Promise<AntigravitySetupState>;
  cancelDownload(): Promise<AntigravitySetupState>;
  install(): Promise<AntigravitySetupState>;
  updateLocal(): Promise<AntigravitySetupState>;
  verifyAccount(): Promise<AntigravitySetupState>;
  importAccount(refreshToken: string): Promise<AntigravitySetupState>;
  switchAccount(id: string): Promise<AntigravitySetupState>;
  removeAccount(id: string): Promise<AntigravitySetupState>;
  login: {
    start(input?: { isolated: true }): Promise<AntigravityLoginStartResult>;
    submit(
      input: z.infer<typeof LoginSubmitInputSchema>
    ): Promise<AntigravitySetupState>;
    cancel(
      input: z.infer<typeof LoginInputSchema>
    ): Promise<AntigravitySetupState>;
  };
  catalog(
    input: z.infer<typeof AntigravityCatalogInputSchema>
  ): Promise<AntigravitySetupState>;
  onSetupChanged(listener: (state: AntigravitySetupState) => void): () => void;
  status(refresh?: boolean): Promise<AntigravityStatus>;
  usage(): Promise<AntigravityUsageResult>;
  prepareWork(
    workId: string,
    target?: LongAgentId | NonLongExternalAgentWorkType
  ): Promise<AntigravityMappingResult>;
  runForVerification(
    input: import("./external-control/run-tools").AntigravityVerificationRunInput
  ): Promise<import("./external-control/run-tools").ExternalAgentRun>;
  mappingChanges(workId: string): Promise<AntigravityMappingChange[]>;
  applyMappingWriteback(
    workId: string,
    entries: AntigravityWritebackEntry[]
  ): Promise<AntigravityWritebackResult>;
}

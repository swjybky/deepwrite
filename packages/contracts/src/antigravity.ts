import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { LongAgentIdSchema, type LongAgentId } from "./long-workspace/agents";
import { LongBookIdSchema } from "./long-workspace/ids";

const OptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1)
});
export const AntigravityModelSchema = OptionSchema.extend({
  thoughtLevels: z.array(OptionSchema),
  defaultThoughtLevel: z.string().optional()
});
export type AntigravityModel = z.infer<typeof AntigravityModelSchema>;

export const AntigravityFailureReasonSchema = z.enum([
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

export const AntigravitySourceSchema = z.enum(["managed", "local"]);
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

const AccountTimes = {
  lastVerifiedAt: z.iso.datetime().optional(),
  lastLoginAt: z.iso.datetime().optional()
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
export const AntigravityLoginFailureSchema = z.enum([
  "subscription_required",
  "access_denied",
  "network",
  "timeout",
  "failed"
]);
export type AntigravityLoginFailure = z.infer<
  typeof AntigravityLoginFailureSchema
>;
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
        "unsupported",
        "other"
      ])
      .optional(),
    retry: z.enum(["download", "install"]).optional()
  }),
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

export const AntigravityCatalogInputSchema = z.strictObject({
  mode: z.enum(["read", "auto", "refresh"])
});
const LoginInputSchema = z.strictObject({ loginId: LoginIdSchema });
const LoginSubmitInputSchema = LoginInputSchema.extend({
  code: z.string().max(8192)
});
export const AntigravityLoginStartResultSchema = LoginInputSchema.extend({
  url: z.url(),
  needsCode: z.boolean()
});
export type AntigravityLoginStartResult = z.infer<
  typeof AntigravityLoginStartResultSchema
>;

export const AntigravityWorkInputSchema = z.object({
  workId: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/u)
    .refine((id) => !/^longbook_/iu.test(id))
});
const AntigravityLongWorkInputSchema = z.object({ workId: LongBookIdSchema });
/** A short, script, or long work, for the mapping operations all three share. */
export const AntigravityMappedWorkInputSchema = z.object({
  workId: AntigravityWorkInputSchema.shape.workId.or(LongBookIdSchema)
});
/** A team member mapped to a native subagent; `mcp` gives it the DeepWrite tools. */
const AntigravityTeamMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  mcp: z.boolean(),
  tools: z.enum(["full", "read", "none"]).optional()
});
export const AntigravityPrepareWorkInputSchema = z.union([
  AntigravityWorkInputSchema.extend({
    workType: z.enum(["short", "script"]).optional(),
    longAgentId: z.undefined().optional()
  }),
  AntigravityLongWorkInputSchema.extend({ longAgentId: LongAgentIdSchema })
]);
export const AntigravityMappingResultSchema =
  AntigravityMappedWorkInputSchema.extend({
    cwd: z.string().min(1),
    home: z.string().min(1),
    tmp: z.string().min(1),
    sessionsFile: z.string().min(1)
  });
export type AntigravityMappingResult = z.infer<
  typeof AntigravityMappingResultSchema
>;
const ProxyUrlSchema = z.string().min(1).optional();
export const AntigravityRuntimeSchema = AntigravityMappingResultSchema.extend({
  proxyUrl: ProxyUrlSchema,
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
  action: z.enum(["apply", "discard"])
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
    libraryId: z.string(),
    libraryTitle: z.string(),
    entryId: z.string(),
    title: z.string(),
    additions: z.int().nonnegative(),
    deletions: z.int().nonnegative(),
    conflict: z.boolean(),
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
    models: z.array(AntigravityModelSchema).min(1)
  }),
  AcpFailureSchema
]);
export const AntigravityAccountVerificationResultSchema = z.discriminatedUnion(
  "state",
  [z.object({ state: z.literal("verified") }), AcpFailureSchema]
);
export const AntigravityDirectoriesSchema = AntigravityMappingResultSchema.omit(
  { workId: true, sessionsFile: true }
);
const AntigravityLaunchSchema = AntigravityDirectoriesSchema.extend({
  executable: z.string().min(1),
  proxyUrl: ProxyUrlSchema
});
export type AntigravityLaunch = z.infer<typeof AntigravityLaunchSchema>;

export function createAntigravityProcessEnvironment(
  base: Record<string, string | undefined>,
  tmp: string,
  windows: boolean,
  proxyUrl?: string
): Record<string, string | undefined> {
  const env = {
    ...Object.fromEntries(
      Object.entries(base).filter(
        ([key]) =>
          !/^(?:(?:GEMINI|GOOGLE|AGY|ANTIGRAVITY|DEEPWRITE_AG_MCP)_|(?:BROWSER|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|TMPDIR|TMP|TEMP)$)/iu.test(
            key
          )
      )
    ),
    TMPDIR: tmp,
    ...(windows ? { TMP: tmp, TEMP: tmp } : {}),
    AGY_CLI_DISABLE_AUTO_UPDATE: "true"
  } as Record<string, string | undefined>;
  if (proxyUrl) {
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"]) {
      const lower = name.toLowerCase();
      if (env[name] === undefined && env[lower] === undefined) {
        env[name] = proxyUrl;
        env[lower] = proxyUrl;
      }
    }
  }
  const bypass = [
    ...new Set(
      [
        ...(env.NO_PROXY ?? "").split(","),
        ...(env.no_proxy ?? "").split(","),
        "localhost",
        "127.0.0.1",
        "::1"
      ].filter(Boolean)
    )
  ].join(",");
  env.NO_PROXY = bypass;
  env.no_proxy = bypass;
  return env;
}

const EmptyPayload = z.strictObject({});
export const AntigravitySetupCommandSchemas = [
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
    type: z.literal("antigravity.verifyAccount"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("antigravity.login.start"),
    payload: EmptyPayload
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
        members: z.array(AntigravityTeamMemberSchema)
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("script"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema)
      }),
      AntigravityLongWorkInputSchema.extend({
        workType: z.literal("long"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(AntigravityTeamMemberSchema)
      }).strict()
    ])
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.antigravity_prepare_runtime"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.antigravity_catalog"),
    payload: AntigravityLaunchSchema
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
  verifyAccount(): Promise<AntigravitySetupState>;
  login: {
    start(): Promise<AntigravityLoginStartResult>;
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
  prepareWork(
    workId: string,
    target?: LongAgentId | "short" | "script"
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

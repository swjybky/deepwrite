import { z } from "zod";
import {
  AntigravityMappedSubagentSchema,
  AntigravityMappedWorkInputSchema,
  AntigravityMappingPathSchema,
  AntigravityModelSchema,
  AntigravityPrepareWorkInputSchema,
  AntigravityWorkInputSchema,
  AntigravityWritebackInputSchema,
  AntigravityWritebackResultSchema,
  type AntigravityMappingChange,
  type AntigravityWritebackEntry,
  type AntigravityWritebackResult,
  type NonLongExternalAgentWorkType
} from "./antigravity";
import { EnvelopeBaseSchema } from "./envelope";
import { type LongAgentId } from "./long-workspace/agents";
import { LongBookIdSchema } from "./long-workspace/ids";
import { MysteryBookIdSchema } from "./mystery/manifest";

// Keep caller deadlines above the complete bounded handshake, including one
// token renewal and retry. Individual stages report their own failures.
export const OFFICIAL_AGENT_CONNECT_TIMEOUT_MS = 30_000;
export const OFFICIAL_AGENT_AUTH_TIMEOUT_MS = 20_000;
export const OFFICIAL_AGENT_PING_TIMEOUT_MS = 20_000;
export const OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS = 10_000;
export const OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS = 20_000;
export const OFFICIAL_AGENT_HANDSHAKE_BUDGET_MS =
  2 *
    (OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS +
      OFFICIAL_AGENT_CONNECT_TIMEOUT_MS +
      OFFICIAL_AGENT_AUTH_TIMEOUT_MS) +
  OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS +
  15_000;
export const OFFICIAL_AGENT_TEST_TIMEOUT_MS =
  OFFICIAL_AGENT_HANDSHAKE_BUDGET_MS + OFFICIAL_AGENT_PING_TIMEOUT_MS;

export const OfficialAgentConnectionErrorCodeSchema = z.enum([
  "proxy_resolution_failed",
  "connect_timeout",
  "dns_error",
  "tcp_error",
  "tls_error",
  "proxy_error",
  "upgrade_error",
  "auth_error",
  "auth_timeout",
  "token_expired",
  "token_refresh_failed",
  "ping_timeout",
  "ping_error",
  "closed",
  "disconnected",
  "connection_failed",
  "ticket_error"
]);
export type OfficialAgentConnectionErrorCode = z.infer<
  typeof OfficialAgentConnectionErrorCodeSchema
>;

export const OfficialAgentProxyRoutesSchema = z.array(z.string().min(1)).min(1);

const OfficialAgentSha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);

export const OfficialAgentModelPricingSchema = z.object({
  input: z.string(),
  output: z.string(),
  cacheRead: z.string(),
  cacheWrite: z.string()
});
export type OfficialAgentModelPricing = z.infer<
  typeof OfficialAgentModelPricingSchema
>;

export const OfficialAgentModelSchema = AntigravityModelSchema.extend({
  pricingUsdPerMillion: OfficialAgentModelPricingSchema.optional(),
  priced: z.boolean().optional()
});
export type OfficialAgentModel = z.infer<typeof OfficialAgentModelSchema>;

export const OfficialAgentHostHealthStatusSchema = z.enum([
  "unknown",
  "online",
  "degraded",
  "offline"
]);

export const OfficialAgentHostSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  region: z.string(),
  description: z.string(),
  publicWsUrl: z.string().min(1),
  healthStatus: OfficialAgentHostHealthStatusSchema,
  maintenanceMode: z.boolean(),
  selectable: z.boolean(),
  activeRuns: z.number().int().nonnegative(),
  maxConcurrentRuns: z.number().int().positive(),
  queuedRuns: z.number().int().nonnegative(),
  maxQueueSize: z.number().int().nonnegative(),
  maxTenantConcurrentRuns: z.number().int().positive(),
  queueTimeoutSeconds: z.number().int().positive(),
  maxProjectsPerUser: z.number().int().positive(),
  models: z.array(OfficialAgentModelSchema)
});
export type OfficialAgentHost = z.infer<typeof OfficialAgentHostSchema>;

export const OfficialAgentModelQuotaSummarySchema = z.object({
  currency: z.literal("CNY"),
  status: z.string().min(1),
  unlimited: z.boolean(),
  total: z.string().nullable(),
  used: z.string(),
  remaining: z.string().nullable(),
  targetRevision: z.string().optional()
});
export type OfficialAgentModelQuotaSummary = z.infer<
  typeof OfficialAgentModelQuotaSummarySchema
>;

export const OfficialAgentWalletSchema = z.object({
  currency: z.literal("USD"),
  status: z.enum(["active", "frozen"]),
  totalCredited: z.string(),
  used: z.string(),
  reserved: z.string(),
  available: z.string(),
  debt: z.string(),
  lastSelectedHostId: z.string().nullable()
});
export type OfficialAgentWallet = z.infer<typeof OfficialAgentWalletSchema>;

export const OfficialAgentTransferPolicySchema = z.object({
  enabled: z.boolean(),
  cnyPerUsd: z.string(),
  cnyPerUsdMicros: z.number().int().positive().optional(),
  minTransferCny: z.string(),
  maxTransferCny: z.string(),
  minStartBalanceUsd: z.string()
});
export type OfficialAgentTransferPolicy = z.infer<
  typeof OfficialAgentTransferPolicySchema
>;

export const OfficialAgentOverviewSchema = z.object({
  queriedAt: z.string().min(1),
  tenantId: z.string().min(1),
  keyName: z.string(),
  modelQuota: OfficialAgentModelQuotaSummarySchema,
  agentWallet: OfficialAgentWalletSchema,
  transferPolicy: OfficialAgentTransferPolicySchema,
  hosts: z.array(OfficialAgentHostSchema)
});
export type OfficialAgentOverview = z.infer<typeof OfficialAgentOverviewSchema>;

export const OfficialAgentTransferInputSchema = z.object({
  tenantId: z.string().min(1).optional(),
  amountCny: z.string().trim().min(1).max(64),
  idempotencyKey: z.string().trim().min(1).max(160)
});
export type OfficialAgentTransferInput = z.infer<
  typeof OfficialAgentTransferInputSchema
>;

export const OfficialAgentTransferResultSchema = z.object({
  transferId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  cnyDeducted: z.string(),
  usdCredited: z.string(),
  cnyPerUsd: z.string(),
  modelQuota: OfficialAgentModelQuotaSummarySchema,
  agentWallet: OfficialAgentWalletSchema
});
export type OfficialAgentTransferResult = z.infer<
  typeof OfficialAgentTransferResultSchema
>;

export const OfficialAgentTransferHistoryItemSchema = z.object({
  transferId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  cnyDeducted: z.string(),
  cnyMicros: z.number().int().nonnegative(),
  usdCredited: z.string(),
  usdMicros: z.number().int().nonnegative(),
  cnyPerUsd: z.string(),
  createdAt: z.string().min(1)
});
export type OfficialAgentTransferHistoryItem = z.infer<
  typeof OfficialAgentTransferHistoryItemSchema
>;

export const OfficialAgentTransferListSchema = z.object({
  items: z.array(OfficialAgentTransferHistoryItemSchema),
  nextBefore: z.string().nullable()
});
export type OfficialAgentTransferList = z.infer<
  typeof OfficialAgentTransferListSchema
>;

export const OfficialAgentListTransfersInputSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  before: z.string().trim().min(1).max(120).optional()
});
export type OfficialAgentListTransfersInput = z.infer<
  typeof OfficialAgentListTransfersInputSchema
>;

export const OfficialAgentHostProjectSchema = z.object({
  workId: z.string().min(1),
  storageBytes: z.number().int().nonnegative(),
  lastSyncedAt: z.string().min(1),
  lastRunAt: z.string().nullable().optional(),
  activeRun: z.boolean()
});
export type OfficialAgentHostProject = z.infer<
  typeof OfficialAgentHostProjectSchema
>;

export const OfficialAgentHostProjectsResultSchema = z.object({
  hostId: z.string().min(1),
  currentCount: z.number().int().nonnegative(),
  maxProjectsPerUser: z.number().int().positive(),
  projects: z.array(OfficialAgentHostProjectSchema)
});
export type OfficialAgentHostProjectsResult = z.infer<
  typeof OfficialAgentHostProjectsResultSchema
>;

export const OfficialAgentDeleteHostProjectResultSchema = z.object({
  deleted: z.boolean(),
  workId: z.string().min(1),
  currentCount: z.number().int().nonnegative(),
  maxProjectsPerUser: z.number().int().positive()
});
export type OfficialAgentDeleteHostProjectResult = z.infer<
  typeof OfficialAgentDeleteHostProjectResultSchema
>;

export const OfficialAgentSessionTokenSchema = z.object({
  hostId: z.string().min(1),
  hostName: z.string().min(1),
  wsUrl: z.string().min(1),
  token: z.string().min(1),
  expiresAt: z.string().min(1),
  maxTenantConcurrentRuns: z.number().int().positive(),
  maxProjectsPerUser: z.number().int().positive(),
  queueTimeoutSeconds: z.number().int().positive()
});
export type OfficialAgentSessionToken = z.infer<
  typeof OfficialAgentSessionTokenSchema
>;

const SiteModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((id) => id !== "." && id !== "..");
const SiteModelAffinitySchema = z.object({
  publicModelId: SiteModelIdSchema,
  dwSessionId: z.string().trim().min(1).max(200).optional()
});
export const SiteModelSessionInputSchema = SiteModelAffinitySchema.extend({
  workId: z
    .string()
    .regex(/^[a-zA-Z0-9._:@-]{1,180}$/)
    .refine((id) => id !== "." && !id.includes("..")),
  excludeHostIds: z.array(z.string().trim().min(1).max(120)).max(2).optional()
});
export type SiteModelSessionInput = z.infer<typeof SiteModelSessionInputSchema>;

export const SiteModelRouteSchema = z.object({
  publicModelId: SiteModelIdSchema,
  upstreamModelId: z.string().trim().min(1).max(240),
  hasFallbackHosts: z.boolean()
});
export const SiteModelSessionTokenSchema = OfficialAgentSessionTokenSchema.omit(
  {
    maxProjectsPerUser: true
  }
).extend({
  ...SiteModelRouteSchema.shape,
  routingReason: z.string().min(1),
  expiresAt: z.string().datetime({ offset: true }),
  wsUrl: z.url().refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      (url.protocol === "wss:" ||
        (url.protocol === "ws:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  })
});
export type SiteModelSessionToken = z.infer<typeof SiteModelSessionTokenSchema>;

export const OfficialAgentWorkHostBindingSchema = z.object({
  siteModel: SiteModelAffinitySchema.optional(),
  hostId: z.string().min(1),
  boundAt: z.string().min(1)
});
export type OfficialAgentWorkHostBinding = z.infer<
  typeof OfficialAgentWorkHostBindingSchema
>;

export const OfficialAgentSelectedHostUnavailableReasonSchema = z.enum([
  "offline",
  "maintenance",
  "missing"
]);
export type OfficialAgentSelectedHostUnavailableReason = z.infer<
  typeof OfficialAgentSelectedHostUnavailableReasonSchema
>;

const OfficialAgentConnectionStatusSchema = z.enum([
  "disconnected",
  "connecting",
  "connected",
  "error"
]);
export type OfficialAgentConnectionStatus = z.infer<
  typeof OfficialAgentConnectionStatusSchema
>;

export const OfficialAgentConfigStateSchema = z.object({
  hasSiteApiKey: z.boolean(),
  keyName: z.string().optional(),
  tenantId: z.string().optional(),
  modelQuota: OfficialAgentModelQuotaSummarySchema.nullable(),
  wallet: OfficialAgentWalletSchema.nullable(),
  transferPolicy: OfficialAgentTransferPolicySchema.nullable(),
  hosts: z.array(OfficialAgentHostSchema),
  selectedHostId: z.string().nullable(),
  selectedHostUnavailableReason:
    OfficialAgentSelectedHostUnavailableReasonSchema.optional(),
  workHostBindings: z.record(z.string(), OfficialAgentWorkHostBindingSchema),
  models: z.array(OfficialAgentModelSchema),
  disabledModelIds: z.array(z.string().min(1)),
  overviewFetchedAt: z.string().optional(),
  connectionStatus: OfficialAgentConnectionStatusSchema,
  latencyMs: z.number().int().nonnegative().optional(),
  lastError: z.string().optional(),
  lastErrorCode: OfficialAgentConnectionErrorCodeSchema.optional()
});
export type OfficialAgentConfigState = z.infer<
  typeof OfficialAgentConfigStateSchema
>;

export const OfficialAgentDirtyFileSchema = z.object({
  path: AntigravityMappingPathSchema,
  baseSha256: OfficialAgentSha256Schema,
  newSha256: OfficialAgentSha256Schema,
  content: z.string()
});
export type OfficialAgentDirtyFile = z.infer<
  typeof OfficialAgentDirtyFileSchema
>;

const OfficialAgentMappingSourceSchema = z.object({
  path: AntigravityMappingPathSchema,
  kind: z.enum(["fixed", "material", "skill"]),
  sha256: OfficialAgentSha256Schema,
  size: z.number().int().nonnegative(),
  content: z.string(),
  libraryId: z.string().optional(),
  entryId: z.string().optional(),
  libraryTitle: z.string().optional(),
  title: z.string().optional(),
  baseRevision: z.string().optional()
});
export type OfficialAgentMappingSource = z.infer<
  typeof OfficialAgentMappingSourceSchema
>;

export const OfficialAgentMappingBundleSchema = z.object({
  workId: AntigravityMappedWorkInputSchema.shape.workId,
  treeHash: OfficialAgentSha256Schema,
  sources: z.array(OfficialAgentMappingSourceSchema).max(5000),
  subagents: z.array(AntigravityMappedSubagentSchema).max(5000).optional()
});
export type OfficialAgentMappingBundle = z.infer<
  typeof OfficialAgentMappingBundleSchema
>;

const OfficialAgentCredentialScopeSchema = z.object({
  credentialGeneration: z.string().min(1),
  tenantId: z.string().min(1)
});
export type OfficialAgentCredentialScope = z.infer<
  typeof OfficialAgentCredentialScopeSchema
>;

export const OfficialAgentRuntimeSchema =
  AntigravityMappedWorkInputSchema.extend({
    provider: z.literal("official-agent"),
    siteModel: SiteModelRouteSchema.optional(),
    scope: OfficialAgentCredentialScopeSchema,
    hostId: z.string().min(1),
    hostName: z.string().min(1),
    wsUrl: z.string().min(1),
    token: z.string().min(1),
    tokenExpiresAt: z.string().min(1),
    queueTimeoutSeconds: z.number().int().positive().optional(),
    treeHash: OfficialAgentSha256Schema,
    sources: z.array(OfficialAgentMappingSourceSchema).max(5000),
    subagents: z.array(AntigravityMappedSubagentSchema).max(5000).optional()
  });

export const OfficialAgentSyncWorkResultSchema = z.object({
  workId: AntigravityMappedWorkInputSchema.shape.workId,
  treeHash: OfficialAgentSha256Schema,
  status: z.enum(["up_to_date", "committed"]),
  uploadedBlobs: z.number().int().nonnegative(),
  dirtyPaths: z.array(AntigravityMappingPathSchema)
});
export type OfficialAgentSyncWorkResult = z.infer<
  typeof OfficialAgentSyncWorkResultSchema
>;

export const OfficialAgentPingResultSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  hostId: z.string().optional(),
  tenantId: z.string().optional(),
  keyName: z.string().optional(),
  maxTenantConcurrentRuns: z.number().int().positive().optional(),
  maxProjectsPerUser: z.number().int().positive().optional(),
  queueTimeoutSeconds: z.number().int().positive().optional()
});
export type OfficialAgentPingResult = z.infer<
  typeof OfficialAgentPingResultSchema
>;

export const OfficialAgentStateChangedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.stateChanged"),
    payload: OfficialAgentConfigStateSchema
  });

export const OfficialAgentDirtyFilesEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.dirtyFilesUpdated"),
    payload: z.object({
      workId: AntigravityMappedWorkInputSchema.shape.workId,
      dirtyFiles: z.array(OfficialAgentDirtyFileSchema)
    })
  });

const OfficialAgentTeamMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  mcp: z.boolean(),
  tools: z.enum(["full", "read", "none"]).optional()
});

const EmptyPayload = z.strictObject({});

const OfficialAgentSelectHostInputSchema = z.object({
  hostId: z.string().trim().min(1).max(120)
});

const OfficialAgentHostIdInputSchema = z.object({
  hostId: z.string().trim().min(1).max(120)
});

const OfficialAgentDeleteHostProjectInputSchema = z.object({
  hostId: z.string().trim().min(1).max(120),
  workId: z.string().trim().min(1).max(180)
});

const OfficialAgentTestConnectionInputSchema = z.object({
  hostId: z.string().trim().min(1).max(120).optional()
});

const OfficialAgentSetModelEnabledInputSchema = z.object({
  modelId: z.string().trim().min(1).max(200),
  enabled: z.boolean()
});

const OfficialAgentRefreshSessionTokenInputSchema = z.object({
  scope: OfficialAgentCredentialScopeSchema,
  hostId: z.string().trim().min(1).max(120),
  forceRefresh: z.boolean().optional()
});

export const OfficialAgentCoreWritebackResultSchema = z.object({
  results: AntigravityWritebackResultSchema,
  ackEntries: z.array(
    z.object({
      path: AntigravityMappingPathSchema,
      sha256: OfficialAgentSha256Schema
    })
  ),
  discardPaths: z.array(AntigravityMappingPathSchema)
});
export type OfficialAgentCoreWritebackResult = z.infer<
  typeof OfficialAgentCoreWritebackResultSchema
>;

export const OfficialAgentCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.getState"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.getOverview"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.refresh"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.selectHost"),
    payload: OfficialAgentSelectHostInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.transferQuota"),
    payload: OfficialAgentTransferInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.listTransfers"),
    payload: OfficialAgentListTransfersInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.listHostProjects"),
    payload: OfficialAgentHostIdInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.deleteHostProject"),
    payload: OfficialAgentDeleteHostProjectInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.testConnection"),
    payload: OfficialAgentTestConnectionInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.setModelEnabled"),
    payload: OfficialAgentSetModelEnabledInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.syncWork"),
    payload: AntigravityPrepareWorkInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.mappingChanges"),
    payload: AntigravityMappedWorkInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.applyMappingWriteback"),
    payload: AntigravityWritebackInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.issueSiteModelSession"),
    payload: SiteModelSessionInputSchema.extend({
      renewal: z.boolean().optional(),
      scope: OfficialAgentCredentialScopeSchema
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.refreshSessionToken"),
    payload: OfficialAgentRefreshSessionTokenInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.official_agent_mapping_sources"),
    payload: z.discriminatedUnion("workType", [
      AntigravityWorkInputSchema.extend({
        workType: z.literal("short"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(OfficialAgentTeamMemberSchema)
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("script"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(OfficialAgentTeamMemberSchema)
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("wemedia"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(OfficialAgentTeamMemberSchema)
      }),
      AntigravityWorkInputSchema.extend({
        workType: z.literal("academic"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(OfficialAgentTeamMemberSchema)
      }),
      z.object({
        workId: MysteryBookIdSchema.pipe(
          AntigravityWorkInputSchema.shape.workId
        ),
        workType: z.literal("mystery"),
        instructions: z.string().min(1),
        rules: z.string().min(1),
        members: z.array(OfficialAgentTeamMemberSchema)
      }),
      z
        .object({
          workId: LongBookIdSchema,
          workType: z.literal("long"),
          instructions: z.string().min(1),
          rules: z.string().min(1),
          members: z.array(OfficialAgentTeamMemberSchema)
        })
        .strict()
    ])
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.official_agent_record_dirty"),
    payload: z.object({
      workId: AntigravityMappedWorkInputSchema.shape.workId,
      dirtyFiles: z.array(OfficialAgentDirtyFileSchema)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.official_agent_mapping_changes"),
    payload: AntigravityMappedWorkInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("core.official_agent_apply_writeback"),
    payload: AntigravityWritebackInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_sync"),
    payload: z.object({
      scope: OfficialAgentCredentialScopeSchema,
      hostId: z.string().min(1),
      wsUrl: z.string().min(1),
      token: z.string().min(1),
      tokenExpiresAt: z.string().min(1),
      workId: AntigravityMappedWorkInputSchema.shape.workId,
      treeHash: OfficialAgentSha256Schema,
      sources: z.array(OfficialAgentMappingSourceSchema).max(5000)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_writeback_ack"),
    payload: z.object({
      siteModel: SiteModelRouteSchema.optional(),
      scope: OfficialAgentCredentialScopeSchema,
      hostId: z.string().min(1),
      wsUrl: z.string().min(1),
      token: z.string().min(1),
      tokenExpiresAt: z.string().min(1),
      workId: AntigravityMappedWorkInputSchema.shape.workId,
      ackEntries: z.array(
        z.object({
          path: AntigravityMappingPathSchema,
          sha256: OfficialAgentSha256Schema
        })
      ),
      discardPaths: z.array(AntigravityMappingPathSchema)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_resolve_proxy"),
    payload: z.object({
      wsUrl: z
        .string()
        .url()
        .refine((url) => /^wss?:\/\//iu.test(url))
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_ping"),
    payload: z.object({
      scope: OfficialAgentCredentialScopeSchema,
      hostId: z.string().min(1),
      wsUrl: z.string().min(1),
      token: z.string().min(1),
      tokenExpiresAt: z.string().min(1)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_disconnect"),
    payload: z.strictObject({ walletOnly: z.boolean().optional() })
  })
] as const;

export interface OfficialAgentApi {
  getState(): Promise<OfficialAgentConfigState>;
  getOverview(): Promise<OfficialAgentConfigState>;
  refresh(): Promise<OfficialAgentConfigState>;
  selectHost(hostId: string): Promise<OfficialAgentConfigState>;
  transferQuota(
    input: OfficialAgentTransferInput
  ): Promise<OfficialAgentTransferResult>;
  listTransfers(
    input?: OfficialAgentListTransfersInput
  ): Promise<OfficialAgentTransferList>;
  listHostProjects(hostId: string): Promise<OfficialAgentHostProjectsResult>;
  deleteHostProject(
    hostId: string,
    workId: string
  ): Promise<OfficialAgentDeleteHostProjectResult>;
  testConnection(hostId?: string): Promise<OfficialAgentConfigState>;
  setModelEnabled(
    modelId: string,
    enabled: boolean
  ): Promise<OfficialAgentConfigState>;
  syncWork(
    workId: string,
    target?: LongAgentId | NonLongExternalAgentWorkType
  ): Promise<OfficialAgentSyncWorkResult>;
  mappingChanges(workId: string): Promise<AntigravityMappingChange[]>;
  applyMappingWriteback(
    workId: string,
    entries: AntigravityWritebackEntry[]
  ): Promise<AntigravityWritebackResult>;
  onStateChanged(
    listener: (state: OfficialAgentConfigState) => void
  ): () => void;
  onDirtyFilesUpdated(
    listener: (payload: {
      workId: string;
      dirtyFiles: OfficialAgentDirtyFile[];
    }) => void
  ): () => void;
}

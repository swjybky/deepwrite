import { z } from "zod";
import {
  AntigravityMappedWorkInputSchema,
  AntigravityMappingChangesSchema,
  AntigravityMappingPathSchema,
  AntigravityModelSchema,
  AntigravityPrepareWorkInputSchema,
  AntigravityWorkInputSchema,
  AntigravityWritebackInputSchema,
  AntigravityWritebackResultSchema,
  type AntigravityMappingChange,
  type AntigravityWritebackEntry,
  type AntigravityWritebackResult
} from "./antigravity";
import { EnvelopeBaseSchema } from "./envelope";
import { type LongAgentId } from "./long-workspace/agents";
import { LongBookIdSchema } from "./long-workspace/ids";

export const DEFAULT_OFFICIAL_AGENT_GATEWAY_URL = "http://127.0.0.1:8787";

export const OfficialAgentSha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);

export const OfficialAgentModelSchema = AntigravityModelSchema;
export type OfficialAgentModel = z.infer<typeof OfficialAgentModelSchema>;

export const OfficialAgentQuotaSchema = z.object({
  mode: z.enum(["unlimited", "tokens", "requests"]),
  unlimited: z.boolean(),
  limit: z.number().nonnegative().nullable(),
  used: z.number().nonnegative(),
  remaining: z.number().nonnegative().nullable()
});
export type OfficialAgentQuota = z.infer<typeof OfficialAgentQuotaSchema>;

export const OfficialAgentConnectionStatusSchema = z.enum([
  "disconnected",
  "connecting",
  "connected",
  "error"
]);
export type OfficialAgentConnectionStatus = z.infer<
  typeof OfficialAgentConnectionStatusSchema
>;

export const OfficialAgentConfigStateSchema = z.object({
  gatewayUrl: z.string().url(),
  hasApiKey: z.boolean(),
  keyName: z.string().optional(),
  tenantId: z.string().optional(),
  maxConcurrentRuns: z.number().int().positive().optional(),
  quota: OfficialAgentQuotaSchema.nullable(),
  quotaQueriedAt: z.iso.datetime().optional(),
  models: z.array(OfficialAgentModelSchema),
  disabledModelIds: z.array(z.string().min(1)),
  modelsFetchedAt: z.iso.datetime().optional(),
  connectionStatus: OfficialAgentConnectionStatusSchema,
  latencyMs: z.number().int().nonnegative().optional(),
  lastError: z.string().optional()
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

export const OfficialAgentMappingSourceSchema = z.object({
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
  sources: z.array(OfficialAgentMappingSourceSchema).max(5000)
});
export type OfficialAgentMappingBundle = z.infer<
  typeof OfficialAgentMappingBundleSchema
>;

export const OfficialAgentRuntimeSchema =
  AntigravityMappedWorkInputSchema.extend({
    provider: z.literal("official-agent"),
    gatewayUrl: z.string().url(),
    wsUrl: z.string().min(1),
    apiKey: z.string().min(1),
    treeHash: OfficialAgentSha256Schema,
    sources: z.array(OfficialAgentMappingSourceSchema).max(5000)
  });
export type OfficialAgentRuntime = z.infer<typeof OfficialAgentRuntimeSchema>;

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
  tenantId: z.string().optional(),
  keyName: z.string().optional(),
  maxConcurrentRuns: z.number().int().positive().optional(),
  quota: OfficialAgentQuotaSchema.optional(),
  models: z.array(OfficialAgentModelSchema).optional()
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
  mcp: z.boolean()
});

const EmptyPayload = z.strictObject({});

export const OfficialAgentSaveConfigInputSchema = z.object({
  gatewayUrl: z.string().trim().url().optional(),
  apiKey: z.string().trim().min(1).max(16_000).optional()
});
export type OfficialAgentSaveConfigInput = z.infer<
  typeof OfficialAgentSaveConfigInputSchema
>;

export const OfficialAgentSetModelEnabledInputSchema = z.object({
  modelId: z.string().trim().min(1).max(200),
  enabled: z.boolean()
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
    type: z.literal("officialAgent.saveConfig"),
    payload: OfficialAgentSaveConfigInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.clearApiKey"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.refresh"),
    payload: EmptyPayload
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("officialAgent.testConnection"),
    payload: EmptyPayload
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
      wsUrl: z.string().min(1),
      apiKey: z.string().min(1),
      workId: AntigravityMappedWorkInputSchema.shape.workId,
      treeHash: OfficialAgentSha256Schema,
      sources: z.array(OfficialAgentMappingSourceSchema).max(5000)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_writeback_ack"),
    payload: z.object({
      wsUrl: z.string().min(1),
      apiKey: z.string().min(1),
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
    type: z.literal("agent.official_agent_ping"),
    payload: z.object({
      wsUrl: z.string().min(1),
      apiKey: z.string().min(1)
    })
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.official_agent_disconnect"),
    payload: EmptyPayload
  })
] as const;

export const OfficialAgentMappingChangesResultSchema =
  AntigravityMappingChangesSchema;

export interface OfficialAgentApi {
  getState(): Promise<OfficialAgentConfigState>;
  saveConfig(
    input: OfficialAgentSaveConfigInput
  ): Promise<OfficialAgentConfigState>;
  clearApiKey(): Promise<OfficialAgentConfigState>;
  refresh(): Promise<OfficialAgentConfigState>;
  testConnection(): Promise<OfficialAgentConfigState>;
  setModelEnabled(
    modelId: string,
    enabled: boolean
  ): Promise<OfficialAgentConfigState>;
  syncWork(
    workId: string,
    target?: LongAgentId | "short" | "script"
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

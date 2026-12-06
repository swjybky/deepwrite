import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import {
  ConversationHistoryCommandEnvelopeSchemas,
  type ConversationHistoryApi
} from "./conversation-history";
import { ConversationCompactionStatusSchema } from "./storage-settings";

export * from "./renderer-state-key";
import { RendererStateKeySchema } from "./renderer-state-key";

const RendererStateSavePayloadSchema = z
  .object({
    key: RendererStateKeySchema,
    value: z.unknown()
  })
  .strict()
  .superRefine((payload, context) => {
    if (!Object.prototype.hasOwnProperty.call(payload, "value")) {
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: "Renderer state save payload must include a value."
      });
    }
  });

export const RendererStateLoadResultSchema = z.discriminatedUnion("found", [
  z.object({ found: z.literal(false) }).strict(),
  z
    .object({ found: z.literal(true), value: z.unknown() })
    .strict()
    .superRefine((result, context) => {
      if (!Object.prototype.hasOwnProperty.call(result, "value")) {
        context.addIssue({
          code: "custom",
          path: ["value"],
          message: "A found renderer state result must include its value."
        });
      }
    })
]);
export type RendererStateLoadResult = z.infer<
  typeof RendererStateLoadResultSchema
>;

export const RendererStateMutationResultSchema = z
  .object({ ok: z.literal(true) })
  .strict();

const RendererStateLoadCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("rendererState.load"),
  payload: z.object({ key: RendererStateKeySchema }).strict()
});

export const RendererStateSaveCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("rendererState.save"),
    payload: RendererStateSavePayloadSchema
  }
);

const RendererStateRemoveCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("rendererState.remove"),
  payload: z.object({ key: RendererStateKeySchema }).strict()
});

export const RendererStateHistoryKeysResultSchema = z.array(
  RendererStateKeySchema
);
const RendererStateListHistoryKeysCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.listHistoryKeys"),
    payload: z.object({}).strict()
  });

const HistoryKeySchema = RendererStateKeySchema.refine((key) =>
  key.startsWith("conversation-history:")
);
export const RendererStateHistoryMigrationSchema = z
  .object({
    key: HistoryKeySchema,
    value: z.unknown(),
    expected: RendererStateLoadResultSchema,
    sources: z.array(
      z.object({ key: HistoryKeySchema, value: z.unknown() }).strict()
    )
  })
  .strict()
  .superRefine((migration, context) => {
    const keys = [
      migration.key,
      ...migration.sources.map((source) => source.key)
    ];
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        message: "History migration keys must be distinct."
      });
    }
    if (
      !Object.hasOwn(migration, "value") ||
      migration.sources.some((source) => !Object.hasOwn(source, "value"))
    ) {
      context.addIssue({
        code: "custom",
        message: "History migration values are required."
      });
    }
  });
export type RendererStateHistoryMigration = z.infer<
  typeof RendererStateHistoryMigrationSchema
>;
export const RendererStateMigrationResultSchema = z
  .object({ ok: z.boolean() })
  .strict();
const RendererStateMigrateHistoryCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.migrateHistory"),
    payload: RendererStateHistoryMigrationSchema
  });

const RendererCloseBlockReasonSchema = z.enum([
  "cancelled",
  "conflict",
  "changed",
  "failed"
]);
export type RendererCloseBlockReason = z.infer<
  typeof RendererCloseBlockReasonSchema
>;
export const RendererCloseStepSchema = z.enum([
  "floating-documents",
  "mystery-editor",
  "long-editor",
  "catalog-write-queue",
  "general-settings",
  "appearance",
  "draft-recovery",
  "conversations",
  "draft-recovery-final"
]);
export type RendererCloseStep = z.infer<typeof RendererCloseStepSchema>;

/** Request-scoped callbacks cross the preload context bridge; an AbortSignal cannot. */
export interface RendererBeforeCloseContext {
  isCancelled(): boolean;
  onCancelled(listener: () => void): () => void;
  reveal(): Promise<void>;
  checkpoint?(step: RendererCloseStep): void;
}
export type RendererBeforeCloseHandler = (
  context?: RendererBeforeCloseContext
) => Promise<void | RendererCloseBlockReason>;

export interface ConversationPersistenceApi {
  /** Incremental, paginated durable history; legacy load/save remain migration-only. */
  history?: ConversationHistoryApi;
  /** Resolves with no value after durable writes, or a reason to keep the window open. */
  onBeforeClose?(handler: RendererBeforeCloseHandler): () => void;
  /** Available in clients supporting book-level history migration. */
  listHistoryKeys?(): Promise<string[]>;
  /** Atomically replaces unchanged sources; false means a concurrent edit won. */
  migrateHistory?(migration: RendererStateHistoryMigration): Promise<boolean>;
  load(key: string): Promise<unknown | undefined>;
  save(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

const RendererStateFlushReadyCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("rendererState.flushReady"),
  payload: z.object({ enabled: z.boolean() }).strict()
});

const RendererStateFlushCompletedCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.flushCompleted"),
    payload: z.discriminatedUnion("ok", [
      z
        .object({ requestId: z.string().min(1).max(120), ok: z.literal(true) })
        .strict(),
      z
        .object({
          requestId: z.string().min(1).max(120),
          ok: z.literal(false),
          reason: RendererCloseBlockReasonSchema.optional()
        })
        .strict()
    ])
  });

const RendererStateFlushRevealCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("rendererState.flushReveal"),
    payload: z.object({ requestId: z.string().min(1).max(120) }).strict()
  }
);

const RendererStateFlushProgressCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.flushProgress"),
    payload: z
      .object({
        requestId: z.string().min(1).max(120),
        step: RendererCloseStepSchema
      })
      .strict()
  });

export const RendererStateFlushCancelledEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.flushCancelled"),
    payload: z.object({ requestId: z.string().min(1).max(120) }).strict()
  });

export const RendererStateFlushRequestedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.flushRequested"),
    payload: z.object({}).strict()
  });

export const RendererStateCompactionUpdatedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.compactionUpdated"),
    payload: z.object({ status: ConversationCompactionStatusSchema }).strict()
  });

const RendererStateCompactionStatusCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.compactionStatus"),
    payload: z.object({}).strict()
  });

const RendererStateCompactConversationsCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.compactConversations"),
    payload: z.object({ force: z.boolean().optional() }).strict()
  });

const RendererStateReleaseCompactionBackupCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("rendererState.releaseCompactionBackup"),
    payload: z.object({}).strict()
  });

export const RendererStateCommandEnvelopeSchemas = [
  ...ConversationHistoryCommandEnvelopeSchemas,
  RendererStateListHistoryKeysCommandEnvelopeSchema,
  RendererStateMigrateHistoryCommandEnvelopeSchema,
  RendererStateLoadCommandEnvelopeSchema,
  RendererStateSaveCommandEnvelopeSchema,
  RendererStateRemoveCommandEnvelopeSchema,
  RendererStateFlushReadyCommandEnvelopeSchema,
  RendererStateFlushCompletedCommandEnvelopeSchema,
  RendererStateFlushRevealCommandEnvelopeSchema,
  RendererStateFlushProgressCommandEnvelopeSchema,
  RendererStateCompactionStatusCommandEnvelopeSchema,
  RendererStateCompactConversationsCommandEnvelopeSchema,
  RendererStateReleaseCompactionBackupCommandEnvelopeSchema
] as const;

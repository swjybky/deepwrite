import { z } from "zod";
import { CatalogIdSchema } from "./catalog/kinds";
import {
  DocumentVersionTargetSchema,
  type DocumentVersionTarget
} from "./document-versions";
import { EnvelopeBaseSchema } from "./envelope";
import {
  MANUAL_REVISION_CONTEXT_LIMIT,
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_EXPERIENCE_PATH,
  MANUAL_REVISION_OVERALL_NOTE_LIMIT,
  MANUAL_REVISION_REASON_LIMIT,
  MANUAL_REVISION_SCHEMA_VERSION,
  MANUAL_REVISION_WORKSPACES,
  isSupportedManualRevisionTarget,
  manualRevisionTargetKey
} from "./manual-revision-primitives";
export * from "./manual-revision-primitives";
export * from "./manual-revision-share";

export const ManualRevisionWorkspaceSchema = z.enum(MANUAL_REVISION_WORKSPACES);
export type ManualRevisionWorkspace = z.infer<
  typeof ManualRevisionWorkspaceSchema
>;
export const ManualRevisionRecordIdSchema = z
  .string()
  .regex(/^mr_[A-Za-z0-9_-]{4,80}$/u);
export const ManualRevisionChangeKindSchema = z.enum([
  "replace",
  "insert",
  "delete",
  "coarse"
]);
const count = z.number().int().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const title = z
  .string()
  .min(1)
  .max(120)
  .refine((value) => !!value.trim());
const overallNote = z.string().max(MANUAL_REVISION_OVERALL_NOTE_LIMIT);
const changeId = z.string().regex(/^[A-Za-z0-9_-]+$/u);
const reason = z.string().max(MANUAL_REVISION_REASON_LIMIT);
const documentTitle = z.string().min(1);
const documentPath = z.array(z.string());
const sourceTitle = z.string().trim().min(1);
const supportedTarget = DocumentVersionTargetSchema.refine(
  isSupportedManualRevisionTarget,
  "MANUAL_REVISION_UNSUPPORTED_TARGET"
);

export const ManualRevisionChangeSchema = z
  .strictObject({
    id: changeId,
    kind: ManualRevisionChangeKindSchema,
    before: z.string(),
    after: z.string(),
    beforeStart: count,
    afterStart: count,
    contextBefore: z.string().max(MANUAL_REVISION_CONTEXT_LIMIT),
    contextAfter: z.string().max(MANUAL_REVISION_CONTEXT_LIMIT),
    reason,
    included: z.boolean().default(true),
    possibleNoise: z.boolean(),
    coarse: z.boolean()
  })
  .superRefine((change, ctx) => {
    const { kind, before, after, beforeStart, afterStart, coarse } = change;
    if (
      (kind === "insert"
        ? before !== "" || beforeStart !== 0
        : !before || !beforeStart) ||
      (kind === "delete"
        ? after !== "" || afterStart !== 0
        : !after || !afterStart) ||
      coarse !== (kind === "coarse")
    )
      ctx.addIssue({
        code: "custom",
        message: "Change text and line numbers must match the change kind."
      });
  });
export type ManualRevisionChange = z.infer<typeof ManualRevisionChangeSchema>;
const changes = z
  .array(ManualRevisionChangeSchema)
  .min(1)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Duplicate change id."
  );
export const ManualRevisionAnalysisLinkSchema = z.strictObject({
  sessionId: z.string().min(1).optional(),
  experienceFile: z.literal(MANUAL_REVISION_EXPERIENCE_PATH),
  analyzedAt: z.iso.datetime()
});
export const ManualRevisionStatsSchema = z.strictObject({
  changeCount: count,
  includedCount: count,
  addedChars: count,
  deletedChars: count
});
export type ManualRevisionStats = z.infer<typeof ManualRevisionStatsSchema>;

const book = {
  workspace: ManualRevisionWorkspaceSchema,
  bookId: CatalogIdSchema
};
const document = {
  workspace: ManualRevisionWorkspaceSchema,
  target: supportedTarget
};
function matchesWorkspace({
  workspace,
  target
}: {
  workspace: ManualRevisionWorkspace;
  target: DocumentVersionTarget;
}) {
  return (
    target.workspace ===
    (workspace === "long" || workspace === "mystery" ? workspace : "catalog")
  );
}
const summary = z.strictObject({
  ...book,
  id: ManualRevisionRecordIdSchema,
  fileName: z.string(),
  targetKey: z.string(),
  target: supportedTarget,
  documentTitle,
  documentPath,
  title,
  overallNote,
  startedAt: z.iso.datetime(),
  savedAt: z.iso.datetime(),
  stats: ManualRevisionStatsSchema,
  analysisLinks: z.array(ManualRevisionAnalysisLinkSchema),
  contentVersion: z.string().min(1).optional()
});
export const ManualRevisionRecordSummarySchema = summary.refine(
  (record) =>
    matchesWorkspace(record) &&
    record.bookId === record.target.bookId &&
    record.targetKey === manualRevisionTargetKey(record.target) &&
    record.fileName === `${MANUAL_REVISION_DIRECTORY_NAME}/${record.id}.md`,
  "Inconsistent revision identity."
);
export type ManualRevisionRecordSummary = z.infer<
  typeof ManualRevisionRecordSummarySchema
>;
export const ManualRevisionRecordSchema =
  ManualRevisionRecordSummarySchema.safeExtend({
    schemaVersion: z.literal(MANUAL_REVISION_SCHEMA_VERSION),
    beforeSha256: sha256,
    afterSha256: sha256,
    changes,
    fullTextAvailable: z.boolean(),
    beforeText: z.string().optional(),
    afterText: z.string().optional()
  }).superRefine((record, ctx) => {
    if (
      record.stats.changeCount !== record.changes.length ||
      record.stats.includedCount !==
        record.changes.filter((c) => c.included).length
    )
      ctx.addIssue({
        code: "custom",
        path: ["stats"],
        message: "Revision counts must match the changes."
      });
  });
export type ManualRevisionRecord = z.infer<typeof ManualRevisionRecordSchema>;

/**
 * What the plaza publishes of a record. The book, the document it came from,
 * the full texts and changes kept out of distillation have no place in it.
 */
export const PublicManualRevisionRecordSchema = z.strictObject({
  id: ManualRevisionRecordIdSchema,
  title,
  overallNote,
  savedAt: z.iso.datetime(),
  changes: z
    .array(
      z
        .strictObject(ManualRevisionChangeSchema.shape)
        .omit({ included: true, coarse: true })
        .refine(
          (change) =>
            ManualRevisionChangeSchema.safeParse({
              ...change,
              coarse: change.kind === "coarse"
            }).success,
          "Change text and line numbers must match the change kind."
        )
    )
    .min(1)
    .refine(
      (items) => new Set(items.map((item) => item.id)).size === items.length,
      "Duplicate change id."
    )
});
export type PublicManualRevisionRecord = z.infer<
  typeof PublicManualRevisionRecordSchema
>;
const activeSummary = z.strictObject({
  targetKey: z.string(),
  target: supportedTarget,
  documentTitle,
  startedAt: z.iso.datetime()
});
export const ActiveManualRevisionSessionSchema = activeSummary
  .extend({
    baselineText: z.string(),
    baselineSha256: sha256,
    updatedAt: z.iso.datetime()
  })
  .refine(
    (session) => session.targetKey === manualRevisionTargetKey(session.target)
  );
export type ActiveManualRevisionSession = z.infer<
  typeof ActiveManualRevisionSessionSchema
>;
export const ManualRevisionExperienceDocumentSchema = z.strictObject({
  ...book,
  fileName: z.literal(MANUAL_REVISION_EXPERIENCE_PATH),
  exists: z.boolean(),
  content: z.string(),
  updatedAt: z.iso.datetime().optional()
});
export type ManualRevisionExperienceDocument = z.infer<
  typeof ManualRevisionExperienceDocumentSchema
>;
export const ManualRevisionActiveResultSchema = z.strictObject({
  current: ActiveManualRevisionSessionSchema.nullable(),
  otherActiveInBook: z.array(activeSummary)
});
export type ManualRevisionActiveResult = z.infer<
  typeof ManualRevisionActiveResultSchema
>;

const documentInput = z
  .strictObject(document)
  .refine(matchesWorkspace, "MANUAL_REVISION_UNSUPPORTED_TARGET");
const recordInput = z.strictObject({
  ...book,
  recordId: ManualRevisionRecordIdSchema
});
const singleImportSource = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("book"),
    ...book,
    recordIds: z.array(ManualRevisionRecordIdSchema).optional()
  }),
  z.strictObject({
    kind: z.literal("texts"),
    texts: z.array(z.string())
  }),
  z.strictObject({
    kind: z.literal("published"),
    records: z.array(PublicManualRevisionRecordSchema)
  }),
  z.strictObject({
    kind: z.literal("native"),
    records: z.array(ManualRevisionRecordSchema)
  })
]);

export const ManualRevisionInputs = {
  getActive: documentInput,
  start: documentInput.safeExtend({
    documentTitle,
    baselineText: z.string(),
    resetBaseline: z.boolean().optional()
  }),
  discard: documentInput,
  save: documentInput.safeExtend({
    documentTitle,
    documentPath,
    title,
    overallNote,
    beforeText: z.string(),
    afterText: z.string(),
    changes
  }),
  list: z.strictObject({ ...book, targetKey: z.string().min(1).optional() }),
  read: recordInput.extend({ includeFullText: z.boolean().optional() }),
  updateMeta: recordInput.extend({
    title: title.optional(),
    overallNote: overallNote.optional(),
    changesPatch: z
      .array(
        z.strictObject({
          id: changeId,
          reason: reason.optional(),
          included: z.boolean().optional()
        })
      )
      .optional(),
    appendAnalysisLink: ManualRevisionAnalysisLinkSchema.optional()
  }),
  delete: recordInput,
  clear: z.strictObject({
    ...book,
    recordIds: z.array(ManualRevisionRecordIdSchema).optional(),
    clearAllRecords: z.boolean().optional(),
    clearExperience: z.boolean().optional()
  }),
  pickShareFiles: z.strictObject({}),
  readExperience: z.strictObject(book),
  writeExperience: z.strictObject({
    ...book,
    content: z.string(),
    /**
     * Version the write was based on: the `updatedAt` read back, or null when
     * the file did not exist. Omit to overwrite unconditionally.
     */
    expectedUpdatedAt: z.iso.datetime().nullable().optional()
  }),
  summarizeBooks: z.strictObject({ books: z.array(z.strictObject(book)) }),
  exportRecords: z.strictObject({
    ...book,
    sourceTitle,
    /** Omit to export every record of the book. */
    recordIds: z.array(ManualRevisionRecordIdSchema).optional()
  }),
  /** Every record of the book in the form the plaza may publish. */
  publicRecords: z.strictObject(book),
  importRecords: z.strictObject({
    ...book,
    sourceTitle,
    replace: z.boolean().optional(),
    source: z.discriminatedUnion("kind", [
      ...singleImportSource.options,
      z.strictObject({
        kind: z.literal("batch"),
        sources: z
          .array(
            z.strictObject({
              sourceTitle,
              source: singleImportSource
            })
          )
          .min(1)
      })
    ])
  })
};
export const ManualRevisionResults = {
  getActive: ManualRevisionActiveResultSchema,
  start: ActiveManualRevisionSessionSchema,
  discard: z.strictObject({ discarded: z.boolean() }),
  save: ManualRevisionRecordSummarySchema,
  list: z.array(ManualRevisionRecordSummarySchema),
  read: ManualRevisionRecordSchema,
  updateMeta: ManualRevisionRecordSummarySchema,
  delete: z.strictObject({ deleted: z.boolean() }),
  clear: z.strictObject({
    deletedRecordIds: z.array(ManualRevisionRecordIdSchema),
    deletedRecords: count,
    clearedExperience: z.boolean()
  }),
  pickShareFiles: z.strictObject({
    canceled: z.boolean(),
    files: z.array(
      z.strictObject({
        name: z.string().min(1),
        content: z.string().optional(),
        invalid: z.boolean().optional()
      })
    )
  }),
  readExperience: ManualRevisionExperienceDocumentSchema,
  writeExperience: ManualRevisionExperienceDocumentSchema,
  /** Books that cannot be read are left out. */
  summarizeBooks: z.array(
    z.strictObject({
      ...book,
      experienceCharacters: count,
      recordCount: count
    })
  ),
  exportRecords: z.strictObject({
    records: z.array(
      z.strictObject({ id: ManualRevisionRecordIdSchema, text: z.string() })
    ),
    invalid: count
  }),
  /** Records without a change that takes part in distillation are left out. */
  publicRecords: z.strictObject({
    records: z.array(PublicManualRevisionRecordSchema),
    invalid: count
  }),
  importRecords: z.strictObject({
    added: count,
    skipped: count,
    invalid: count
  })
};
export type ManualRevisionInput<K extends keyof typeof ManualRevisionInputs> =
  z.infer<(typeof ManualRevisionInputs)[K]>;
type RevisionMethod<K extends keyof typeof ManualRevisionInputs> = (
  input: ManualRevisionInput<K>
) => Promise<z.infer<(typeof ManualRevisionResults)[K]>>;

export type ManualRevisionResult<K extends keyof typeof ManualRevisionResults> =
  z.infer<(typeof ManualRevisionResults)[K]>;

export interface ManualRevisionsApi {
  getActive: RevisionMethod<"getActive">;
  start: RevisionMethod<"start">;
  discard: RevisionMethod<"discard">;
  save: RevisionMethod<"save">;
  list: RevisionMethod<"list">;
  read: RevisionMethod<"read">;
  updateMeta: RevisionMethod<"updateMeta">;
  delete: RevisionMethod<"delete">;
  clear: RevisionMethod<"clear">;
  pickShareFiles: () => Promise<
    z.infer<typeof ManualRevisionResults.pickShareFiles>
  >;
  readExperience: RevisionMethod<"readExperience">;
  writeExperience: RevisionMethod<"writeExperience">;
  summarizeBooks: RevisionMethod<"summarizeBooks">;
  exportRecords: RevisionMethod<"exportRecords">;
  publicRecords: RevisionMethod<"publicRecords">;
  importRecords: RevisionMethod<"importRecords">;
}

function command<K extends keyof typeof ManualRevisionInputs>(name: K) {
  return EnvelopeBaseSchema.extend({
    type: z.literal(`manualRevisions.${name}` as const),
    payload: ManualRevisionInputs[name]
  });
}
export const ManualRevisionCommandSchemas = [
  command("getActive"),
  command("start"),
  command("discard"),
  command("save"),
  command("list"),
  command("read"),
  command("updateMeta"),
  command("delete"),
  command("clear"),
  command("pickShareFiles"),
  command("readExperience"),
  command("writeExperience"),
  command("summarizeBooks"),
  command("exportRecords"),
  command("publicRecords"),
  command("importRecords")
] as const;
export const ManualRevisionCommandEnvelopeSchema = z.discriminatedUnion(
  "type",
  ManualRevisionCommandSchemas
);
export type ManualRevisionCommandEnvelope = z.infer<
  typeof ManualRevisionCommandEnvelopeSchema
>;

export const ManualRevisionExperienceProposalEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("manual_revisions.experience_proposal"),
    payload: z.strictObject({
      ...book,
      sessionId: z.string().min(1),
      runId: z.string().min(1),
      toolCallId: z.string().min(1),
      title: z.string(),
      summary: z.string(),
      baseContent: z.string(),
      proposedContent: z.string(),
      baseUpdatedAt: z.iso.datetime().optional(),
      sourceRecordIds: z.array(ManualRevisionRecordIdSchema),
      autoApprove: z.boolean().optional()
    })
  });
export type ManualRevisionExperienceProposalEventEnvelope = z.infer<
  typeof ManualRevisionExperienceProposalEventEnvelopeSchema
>;

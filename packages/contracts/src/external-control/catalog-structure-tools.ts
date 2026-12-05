import { z } from "zod";
import {
  BookCharacterStructureSchema,
  BookPlotStagesSchema,
  CatalogIdSchema,
  CreateDraftSectionInputSchema,
  MutateCharacterStructureInputSchema,
  MutatePlotStructureInputSchema
} from "../catalog";
import { DraftSectionIdSchema, DraftSectionTitleSchema } from "../expert-draft";

const PlotMutationSchema = MutatePlotStructureInputSchema.shape.mutation;
const CharacterMutationSchema =
  MutateCharacterStructureInputSchema.shape.mutation;
const DraftMutationSchema = z.discriminatedUnion("type", [
  CreateDraftSectionInputSchema.pick({
    title: true,
    afterSectionId: true,
    wordCountRequirement: true
  })
    .extend({ type: z.literal("createSection") })
    .strict(),
  z
    .object({
      type: z.literal("renameSection"),
      sectionId: DraftSectionIdSchema,
      title: DraftSectionTitleSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("setWordCountRequirement"),
      sectionId: DraftSectionIdSchema,
      wordCountRequirement: z.string().max(1_000)
    })
    .strict(),
  z
    .object({
      type: z.literal("moveSection"),
      sectionId: DraftSectionIdSchema,
      direction: z.enum(["up", "down"])
    })
    .strict(),
  z
    .object({
      type: z.literal("reorderSection"),
      sectionId: DraftSectionIdSchema,
      anchorSectionId: DraftSectionIdSchema,
      position: z.enum(["before", "after"])
    })
    .strict(),
  z
    .object({
      type: z.literal("deleteSection"),
      sectionId: DraftSectionIdSchema
    })
    .strict()
]);

const MutationSchemasByDomain = {
  plot: PlotMutationSchema,
  character: CharacterMutationSchema,
  draft: DraftMutationSchema
} as const;

export const ExternalGetCatalogStructureInputSchema = z
  .object({
    workId: CatalogIdSchema.describe("Short or script work id from list_works.")
  })
  .strict();
export type ExternalGetCatalogStructureInput = z.infer<
  typeof ExternalGetCatalogStructureInputSchema
>;

export const ExternalManageCatalogStructureInputSchema =
  ExternalGetCatalogStructureInputSchema.extend({
    baseProjectRevision: z
      .number()
      .int()
      .nonnegative()
      .describe("projectRevision from get_catalog_structure."),
    domain: z
      .enum(["plot", "character", "draft"])
      .describe(
        "Plot definitions and order are shared across all short/script books; only setEnabled is book-local. Character and draft changes are book-local."
      ),
    mutation: z.union([
      PlotMutationSchema,
      CharacterMutationSchema,
      DraftMutationSchema
    ]),
    confirmDelete: z
      .literal(true)
      .optional()
      .describe(
        "Required for plot delete, character deleteItem, or character setFormat to text. These remove underlying documents and are not recoverable through the external trash. Plot delete affects all short/script books. Ask the author first."
      )
  })
    .strict()
    .superRefine((input, context) => {
      if (
        !MutationSchemasByDomain[input.domain].safeParse(input.mutation).success
      ) {
        context.addIssue({
          code: "custom",
          path: ["mutation"],
          message: "Mutation does not belong to the selected domain."
        });
        return;
      }
      const mutation = input.mutation;
      if (
        (mutation.type === "delete" ||
          mutation.type === "deleteItem" ||
          (mutation.type === "setFormat" && mutation.format === "text")) &&
        input.confirmDelete !== true
      ) {
        context.addIssue({
          code: "custom",
          path: ["confirmDelete"],
          message: "Permanent document removal requires confirmDelete: true."
        });
      }
      if (mutation.type === "delete" && mutation.deleteContent === false) {
        context.addIssue({
          code: "custom",
          path: ["mutation", "deleteContent"],
          message: "Plot stage deletion always removes its documents."
        });
      }
    });
export type ExternalManageCatalogStructureInput = z.infer<
  typeof ExternalManageCatalogStructureInputSchema
>;

export const ExternalCatalogStructureResultSchema = z
  .object({
    workId: CatalogIdSchema,
    bookType: z.enum(["short", "script"]),
    projectRevision: z.number().int().nonnegative(),
    plotStages: BookPlotStagesSchema,
    characterStructure: BookCharacterStructureSchema,
    draftSections: z.array(
      z
        .object({
          id: DraftSectionIdSchema,
          title: DraftSectionTitleSchema,
          wordCountRequirement: z.string().max(1_000),
          bodyDocumentId: CatalogIdSchema,
          characterStateDocumentId: CatalogIdSchema
        })
        .strict()
    ),
    trashId: CatalogIdSchema.optional()
  })
  .strict();
export type ExternalCatalogStructureResult = z.infer<
  typeof ExternalCatalogStructureResultSchema
>;

import { z } from "zod";

export const CREATIVE_PLOT_STAGE_MAX_COUNT = 32;
export const CreativePlotStageIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u,
    "Plot stage ids may contain only letters, numbers, dots, underscores, colons, and hyphens."
  )
  .refine((value) => value !== "character_design" && value !== "draft", {
    message: "Plot stage ids cannot use reserved workspace stage ids."
  });
export type CreativePlotStageId = z.infer<typeof CreativePlotStageIdSchema>;

export const CreativePlotStageSchema = z
  .object({
    id: CreativePlotStageIdSchema,
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(20_000)
  })
  .strict();
export type CreativePlotStage = z.infer<typeof CreativePlotStageSchema>;

function refineUniqueCreativePlotStages(
  stages: ReadonlyArray<{ id: string; title: string }>,
  context: z.core.$RefinementCtx<unknown>
): void {
  const ids = new Set<string>();
  const titles = new Set<string>();
  stages.forEach((stage, index) => {
    if (ids.has(stage.id)) {
      context.addIssue({
        code: "custom",
        path: [index, "id"],
        message: `Duplicate plot stage id: ${stage.id}`
      });
    }
    ids.add(stage.id);
    const normalizedTitle = stage.title.toLocaleLowerCase();
    if (titles.has(normalizedTitle)) {
      context.addIssue({
        code: "custom",
        path: [index, "title"],
        message: `Duplicate plot stage title: ${stage.title}`
      });
    }
    titles.add(normalizedTitle);
  });
}

export const CreativePlotStagesSchema = z
  .array(CreativePlotStageSchema)
  .min(1)
  .max(CREATIVE_PLOT_STAGE_MAX_COUNT)
  .superRefine(refineUniqueCreativePlotStages);

/** Per-book binding: definition is global; order + enabled are book-local. */
export const BookPlotStageSchema = z
  .object({
    id: CreativePlotStageIdSchema,
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(20_000),
    enabled: z.boolean()
  })
  .strict();
export type BookPlotStage = z.infer<typeof BookPlotStageSchema>;

export const BookPlotStagesSchema = z
  .array(BookPlotStageSchema)
  .min(1)
  .max(CREATIVE_PLOT_STAGE_MAX_COUNT)
  .superRefine((stages, context) => {
    refineUniqueCreativePlotStages(stages, context);
    if (!stages.some((stage) => stage.enabled)) {
      context.addIssue({
        code: "custom",
        path: ["enabled"],
        message: "At least one plot stage must remain enabled."
      });
    }
  });

import { DEFAULT_CREATIVE_PLOT_STAGES } from "../renderer-primitives";
export {
  DEFAULT_CREATIVE_PLOT_STAGES,
  createDefaultCreativePlotStages
} from "../renderer-primitives";

export const BUILTIN_CREATIVE_PLOT_STAGE_IDS = new Set<string>(
  DEFAULT_CREATIVE_PLOT_STAGES.map((stage) => stage.id)
);

/** Newly created short/script books enable only these three by default. */
export const DEFAULT_NEW_BOOK_ENABLED_PLOT_STAGE_IDS = new Set<string>([
  "plot_design",
  "intro_design",
  "plot_refine"
]);

export function isBuiltinCreativePlotStageId(stageId: string): boolean {
  return BUILTIN_CREATIVE_PLOT_STAGE_IDS.has(stageId);
}

export function createDefaultBookPlotStages(options?: {
  /** Existing books migrate with every stage enabled. */
  allEnabled?: boolean;
  /** New books may override the built-in enabled-stage defaults. */
  enabledStageIds?: ReadonlySet<string> | readonly string[];
}): BookPlotStage[] {
  const allEnabled = options?.allEnabled === true;
  const enabledStageIds = new Set(
    options?.enabledStageIds ?? DEFAULT_NEW_BOOK_ENABLED_PLOT_STAGE_IDS
  );
  return DEFAULT_CREATIVE_PLOT_STAGES.map((stage) => ({
    ...stage,
    enabled: allEnabled || enabledStageIds.has(stage.id)
  }));
}

export function toCreativePlotStage(stage: BookPlotStage): CreativePlotStage {
  return {
    id: stage.id,
    title: stage.title,
    description: stage.description
  };
}

export function enabledCreativePlotStages(
  stages: readonly BookPlotStage[]
): CreativePlotStage[] {
  return stages.filter((stage) => stage.enabled).map(toCreativePlotStage);
}

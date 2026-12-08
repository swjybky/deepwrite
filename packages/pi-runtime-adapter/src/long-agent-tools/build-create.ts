import type { LongCreateKind } from "./entity-registry";
import {
  createChapterCard,
  createCharacter,
  createStoryPlot,
  createWorldbuildingItem
} from "./create-file-entities";
import { createContinuityFiles } from "./create-continuity-files";
import { createPlotRecord } from "./create-plot-records";
import {
  resolveWorldbuildingItemTitle,
  type LongCreateInput,
  type LongCreateMeta,
  type LongCreateResult
} from "./create-support";

export function buildLongCreate(input: LongCreateInput): LongCreateResult {
  if (input.kind === "worldbuilding_item") {
    return createWorldbuildingItem(input);
  }
  if (input.kind === "character") return createCharacter(input);
  if (input.kind === "chapter_card") return createChapterCard(input);
  if (input.kind === "story_plot") return createStoryPlot(input);
  if (
    input.kind === "continuity_world_reveals" ||
    input.kind === "continuity_character"
  ) {
    return createContinuityFiles(input);
  }
  return createPlotRecord(input);
}

export function normalizeLongCreateMeta(
  kind: LongCreateKind,
  meta: LongCreateMeta,
  content: string
): LongCreateMeta {
  if (kind !== "worldbuilding_item") return meta;
  const title = resolveWorldbuildingItemTitle(meta.title, content);
  if (title) return { ...meta, title };
  const normalizedMeta = { ...meta };
  delete normalizedMeta.title;
  return normalizedMeta;
}

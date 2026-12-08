import { z } from "zod";
import { CatalogIdSchema } from "../catalog";
import { DraftSectionIdSchema, DraftSectionTitleSchema } from "../expert-draft";
import { LongBookIdSchema } from "../long-workspace";

export const EXTERNAL_LONG_CREATE_KINDS = [
  "chapter_card",
  "arc",
  "volume",
  "story_event",
  "story_plot",
  "character",
  "worldbuilding_item",
  "event_connection",
  "narrative_placement",
  "foreshadowing",
  "foreshadowing_beat"
] as const;
export type ExternalLongCreateKind =
  (typeof EXTERNAL_LONG_CREATE_KINDS)[number];

const ContentSchema = z.string().max(10_000_000);
const MetaIdSchema = z.string().trim().min(1).max(160);
const MetaTextSchema = z.string().max(1_000);

const ExternalLongCreateMetaSchema = z
  .object({
    title: z.string().trim().min(1).max(256).exactOptional(),
    name: z.string().trim().min(1).max(256).exactOptional(),
    aliases: z.array(z.string().trim().min(1).max(120)).max(64).exactOptional(),
    type_id: MetaIdSchema.exactOptional(),
    category_id: MetaIdSchema.exactOptional(),
    volume_id: MetaIdSchema.exactOptional(),
    arc_id: MetaIdSchema.exactOptional(),
    primary_arc_id: MetaIdSchema.nullable().exactOptional(),
    arc_ids: z.array(MetaIdSchema).max(200).exactOptional(),
    character_ids: z.array(MetaIdSchema).max(200).exactOptional(),
    chapter_card_id: MetaIdSchema.exactOptional(),
    event_id: MetaIdSchema.exactOptional(),
    source_event_id: MetaIdSchema.exactOptional(),
    target_event_id: MetaIdSchema.exactOptional(),
    truth_event_id: MetaIdSchema.nullable().exactOptional(),
    foreshadowing_id: MetaIdSchema.exactOptional(),
    placement_id: MetaIdSchema.exactOptional(),
    time_mode: z
      .enum(["exact", "relative", "sequence", "unknown"])
      .exactOptional(),
    time_label: MetaTextSchema.exactOptional(),
    location: MetaTextSchema.exactOptional(),
    type: z
      .enum([
        "before",
        "same_time",
        "overlaps",
        "causes",
        "enables",
        "conceals",
        "source",
        "plant",
        "reinforce",
        "misdirect",
        "partial_reveal",
        "reveal",
        "payoff",
        "aftermath"
      ])
      .exactOptional()
      .describe(
        "event_connection: before, same_time, overlaps, causes, enables or conceals. foreshadowing_beat: source, plant, reinforce, misdirect, partial_reveal, reveal, payoff or aftermath."
      ),
    mode: z
      .enum([
        "scene",
        "flashback",
        "retelling",
        "clue",
        "misdirection",
        "reveal",
        "dream",
        "prophecy"
      ])
      .exactOptional(),
    disclosure: z.enum(["hint", "partial", "full", "false"]).exactOptional(),
    planned_span: z
      .enum(["local", "within_volume", "cross_volume"])
      .exactOptional(),
    planned_scope: MetaTextSchema.exactOptional()
  })
  .strict();
export type ExternalLongCreateMeta = z.infer<
  typeof ExternalLongCreateMetaSchema
>;

export const ExternalCreateLongItemInputSchema = z
  .object({
    workId: LongBookIdSchema.describe("Long-form work id from list_works."),
    kind: z
      .enum(EXTERNAL_LONG_CREATE_KINDS)
      .describe(
        "chapter_card is a chapter card (章卡); arc is a plot point (剧情点). Required meta: chapter_card title, volume_id (optional primary_arc_id); arc title, volume_id; volume title; story_event title; story_plot title, arc_id; character name, type_id (optional aliases); worldbuilding_item title, category_id (a list-format category); event_connection source_event_id, target_event_id, type; narrative_placement chapter_card_id, event_id, mode, disclosure; foreshadowing title; foreshadowing_beat foreshadowing_id, type."
      ),
    meta: ExternalLongCreateMetaSchema.describe(
      "Fields for this kind, with ids from get_long_structure. Ids and order are generated."
    ),
    content: ContentSchema.optional().describe(
      "Initial text: the chapter card's text, the plot point's or volume's summary, the story event's summary, the character's core profile, the item's body, the connection's note or the placement's writing prompt."
    )
  })
  .strict();
export type ExternalCreateLongItemInput = z.infer<
  typeof ExternalCreateLongItemInputSchema
>;

export const ExternalCreateCatalogItemInputSchema = z
  .object({
    workId: CatalogIdSchema.describe(
      "Short or script work id from list_works."
    ),
    kind: z
      .enum(["character", "section"])
      .describe(
        "character adds an entry to a list-format character structure; section adds a manuscript section."
      ),
    title: DraftSectionTitleSchema.describe("Character name or section title."),
    content: ContentSchema.optional().describe(
      "Initial text: the character's profile or the section's manuscript text."
    ),
    afterSectionId: DraftSectionIdSchema.optional().describe(
      "For section: place it after this section. Defaults to the end."
    ),
    wordCountRequirement: z
      .string()
      .max(1_000)
      .optional()
      .describe("For section: its word count requirement.")
  })
  .strict()
  .superRefine((input, context) => {
    if (input.kind !== "section") {
      for (const key of ["afterSectionId", "wordCountRequirement"] as const) {
        if (input[key] !== undefined) {
          context.addIssue({
            code: "custom",
            path: [key],
            message: `${key} only applies to kind section.`
          });
        }
      }
    }
  });
export type ExternalCreateCatalogItemInput = z.infer<
  typeof ExternalCreateCatalogItemInputSchema
>;

import { z } from "zod";
import { MORE_FEATURE_IDS } from "./renderer-primitives";
import { ChatAssistantProjectRefSchema } from "./chat-assistant-base";
import {
  DecompositionContentRefSchema,
  DecompositionTargetSchema
} from "./long-book-decomposition/target";
import type { AppearanceSettings } from "./appearance";
import type { GeneralSettings } from "./general-settings";
import type { MoreFeatureId } from "./more-features-settings";

export const DetachedWindowKeySchema = z.union([
  z.literal("agent-teams"),
  z.templateLiteral([
    "more-feature:",
    z.enum(MORE_FEATURE_IDS).exclude(["agent-teams"])
  ])
]);
export type DetachedWindowKey = z.infer<typeof DetachedWindowKeySchema>;
/** A feature, or the "More features" row itself. */
export type SidebarEntryId = MoreFeatureId | "moreFeatures";
export interface DetachedWindowSummary {
  key: DetachedWindowKey;
  alwaysOnTop: boolean;
}

const id = z.string().min(1).max(512);
const seed = z.object({
  prompt: z.string(),
  attachment: z.object({ name: z.string(), content: z.string() })
});
const mainAction = z.discriminatedUnion("type", [
  z.object({
    type: z.enum([
      "prepareSync",
      "refreshSync",
      "openImageSettings",
      "openBodyTextSettings",
      "createIdentityBook",
      "refreshCatalog",
      "openOfficialModels"
    ])
  }),
  z.object({
    type: z.literal("openIdentityBook"),
    value: ChatAssistantProjectRefSchema
  }),
  z.object({
    type: z.literal("openDecompositionRef"),
    value: DecompositionContentRefSchema
  }),
  z.object({
    type: z.literal("openDecompositionTarget"),
    value: DecompositionTargetSchema
  }),
  z.object({
    type: z.enum(["openMaterialGroup", "openLongBook", "openMaterialPack"]),
    value: id
  }),
  z.object({
    type: z.literal("openMaterialEntry"),
    value: z.object({ libraryId: id, entryId: id })
  }),
  z.object({ type: z.literal("askChatAssistant"), value: seed })
]);
export type DetachedMainAction = z.infer<typeof mainAction>;
const target = { key: DetachedWindowKeySchema };
export const DetachedCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list") }),
  z.strictObject({ type: z.literal("open"), ...target, teamId: id.optional() }),
  z.strictObject({
    type: z.literal("focus"),
    ...target,
    seed: seed.optional()
  }),
  z.strictObject({ type: z.literal("pin"), ...target, pinned: z.boolean() }),
  z.strictObject({ type: z.literal("return"), ...target }),
  z.strictObject({ type: z.literal("main"), action: mainAction }),
  z.strictObject({
    type: z.literal("response"),
    requestId: id,
    allow: z.boolean(),
    teamId: id.optional()
  })
]);
export type DetachedCommand = z.infer<typeof DetachedCommandSchema>;
export type DetachedEvent =
  | { type: "detachedWindows.stateChanged"; windows: DetachedWindowSummary[] }
  | { type: "sidebar.toggle"; id: SidebarEntryId }
  | { type: "generalSettings.changed"; settings: GeneralSettings }
  | { type: "appearance.changed"; settings: AppearanceSettings }
  | { type: "agentTeamCatalog.changed" }
  | { type: "prepareClose"; requestId: string }
  | { type: "main"; requestId: string; action: DetachedMainAction }
  | { type: "chatSeed"; seed: z.infer<typeof seed> }
  | { type: "returned"; key: DetachedWindowKey; teamId?: string | undefined };

export interface DetachedWindowApi {
  list(): Promise<DetachedWindowSummary[]>;
  command(
    command: Exclude<DetachedCommand, { type: "list" }>
  ): Promise<boolean>;
  subscribe(listener: (event: DetachedEvent) => void): () => void;
}

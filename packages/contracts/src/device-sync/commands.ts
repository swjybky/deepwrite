import { z } from "zod";
import { syncIdSchema } from "./connection-schemas";

const deviceId = syncIdSchema;
/** One way out of a problem. Every problem carries at least one, so none of them can become a dead end. */
export const syncExitSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("use-local") }).strict(),
  z.object({ kind: z.literal("use-version"), deviceId }).strict(),
  z.object({ kind: z.literal("keep-both"), deviceId }).strict(),
  z.object({ kind: z.literal("fetch-from-cloud") }).strict(),
  z.object({ kind: z.literal("repair-cloud") }).strict(),
  z.object({ kind: z.literal("ignore-device"), deviceId }).strict(),
  z.object({ kind: z.literal("skip") }).strict(),
  z.object({ kind: z.literal("retry") }).strict(),
  z.object({ kind: z.literal("update-app") }).strict()
]);
export type SyncExit = z.infer<typeof syncExitSchema>;

export const syncCommandSchema = z.discriminatedUnion("kind", [
  /** `verify` also re-reads this device's own uploads and replaces damaged ones. */
  z
    .object({ kind: z.literal("sync"), verify: z.boolean().optional() })
    .strict(),
  z.object({ kind: z.literal("pull") }).strict(),
  z.object({ kind: z.literal("push") }).strict(),
  z
    .object({
      kind: z.literal("resolve"),
      key: z.string().min(1).max(1024),
      exit: syncExitSchema
    })
    .strict(),
  /** Names the side whose content is replaced. */
  z
    .object({
      kind: z.literal("overwrite"),
      side: z.enum(["cloud", "local"])
    })
    .strict()
]);
export type SyncCommand = z.infer<typeof syncCommandSchema>;

import { z } from "zod";
import { syncIdSchema } from "./connection-schemas";

const deviceId = syncIdSchema;
const batchExit = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("use-local") }).strict(),
  z.object({ kind: z.literal("use-version"), deviceId }).strict(),
  z.object({ kind: z.literal("keep-both"), deviceId }).strict(),
  z.object({ kind: z.literal("fetch-from-cloud") }).strict(),
  z.object({ kind: z.literal("repair-cloud") }).strict(),
  z.object({ kind: z.literal("ignore-device"), deviceId }).strict(),
  z.object({ kind: z.literal("skip") }).strict(),
  z.object({ kind: z.literal("retry") }).strict()
]);
/** Checking for updates applies to the app, not to a list of items. */
export const syncExitSchema = z.discriminatedUnion("kind", [
  ...batchExit.options,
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
  /** Version choices can differ by item. Other actions must not mix with each other or with choices. */
  z
    .object({
      kind: z.literal("resolve-all"),
      items: z
        .array(
          z
            .object({
              key: z.string().min(1).max(1024),
              exit: batchExit
            })
            .strict()
        )
        .min(1)
        .refine((items) => {
          const actions = items.map(({ exit }) =>
            exit.kind === "use-local" ? "use-version" : exit.kind
          );
          return (
            new Set(actions).size === 1 &&
            new Set(items.map(({ key }) => key)).size === items.length
          );
        })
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

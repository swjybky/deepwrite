import { syncCommitSchema, syncHashSchema, type SyncCommit } from "./schemas";
import { stableSyncJson } from "./value";
import { z } from "zod";

/**
 * Asked for with a manifest request that names the record the asking device already holds. Earlier versions ignore
 * the name and answer with their whole record, so an answer is told apart by its own marker, not by a header.
 */
const answerSchema = z
  .object({
    dwManifest: z.literal(1),
    base: syncHashSchema,
    hash: syncHashSchema,
    /** Absent when nothing changed since `base`. */
    change: z
      .object({
        head: syncCommitSchema.omit({ items: true }),
        items: syncCommitSchema.shape.items,
        removed: z.array(z.string().max(1024))
      })
      .strict()
      .optional()
  })
  .strict();

/** Names no record. Tells the other device that this one also understands a compressed answer. */
export const NO_KNOWN_MANIFEST = "0".repeat(64);

/** Records this device published lately, so that a peer holding one of them only needs what changed since. */
export class SyncManifestHistory {
  private readonly records: { json: string; hash: string | null }[] = [];
  constructor(
    private readonly hash: (text: string) => string,
    private readonly kept = 4
  ) {}

  add(json: string): void {
    const index = this.records.findIndex((entry) => entry.json === json);
    const [known] = index < 0 ? [] : this.records.splice(index, 1);
    this.records.unshift(known ?? { json, hash: null });
    this.records.length = Math.min(this.records.length, this.kept);
  }

  /** The current record as the change since the one the peer names, or whole when that one is unknown here. */
  answer(json: string, known: readonly string[]): string {
    if (!known.some((hash) => hash !== NO_KNOWN_MANIFEST)) return json;
    this.add(json);
    for (const entry of this.records) entry.hash ??= this.hash(entry.json);
    const current = this.records[0];
    const base = this.records.find(
      (entry) => entry.hash !== null && known.includes(entry.hash)
    );
    if (!base?.hash || !current?.hash) return json;
    if (base === current)
      return stableSyncJson({
        dwManifest: 1,
        base: base.hash,
        hash: current.hash
      });
    const before = (JSON.parse(base.json) as SyncCommit).items;
    const { items, ...head } = JSON.parse(json) as SyncCommit;
    const text = stableSyncJson({
      dwManifest: 1,
      base: base.hash,
      hash: current.hash,
      change: {
        head,
        items: Object.fromEntries(
          Object.entries(items).filter(
            ([key, revision]) =>
              !Object.hasOwn(before, key) ||
              stableSyncJson(before[key]) !== stableSyncJson(revision)
          )
        ),
        removed: Object.keys(before).filter((key) => !Object.hasOwn(items, key))
      }
    });
    return text.length < json.length ? text : json;
  }
}

/**
 * Reads an answer against the record named in the request. `whole` means the text is an ordinary record;
 * null means the result cannot be trusted and the whole record has to be asked for.
 */
export function readManifestAnswer(
  text: string,
  known: { hash: string; commit: SyncCommit } | undefined,
  hash: (text: string) => string
): { hash: string; commit: SyncCommit } | "whole" | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return "whole";
  }
  if (!raw || typeof raw !== "object" || !("dwManifest" in raw)) return "whole";
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success || !known || parsed.data.base !== known.hash) return null;
  const { change, hash: expected } = parsed.data;
  if (!change) return expected === known.hash ? known : null;
  const removed = new Set(change.removed);
  const commit: SyncCommit = {
    ...change.head,
    items: {
      ...Object.fromEntries(
        Object.entries(known.commit.items).filter(([key]) => !removed.has(key))
      ),
      ...change.items
    }
  };
  return hash(stableSyncJson(commit)) === expected
    ? { hash: expected, commit }
    : null;
}

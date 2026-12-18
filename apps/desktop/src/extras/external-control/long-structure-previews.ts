import type { LongWorkspaceImpactConfirmation } from "@deepwrite/contracts";
import {
  EXTERNAL_CONTROL_MESSAGE_MAX_BYTES,
  type ExternalPreviewLongStructureInput
} from "@deepwrite/contracts/external-control";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ExternalControlError } from "./errors";

type ReviewedBatch = ExternalPreviewLongStructureInput & {
  updatedAt: string;
  expectedImpact: LongWorkspaceImpactConfirmation;
};

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 128;
// A review contains both the caller's operations and the app's confirmation.
const MAX_BYTES = 2 * EXTERNAL_CONTROL_MESSAGE_MAX_BYTES;

interface Entry {
  owner: string;
  directory: string;
  payload: Buffer;
  expiresAt: number;
  timer: NodeJS.Timeout;
}

// Use the same stable app owner as the external write queue, including when a
// relay wraps the command functions with request-specific permission checks.
const stores = new WeakMap<
  object,
  ReturnType<typeof createLongStructurePreviews>
>();

export function longStructurePreviewsFor(app: object) {
  let store = stores.get(app);
  if (!store) {
    store = createLongStructurePreviews();
    stores.set(app, store);
  }
  return store;
}

function createLongStructurePreviews() {
  const entries = new Map<string, Entry>();
  let bytes = 0;

  function remove(token: string) {
    const entry = entries.get(token);
    if (!entry) return;
    clearTimeout(entry.timer);
    bytes -= entry.payload.length;
    entries.delete(token);
  }

  function forClient(owner: string, directory: string) {
    function requireEntry(token: string) {
      const entry = entries.get(token);
      if (
        !entry ||
        entry.owner !== owner ||
        entry.directory !== directory ||
        entry.expiresAt <= Date.now()
      ) {
        throw new ExternalControlError(
          "external.stale_revision",
          "previewToken 无效、已使用或已过期。请重新调用 preview_long_structure 并核对影响。"
        );
      }
      return entry;
    }

    return {
      issue(batch: ReviewedBatch) {
        // Keep an immutable, byte-bounded snapshot separate from the response.
        const payload = Buffer.from(JSON.stringify(batch));
        if (payload.length > MAX_BYTES) {
          throw new ExternalControlError(
            "external.invalid_input",
            "长篇结构预览过大，请将操作拆成较小的批次重新预览。"
          );
        }
        for (const token of entries.keys()) {
          if (entries.size < MAX_ENTRIES && bytes + payload.length <= MAX_BYTES)
            break;
          remove(token);
        }
        const previewToken = randomUUID();
        const expiresAt = Date.now() + TTL_MS;
        entries.set(previewToken, {
          owner,
          directory,
          payload,
          expiresAt,
          timer: setTimeout(() => remove(previewToken), TTL_MS).unref()
        });
        bytes += payload.length;
        return {
          previewToken,
          previewExpiresAt: new Date(expiresAt).toISOString()
        };
      },
      read(token: string, supplied?: Partial<ReviewedBatch>): ReviewedBatch {
        const entry = requireEntry(token);
        const batch = JSON.parse(entry.payload.toString()) as ReviewedBatch;
        // A client transitioning from the old API may also echo preview fields.
        // Never let them override a token, even on a non-destructive change.
        for (const field of [
          "workId",
          "operations",
          "updatedAt",
          "expectedImpact"
        ] as const) {
          if (
            supplied?.[field] !== undefined &&
            !isDeepStrictEqual(supplied[field], batch[field])
          ) {
            throw new ExternalControlError(
              "external.invalid_input",
              `${field} 与 previewToken 对应的预览不一致。请重新调用 preview_long_structure。`
            );
          }
        }
        return batch;
      },
      consume(token: string) {
        // Recheck after awaiting the editor, immediately before dispatch.
        requireEntry(token);
        remove(token);
      }
    };
  }

  function clear(owner?: string) {
    for (const [token, entry] of entries) {
      if (owner === undefined || entry.owner === owner) remove(token);
    }
  }

  return { forClient, clear };
}

type LongStructurePreviews = ReturnType<typeof createLongStructurePreviews>;
export type ClientLongStructurePreviews = ReturnType<
  LongStructurePreviews["forClient"]
>;

import {
  OfficialAgentSyncWorkResultSchema,
  type OfficialAgentMappingSource,
  type OfficialAgentSyncWorkResult
} from "@deepwrite/contracts";
import type {
  OfficialAgentBlobPayload,
  OfficialAgentWsClient
} from "./official-agent-ws";

const MAX_BLOBS_PER_BATCH = 200;
const MAX_BATCH_RAW_BYTES = 8 * 1024 * 1024;

let uploadBatchSeq = 0;

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function batchBlobs(
  blobs: readonly OfficialAgentBlobPayload[]
): OfficialAgentBlobPayload[][] {
  const batches: OfficialAgentBlobPayload[][] = [];
  let current: OfficialAgentBlobPayload[] = [];
  let currentBytes = 0;

  for (const blob of blobs) {
    const size = blob.data.byteLength;
    if (
      current.length > 0 &&
      (current.length >= MAX_BLOBS_PER_BATCH ||
        currentBytes + size > MAX_BATCH_RAW_BYTES)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(blob);
    currentBytes += size;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export interface SyncWorkToGatewayInput {
  workId: string;
  treeHash: string;
  sources: readonly OfficialAgentMappingSource[];
}

export async function syncWorkToGateway(
  client: OfficialAgentWsClient,
  input: SyncWorkToGatewayInput
): Promise<OfficialAgentSyncWorkResult> {
  const files = input.sources.map(({ path, kind, sha256, size }) => ({
    path,
    kind,
    sha256,
    size
  }));

  const plan = await client.requestSync("plan", {
    workId: input.workId,
    treeHash: input.treeHash,
    files
  });

  const status = typeof plan.status === "string" ? plan.status : "needs_blobs";
  const dirtyPaths = stringArray(plan.dirtyPaths);

  if (status === "up_to_date") {
    return OfficialAgentSyncWorkResultSchema.parse({
      workId: input.workId,
      treeHash: input.treeHash,
      status: "up_to_date",
      uploadedBlobs: 0,
      dirtyPaths
    });
  }

  const missingHashes = new Set(stringArray(plan.missingHashes));
  let uploadedBlobs = 0;

  if (missingHashes.size > 0) {
    const contentByHash = new Map<string, Buffer>();
    for (const source of input.sources) {
      if (
        missingHashes.has(source.sha256) &&
        !contentByHash.has(source.sha256)
      ) {
        contentByHash.set(source.sha256, Buffer.from(source.content, "utf8"));
      }
    }

    const blobsToUpload: OfficialAgentBlobPayload[] = [];
    for (const sha256 of missingHashes) {
      const data = contentByHash.get(sha256);
      if (!data) {
        throw new Error(
          `Missing source content for requested blob hash ${sha256}.`
        );
      }
      blobsToUpload.push({ sha256, data });
    }

    for (const batch of batchBlobs(blobsToUpload)) {
      const batchId = `sync_upload_${++uploadBatchSeq}`;
      await client.sendBlobBatch(batchId, batch);
      uploadedBlobs += batch.length;
    }
  }

  const committed = await client.requestSync("commit", {
    workId: input.workId,
    treeHash: input.treeHash,
    files
  });

  return OfficialAgentSyncWorkResultSchema.parse({
    workId: input.workId,
    treeHash:
      typeof committed.treeHash === "string"
        ? committed.treeHash
        : input.treeHash,
    status: "committed",
    uploadedBlobs,
    dirtyPaths:
      committed.dirtyPaths !== undefined
        ? stringArray(committed.dirtyPaths)
        : dirtyPaths
  });
}

export async function ackCloudWriteback(
  client: OfficialAgentWsClient,
  workId: string,
  entries: readonly { path: string; sha256: string }[]
): Promise<void> {
  if (entries.length === 0) return;
  await client.requestSync("ackWriteback", {
    workId,
    entries: entries.map(({ path, sha256 }) => ({ path, sha256 }))
  });
}

export async function discardCloudPaths(
  client: OfficialAgentWsClient,
  workId: string,
  paths: readonly string[]
): Promise<void> {
  if (paths.length === 0) return;
  await client.requestSync("discardPaths", {
    workId,
    paths: [...paths]
  });
}

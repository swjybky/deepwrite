import { readdir, rmdir } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import {
  WorkGraphDocumentSchema,
  WorkGraphHistorySnapshotMetaSchema,
  type WorkGraphDocument,
  type WorkGraphHistorySnapshotMeta
} from "@deepwrite/contracts";
import {
  directory,
  graphFilename,
  maxBytes,
  readBytes,
  removeFile,
  writeBytes
} from "./io";
const compress = promisify(gzip),
  decompress = promisify(gunzip);

export function graphCounts({ payload }: WorkGraphDocument) {
  return payload.renderer === "network"
    ? { nodeCount: payload.nodes.length, edgeCount: payload.edges.length }
    : { nodeCount: payload.locations.length, edgeCount: payload.routes.length };
}
function historyDirectory(root: string, id: string, create = false) {
  graphFilename(id);
  return directory(root, [".deepwrite", "graph-history", id], create);
}
async function sequences(dir: string) {
  return (await readdir(dir))
    .flatMap((name) => {
      const match = /^snap_([1-9]\d*)\.json\.gz$/.exec(name);
      return match ? [Number(match[1])] : [];
    })
    .sort((a, b) => b - a);
}
export async function writeHistorySnapshot(
  root: string,
  document: WorkGraphDocument,
  reason: string,
  summary?: string
) {
  const dir = await historyDirectory(root, document.id, true);
  if (!dir) throw new Error("Missing history directory");
  const previous = await sequences(dir),
    seq = (previous[0] ?? 0) + 1;
  const meta = WorkGraphHistorySnapshotMetaSchema.parse({
    snapshotId: "snap_" + seq,
    seq,
    createdAt: new Date().toISOString(),
    reason,
    summary,
    ...graphCounts(document)
  });
  const json = JSON.stringify({
    meta,
    document: WorkGraphDocumentSchema.parse(document)
  });
  if (Buffer.byteLength(json) > maxBytes)
    throw new Error("Graph snapshot too large");
  await writeBytes(dir, meta.snapshotId + ".json.gz", await compress(json));
  for (const n of previous.slice(29))
    await removeFile(dir, "snap_" + n + ".json.gz");
  return meta;
}
async function load(dir: string, id: string, snapshotId: string) {
  const bytes = await readBytes(dir, snapshotId + ".json.gz");
  const parsed = JSON.parse(
    (await decompress(bytes, { maxOutputLength: maxBytes })).toString("utf8")
  );
  const meta = WorkGraphHistorySnapshotMetaSchema.parse(parsed.meta);
  const rawDoc =
    parsed.document && typeof parsed.document === "object"
      ? (({ pendingPatch: _legacy, ...rest }) => rest)(
          parsed.document as Record<string, unknown>
        )
      : parsed.document;
  const document = WorkGraphDocumentSchema.parse(rawDoc);
  if (
    document.id !== id ||
    meta.snapshotId !== snapshotId ||
    snapshotId !== "snap_" + meta.seq
  )
    throw new Error("Mismatched graph snapshot");
  return { meta, document };
}
export async function listHistorySnapshots(root: string, id: string) {
  const dir = await historyDirectory(root, id);
  const result: WorkGraphHistorySnapshotMeta[] = [];
  if (dir)
    for (const seq of await sequences(dir))
      result.push((await load(dir, id, "snap_" + seq)).meta);
  return result;
}
export async function readHistorySnapshot(
  root: string,
  id: string,
  snapshotId: string
) {
  const dir = await historyDirectory(root, id);
  if (!dir) throw new Error("Missing graph history");
  return (await load(dir, id, snapshotId)).document;
}
export async function deleteGraphHistory(root: string, id: string) {
  const dir = await historyDirectory(root, id);
  if (!dir) return;
  for (const seq of await sequences(dir))
    await removeFile(dir, "snap_" + seq + ".json.gz");
  if (!(await readdir(dir)).length) await rmdir(dir);
}

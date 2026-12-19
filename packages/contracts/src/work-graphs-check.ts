// Zero-Zod structural check for WorkGraphToolDetails payloads, for Renderer
// startup modules that cannot pull the Zod runtime into the app-ready graph
// (see tools/check-renderer-build.mjs). Deep patch validation still happens at
// the IPC command boundary in the main process; this check only decides whether
// a tool payload looks like graph tool details so the conversation card can
// render and settle it.
import { isRecord } from "@deepwrite/shared";
import type { WorkGraphToolDetails } from "./work-graphs";

const TOOL_DETAIL_KINDS = [
  "work-graph-patch-applied",
  "work-graph-patch-proposal"
] as const;
const PROJECT_TYPES = ["short", "script", "long", "mystery"] as const;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isIdString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isGraphId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    /^graph_[a-zA-Z0-9_-]+$/.test(value)
  );
}

function checkBookRef(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.projectType === "string" &&
    (PROJECT_TYPES as readonly string[]).includes(value.projectType) &&
    isIdString(value.projectId)
  );
}

function checkDiffStats(value: unknown): boolean {
  return (
    isRecord(value) &&
    isCount(value.addedNodes) &&
    isCount(value.updatedNodes) &&
    isCount(value.removedNodes) &&
    isCount(value.addedEdges) &&
    isCount(value.updatedEdges) &&
    isCount(value.removedEdges)
  );
}

function checkPatchShallow(value: unknown): boolean {
  // Deep validation happens at the main-process command boundary (Zod); here
  // we only reject structures that are clearly not a patch object.
  return isRecord(value) && typeof value.summary === "string";
}

function checkToolDetailsShallow(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    typeof value.kind !== "string" ||
    !(TOOL_DETAIL_KINDS as readonly string[]).includes(value.kind)
  ) {
    return false;
  }
  if (!checkBookRef(value.book) || !isIdString(value.title)) return false;
  if (typeof value.summary !== "string" || !Array.isArray(value.summaryLines)) {
    return false;
  }
  if (!checkDiffStats(value.diffStats)) return false;
  if (value.kind === "work-graph-patch-proposal") {
    return (
      (value.graphId === undefined || isGraphId(value.graphId)) &&
      (value.description === undefined ||
        typeof value.description === "string") &&
      checkPatchShallow(value.patch)
    );
  }
  return isGraphId(value.graphId);
}

export function parseWorkGraphToolDetails(
  value: unknown
): WorkGraphToolDetails | undefined {
  if (!checkToolDetailsShallow(value)) return undefined;
  return value as WorkGraphToolDetails;
}

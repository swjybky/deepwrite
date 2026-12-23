import { z } from "zod";
import { syncExitSchema, type SyncExit } from "./commands";
import { isAgentSyncKey } from "./agent-items";
import type { LoadedSyncDevice, SyncIssue } from "./types";
import { syncEqual } from "./value";

export const syncProblemReasonSchema = z.enum([
  "conflict",
  "versions",
  "deleted-in-cloud",
  "deleted-here",
  "local-unreadable",
  "cloud-damaged",
  "cloud-newer",
  "cloud-unreachable",
  "library-unavailable",
  "name-taken",
  "device-unreadable",
  "failed"
]);
export type SyncProblemReason = z.infer<typeof syncProblemReasonSchema>;

const syncProblemVersionSchema = z
  .object({
    deviceId: z.string(),
    deviceName: z.string(),
    /** When that device last published; null when it is no longer listed. */
    at: z.string().nullable(),
    deleted: z.boolean()
  })
  .strict();
export type SyncProblemVersion = z.infer<typeof syncProblemVersionSchema>;

export const syncProblemSchema = z
  .object({
    key: z.string(),
    title: z.string(),
    reason: syncProblemReasonSchema,
    versions: z.array(syncProblemVersionSchema),
    exits: z.tuple([syncExitSchema], syncExitSchema)
  })
  .strict();
export interface SyncProblem {
  key: string;
  title: string;
  reason: SyncProblemReason;
  versions: SyncProblemVersion[];
  exits: [SyncExit, ...SyncExit[]];
}

/** Keys of problems that concern a whole device instead of one item. */
export const SYNC_DEVICE_PROBLEM_PREFIX = "device:";

const COPYABLE = ["book:", "long-book:", "skill-library:", "material-library:"];
/** Teams, presets and model configs are bound by name and identity, so a second copy would be ambiguous. */
export function isCopyableSyncKey(key: string): boolean {
  return COPYABLE.some((prefix) => key.startsWith(prefix));
}

const issueCode = (issue: SyncIssue) => issue.messageText?.code;

function issueVersions(
  issue: SyncIssue,
  devices: LoadedSyncDevice[],
  ownId: string
): SyncProblemVersion[] {
  const result: SyncProblemVersion[] = [];
  for (const version of issue.versions) {
    const holders = devices.filter(({ commit }) =>
      syncEqual(commit.items[issue.key]?.clock, version.clock)
    );
    const holder =
      holders.find(({ commit }) => commit.deviceName === version.deviceName) ??
      holders.find(({ commit }) => commit.deviceId !== ownId) ??
      holders[0];
    // A version no device lists any more cannot be chosen; the next run reads the current ones.
    if (!holder) continue;
    result.push({
      deviceId: holder.commit.deviceId,
      deviceName: version.deviceName,
      at: holder.commit.createdAt,
      deleted: version.item === null
    });
  }
  return result;
}

function issueProblem(
  issue: SyncIssue,
  context: {
    devices: LoadedSyncDevice[];
    deviceId: string;
    recoverable(key: string): boolean;
  }
): SyncProblem | null {
  const { key, title } = issue;
  const problem = (
    reason: SyncProblemReason,
    exits: [SyncExit, ...SyncExit[]],
    versions: SyncProblemVersion[] = []
  ): SyncProblem => ({ key, title, reason, versions, exits });
  // Whole categories (`dw-preset:*`) and indexes have no single item to skip.
  if (!key.includes(":") || key.endsWith(":*"))
    return problem("failed", [{ kind: "retry" }]);
  // An unreadable work reports its team binding too; the work itself already asks the user.
  if (issue.reason === "unsupported" && key.startsWith("team-binding:"))
    return null;
  switch (issue.reason) {
    case "first-sync":
      return null;
    case "conflict":
    case "delete": {
      const versions = issueVersions(issue, context.devices, context.deviceId);
      const [first, ...others] = versions.map((version): SyncExit => ({
        kind: "use-version",
        deviceId: version.deviceId
      }));
      if (!first) return null;
      const deleted = versions.every((version) => version.deleted);
      // Sync state of earlier versions also reports deleted chapters here; they apply by themselves now.
      if (issue.reason === "delete" && !deleted) return null;
      if (!issue.local)
        return versions.length > 1 && !deleted
          ? problem("versions", [first, ...others], versions)
          : problem("deleted-here", [first, { kind: "use-local" }], versions);
      if (deleted)
        return problem(
          "deleted-in-cloud",
          [{ kind: "use-local" }, first],
          versions
        );
      return problem(
        "conflict",
        [
          { kind: "use-local" },
          first,
          ...others,
          ...(isCopyableSyncKey(key)
            ? versions
                .filter((version) => !version.deleted)
                .map((version): SyncExit => ({
                  kind: "keep-both",
                  deviceId: version.deviceId
                }))
            : [])
        ],
        versions
      );
    }
    case "unsupported":
      if (issueCode(issue) === "referencedResource") return null;
      if (issueCode(issue) === "missingDependencies")
        return problem("library-unavailable", [
          { kind: "retry" },
          { kind: "skip" }
        ]);
      return problem(
        "local-unreadable",
        // Presets are single files the user can fix or delete; only works move aside for a fresh copy.
        !isAgentSyncKey(key) && context.recoverable(key)
          ? [{ kind: "fetch-from-cloud" }, { kind: "skip" }]
          : [{ kind: "skip" }, { kind: "retry" }]
      );
    case "busy":
      return problem("failed", [{ kind: "retry" }]);
    case "failed":
      if (issue.remoteFault === "damaged")
        return problem(
          "cloud-damaged",
          issue.local
            ? [{ kind: "repair-cloud" }, { kind: "skip" }]
            : [{ kind: "skip" }, { kind: "retry" }]
        );
      if (issue.remoteFault === "format")
        return problem("cloud-newer", [
          { kind: "update-app" },
          { kind: "skip" }
        ]);
      return problem(
        issueCode(issue) === "remoteReadFailed"
          ? "cloud-unreachable"
          : issueCode(issue) === "agentNameConflict" && isAgentSyncKey(key)
            ? "name-taken"
            : "failed",
        [{ kind: "retry" }, { kind: "skip" }]
      );
  }
}

/** Everything that needs the user, each with the ways out of it. */
export function syncProblems(input: {
  issues: SyncIssue[];
  devices: LoadedSyncDevice[];
  deviceId: string;
  excludedKeys: readonly string[];
  unreadableDevices: readonly { id: string; name: string }[];
  ignoredDevices: readonly string[];
  /** Whether the cloud or the last sync still holds this item. */
  recoverable(key: string): boolean;
}): SyncProblem[] {
  const problems = input.issues.flatMap((issue) =>
    input.excludedKeys.includes(issue.key) || issue.key === "__agents__"
      ? []
      : (issueProblem(issue, input) ?? [])
  );
  for (const { id, name } of input.unreadableDevices)
    if (!input.ignoredDevices.includes(id))
      problems.push({
        key: `${SYNC_DEVICE_PROBLEM_PREFIX}${id}`,
        title: name,
        reason: "device-unreadable",
        versions: [],
        exits: [{ kind: "ignore-device", deviceId: id }, { kind: "retry" }]
      });
  return problems;
}

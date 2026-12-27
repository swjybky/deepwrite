import type {
  SyncCommand,
  SyncExit,
  SyncProblem,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import { locale } from "../../i18n";
import { syncIssueText } from "./displayText";
import { deviceSyncT } from "./messages";

const t = deviceSyncT;

export function syncItemTitle({
  key,
  title
}: {
  key: string;
  title: string;
}): string {
  if (key.startsWith("team-binding:") && key !== "team-binding:*")
    return t("teamBindingTitle", { title });
  // A device whose record was never readable has not told its name.
  if (key === `device:${title}`) return t("unknownDevice");
  return title;
}

export function syncProviderName(
  provider: NonNullable<SyncStatus["config"]>["provider"]
): string {
  return provider === "official"
    ? t("official")
    : provider === "jianguoyun"
      ? t("nutstore")
      : t("otherWebdav");
}

/** What sort of thing a row is about, read from its key; empty when the title already says it. */
export function syncKindLabel(key: string): string {
  switch (key.slice(0, key.indexOf(":"))) {
    case "book":
      return t("kindBook");
    case "long-book":
      return t("kindLongBook");
    case "skill-library":
    case "skill-group":
      return t("kindSkill");
    case "material-library":
    case "material-group":
      return t("kindMaterial");
    case "dw-preset":
      return t("kindPreset");
    case "agent-team":
      return t("kindTeam");
    case "model-config":
      return t("kindModel");
    case "device":
      return t("kindDevice");
    default:
      return "";
  }
}

export function syncTime(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString(locale.value, {
    hour: "2-digit",
    minute: "2-digit"
  });
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.round(
    (midnight - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000
  );
  if (days === 0) return t("todayAt", { time });
  if (days === 1) return t("yesterdayAt", { time });
  return date.toLocaleString(locale.value, {
    ...(date.getFullYear() === now.getFullYear()
      ? {}
      : { year: "numeric" as const }),
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

type Item = SyncStatus["items"][number];

export function syncOverview(
  status: SyncStatus,
  items: Item[] = status.items,
  checking = false
) {
  const skipped = new Set(
    items.filter((item) => !item.included).map((item) => item.key)
  );
  const waiting = new Map<string, SyncProblem>();
  for (const problem of status.problems)
    if (!skipped.has(problem.key)) waiting.set(problem.key, problem);
  const open = [...waiting.values()];
  const conflicts = open.filter((problem) => problem.reason === "conflict");
  const problems = open.filter((problem) => problem.reason !== "conflict");
  const changes = items.filter(
    (item) =>
      item.included &&
      (item.dirty || item.remoteDirty) &&
      !waiting.has(item.key)
  );
  const headline = checking
    ? t("checkingCloud")
    : conflicts.length
      ? t("headlineConflicts", { count: conflicts.length })
      : problems.length
        ? t("headlineProblems", { count: problems.length })
        : changes.length
          ? t("headlineChanges", { count: changes.length })
          : status.lastCheckedAt
            ? t("headlineSame")
            : t("headlineUnchecked");
  return {
    conflicts,
    problems,
    changes,
    pull: changes.filter((item) => item.remoteDirty).length,
    push: changes.filter((item) => item.dirty && !item.remoteDirty).length,
    headline
  };
}

const names = (problem: SyncProblem) =>
  [...new Set(problem.versions.map((version) => version.deviceName))].join(
    t("listSeparator")
  );

export function syncProblemText(
  problem: SyncProblem,
  status: SyncStatus
): string {
  switch (problem.reason) {
    case "conflict":
      return t("problemConflict", { device: names(problem) });
    case "versions":
      return t("problemVersions", { count: problem.versions.length });
    case "deleted-in-cloud":
      return t("problemDeletedInCloud", { device: names(problem) });
    case "deleted-here":
      return t("problemDeletedHere", { device: names(problem) });
    case "local-unreadable":
      return t("problemLocalUnreadable");
    case "cloud-damaged":
      return t("problemCloudDamaged");
    case "cloud-newer":
      return t("problemCloudNewer");
    case "library-unavailable":
      return t("problemLibraryUnavailable");
    case "name-taken":
      return t("problemNameTaken");
    case "device-unreadable":
      return t("problemDeviceUnreadable");
    case "cloud-unreachable":
    case "failed": {
      const issue = status.issues.find((entry) => entry.key === problem.key);
      return issue ? syncIssueText(issue) : t("problemFailed");
    }
  }
}

export function syncExitLabel(problem: SyncProblem, exit: SyncExit): string {
  switch (exit.kind) {
    case "use-local":
      return problem.reason === "deleted-in-cloud"
        ? t("exitKeep")
        : problem.reason === "deleted-here"
          ? t("exitDeleteInCloud")
          : t("exitUseLocal");
    case "use-version":
      return problem.reason === "deleted-in-cloud"
        ? t("exitDeleteHere")
        : problem.reason === "deleted-here"
          ? t("exitTakeBack")
          : t("exitUseThis");
    case "keep-both":
      return t("exitKeepBoth");
    case "fetch-from-cloud":
      return t("exitFetch");
    case "repair-cloud":
      return t("exitRepair");
    case "ignore-device":
      return t("exitIgnoreDevice");
    case "skip":
      return t("exitSkip");
    case "retry":
      return t("exitRetry");
    case "update-app":
      return t("exitUpdateApp");
  }
}

type ResolveAll = Extract<SyncCommand, { kind: "resolve-all" }>;
type BatchExit = ResolveAll["items"][number]["exit"];

/** Never substitute a deletion for a cloud version or a copy. */
function newestExit(
  { exits, versions }: SyncProblem,
  kind: "use-version" | "keep-both"
) {
  const offered = exits.filter(
    (exit) => exit.kind === "use-version" || exit.kind === "keep-both"
  );
  const live = versions
    .filter((version) => !version.deleted)
    .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  for (const version of live) {
    const choice = offered.find(
      (exit) => exit.kind === kind && exit.deviceId === version.deviceId
    );
    if (choice) return choice;
  }
  return undefined;
}

function batchCommand(
  problems: SyncProblem[],
  kind: BatchExit["kind"]
): ResolveAll {
  const items: ResolveAll["items"] = [];
  for (const problem of problems) {
    const exit =
      kind === "use-version" || kind === "keep-both"
        ? newestExit(problem, kind)
        : problem.exits.find(
            (choice): choice is BatchExit => choice.kind === kind
          );
    if (exit) items.push({ key: problem.key, exit });
  }
  return { kind: "resolve-all", items };
}

export function settleConflicts(
  conflicts: SyncProblem[],
  side: "local" | "cloud"
): ResolveAll {
  return batchCommand(
    conflicts,
    side === "local" ? "use-local" : "use-version"
  );
}

const otherActions = [
  ["retry", "batchRetry"],
  ["skip", "batchSkip"],
  ["fetch-from-cloud", "batchFetch"],
  ["repair-cloud", "batchRepair"],
  ["ignore-device", "batchIgnore"]
] as const;

export interface SyncProblemGroup {
  key: "conflict" | "deleted-in-cloud" | "deleted-here" | "versions" | "other";
  title: string;
  problems: SyncProblem[];
  actions: {
    label:
      | "allUseLocal"
      | "allUseCloud"
      | "allKeep"
      | "allDeleteHere"
      | "allTakeBack"
      | "allDeleteInCloud"
      | "batchKeepBoth"
      | "allUseLatest"
      | (typeof otherActions)[number][1];
    command: ResolveAll;
    danger?: boolean;
  }[];
  checkUpdate?: boolean;
}

function conflictActions(
  conflicts: SyncProblem[]
): SyncProblemGroup["actions"] {
  const actions: SyncProblemGroup["actions"] = [];
  for (const side of ["local", "cloud"] as const) {
    const command = settleConflicts(conflicts, side);
    if (command.items.length > 1)
      actions.push({
        label: side === "local" ? "allUseLocal" : "allUseCloud",
        command
      });
  }
  const both = batchCommand(conflicts, "keep-both");
  if (both.items.length > 1)
    actions.push({ label: "batchKeepBoth", command: both });
  return actions;
}

function deletionGroup(
  problems: SyncProblem[],
  reason: "deleted-in-cloud" | "deleted-here"
): SyncProblemGroup | null {
  const inCloud = reason === "deleted-in-cloud";
  const entries = problems.flatMap((problem) => {
    if (problem.reason !== reason) return [];
    const local = problem.exits.find((exit) => exit.kind === "use-local");
    const [cloud, ...others] = problem.exits.filter(
      (exit) => exit.kind === "use-version"
    );
    // The same exit can mean either deletion or recovery. Only use the unambiguous choice offered on this row.
    if (
      !local ||
      !cloud ||
      others.length ||
      !problem.versions.some(
        (v) => v.deviceId === cloud.deviceId && v.deleted === inCloud
      )
    )
      return [];
    return [{ problem, local, cloud }];
  });
  if (entries.length < 2) return null;
  const command = (side: "local" | "cloud"): ResolveAll => ({
    kind: "resolve-all",
    items: entries.map((entry) => ({
      key: entry.problem.key,
      exit: entry[side]
    }))
  });
  return {
    key: reason,
    title: t(inCloud ? "deletedInCloudTitle" : "deletedHereTitle", {
      count: entries.length
    }),
    problems: entries.map(({ problem }) => problem),
    actions: [
      {
        label: inCloud ? "allKeep" : "allTakeBack",
        command: command(inCloud ? "local" : "cloud")
      },
      {
        label: inCloud ? "allDeleteHere" : "allDeleteInCloud",
        command: command(inCloud ? "cloud" : "local"),
        danger: true
      }
    ]
  };
}

function versionsGroup(problems: SyncProblem[]): SyncProblemGroup | null {
  const versions = problems.filter((problem) => problem.reason === "versions");
  const command = batchCommand(versions, "use-version");
  const keys = new Set(command.items.map(({ key }) => key));
  if (keys.size < 2) return null;
  return {
    key: "versions",
    title: t("versionsTitle", { count: keys.size }),
    problems: versions.filter(({ key }) => keys.has(key)),
    actions: [{ label: "allUseLatest", command }]
  };
}

export function syncProblemGroups({
  conflicts,
  problems
}: ReturnType<typeof syncOverview>): SyncProblemGroup[] {
  const groups: SyncProblemGroup[] = [];
  if (conflicts.length)
    groups.push({
      key: "conflict",
      title: t("conflictsTitle"),
      problems: conflicts,
      actions: conflictActions(conflicts)
    });
  const grouped = new Set<SyncProblem>();
  for (const group of [
    deletionGroup(problems, "deleted-in-cloud"),
    deletionGroup(problems, "deleted-here"),
    versionsGroup(problems)
  ]) {
    if (!group) continue;
    groups.push(group);
    group.problems.forEach((row) => grouped.add(row));
  }
  const remaining = problems.filter((problem) => !grouped.has(problem));
  if (remaining.length) {
    const actions: SyncProblemGroup["actions"] = [];
    for (const [kind, label] of otherActions) {
      const command = batchCommand(remaining, kind);
      if (command.items.length > 1) actions.push({ label, command });
    }
    groups.push({
      key: "other",
      title: t("problemsTitle"),
      problems: remaining,
      actions,
      checkUpdate:
        remaining.filter(({ exits }) =>
          exits.some((exit) => exit.kind === "update-app")
        ).length > 1
    });
  }
  return groups;
}

/** What to tell the user once a command has finished; null when the page already says it. */
export function syncResultMessage(
  command: SyncCommand,
  status: SyncStatus,
  title = ""
): { text: string; done: boolean } | null {
  const { progress } = status;
  if (progress.phase === "cancelled")
    return { text: t("resultCancelled"), done: false };
  const view = syncOverview(status);
  if (command.kind === "resolve") {
    const { exit, key } = command;
    if (exit.kind === "skip")
      return { text: t("resultSkipped", { title }), done: true };
    if (exit.kind === "ignore-device")
      return { text: t("resultDeviceIgnored"), done: true };
    if (exit.kind === "update-app") return null;
    if (status.problems.some((problem) => problem.key === key))
      return { text: t("resultStillOpen"), done: false };
    return {
      text: exit.kind === "keep-both" ? t("resultBothKept") : t("resultSolved"),
      done: true
    };
  }
  if (command.kind === "resolve-all") {
    const left = command.items.filter(({ key }) =>
      status.problems.some((problem) => problem.key === key)
    ).length;
    return left
      ? { text: t("resultAsked", { count: left }), done: false }
      : { text: t("resultSolved"), done: true };
  }
  const { uploaded = 0, downloaded = 0 } = progress.titleText?.params ?? {};
  const asked = view.conflicts.length + view.problems.length;
  const parts = [
    Number(downloaded) && t("resultPulled", { count: downloaded }),
    Number(uploaded) && t("resultPushed", { count: uploaded }),
    asked && t("resultAsked", { count: asked })
  ].filter(Boolean);
  if (parts.length)
    return { text: parts.join(t("listSeparator")), done: !asked };
  if (command.kind === "push" && view.pull)
    return { text: t("resultPushBlocked", { count: view.pull }), done: false };
  return {
    text:
      command.kind === "pull"
        ? t("resultNothingToPull")
        : command.kind === "push"
          ? t("resultNothingToPush")
          : command.kind === "overwrite"
            ? t("resultSame")
            : t("resultUpToDate"),
    done: true
  };
}

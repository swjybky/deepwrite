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
  const open = status.problems.filter((problem) => !skipped.has(problem.key));
  const conflicts = open.filter((problem) => problem.reason === "conflict");
  const problems = open.filter((problem) => problem.reason !== "conflict");
  const waiting = new Set(open.map((problem) => problem.key));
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
    case "cloud-unreachable":
      return t("problemCloudUnreachable");
    case "library-unavailable":
      return t("problemLibraryUnavailable");
    case "name-taken":
      return t("problemNameTaken");
    case "device-unreadable":
      return t("problemDeviceUnreadable");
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

type Settled = Extract<SyncCommand, { kind: "resolve-all" }>["items"][number];

/** Settles all listed conflicts with one side: the newest cloud version, but never a deletion nobody looked at. */
export function settleConflicts(
  conflicts: SyncProblem[],
  side: "local" | "cloud"
): SyncCommand {
  return {
    kind: "resolve-all",
    items: conflicts.flatMap<Settled>(({ key, versions }) => {
      if (side === "local") return [{ key, exit: { kind: "use-local" } }];
      const [newest] = versions
        .filter((version) => !version.deleted)
        .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
      return newest
        ? [{ key, exit: { kind: "use-version", deviceId: newest.deviceId } }]
        : [];
    })
  };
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

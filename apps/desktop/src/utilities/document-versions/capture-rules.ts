import type {
  DocumentVersionCurrent,
  DocumentVersionOrigin,
  DocumentVersionSummary
} from "@deepwrite/contracts";

export interface VersionCaptureAction {
  action: "append" | "update";
  kind: DocumentVersionSummary["kind"];
  content: string;
  current?: DocumentVersionCurrent;
  origin?: DocumentVersionOrigin;
  reason?: "restore";
  restoredFromSeq?: number;
}

export type VersionCaptureLatest = Pick<
  DocumentVersionSummary,
  "kind" | "origin"
> &
  ({ content: string } | DocumentVersionCurrent);

export interface VersionCaptureInput {
  latest?: VersionCaptureLatest;
  before: string;
  after: string;
  beforeCurrent?: DocumentVersionCurrent;
  afterCurrent?: DocumentVersionCurrent;
  origin?: DocumentVersionOrigin;
  restoredFromSeq?: number;
}

function matchesLatest(
  text: string,
  current: DocumentVersionCurrent | undefined,
  latest: VersionCaptureLatest | undefined
): boolean {
  if (!latest) return false;
  if ("content" in latest) return text === latest.content;
  return (
    current !== undefined &&
    current.sha256 === latest.sha256 &&
    current.charCount === latest.charCount
  );
}

/** The caller serializes the history and commits these actions after the text. */
export function planDocumentVersionCapture(
  input: VersionCaptureInput
): VersionCaptureAction[] {
  const actions: VersionCaptureAction[] = [];
  let latest: VersionCaptureLatest | undefined = input.latest;
  if (
    input.before &&
    !matchesLatest(input.before, input.beforeCurrent, latest)
  ) {
    const saved: VersionCaptureAction = {
      action: "append",
      kind: "pre_conversation",
      content: input.before,
      ...(input.beforeCurrent ? { current: input.beforeCurrent } : {}),
      ...(input.restoredFromSeq === undefined
        ? {}
        : { reason: "restore" as const })
    };
    actions.push(saved);
    latest = saved;
  }
  if (input.restoredFromSeq !== undefined) {
    actions.push({
      action: "append",
      kind: "restore",
      content: input.after,
      ...(input.afterCurrent ? { current: input.afterCurrent } : {}),
      restoredFromSeq: input.restoredFromSeq
    });
    return actions;
  }
  if (
    !input.origin ||
    !input.after ||
    matchesLatest(input.after, input.afterCurrent, latest)
  )
    return actions;
  actions.push({
    action:
      latest?.kind === "conversation" &&
      latest.origin?.runId === input.origin.runId
        ? "update"
        : "append",
    kind: "conversation",
    content: input.after,
    ...(input.afterCurrent ? { current: input.afterCurrent } : {}),
    origin: input.origin
  });
  return actions;
}

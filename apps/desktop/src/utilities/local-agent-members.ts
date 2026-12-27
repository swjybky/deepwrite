import type { LocalSdkRun } from "./local-agent-sdk";
type Role = LocalSdkRun["members"][number];

export function memberDisplayName(member: Role) {
  const display = member.description.split(" — ")[0]?.trim();
  return display || member.nativeName;
}

export const READ_ONLY_LOCAL_TOOLS = new Set([
  "list",
  "read",
  "search",
  "graph_list",
  "graph_read",
  "query_book_ranks",
  "read_copy"
]);

export function isReadOnlyLocalTool(name: string): boolean {
  return READ_ONLY_LOCAL_TOOLS.has(name);
}

export class LocalTeamDelegationError extends Error {
  readonly missingMembers: readonly {
    displayName: string;
    nativeName: string;
  }[];

  constructor(
    missingMembers: readonly { displayName: string; nativeName: string }[]
  ) {
    const labels = missingMembers
      .map((member) => `${member.displayName} (${member.nativeName})`)
      .join(", ");
    super(
      `Missing completed subagent receipt for explicitly requested team member(s): ${labels}.`
    );
    this.name = "LocalTeamDelegationError";
    this.missingMembers = missingMembers;
  }
}

const MENTION_PRECEDING_INVALID = /[A-Za-z0-9_./:#-]/u;
const MENTION_TRAILING_BOUNDARY_RE =
  /^$|^[\s,，。.:：;；!！?？、)）\]】}｝>》"'“”]/u;

/**
 * Extract explicitly #mentioned team members from the current user prompt.
 * Matches longest unique display name or nativeName first, ignoring Markdown
 * headings (`## ...`), URL fragments, and ambiguous duplicate display names.
 */
export function resolveExplicitMembers(
  prompt: string | null | undefined,
  members: readonly Role[]
): Role[] {
  const text = prompt?.trim();
  if (!text || !members.length) return [];

  const displayCounts = new Map<string, number>();
  for (const member of members) {
    const display = memberDisplayName(member).trim().toLowerCase();
    if (!display) continue;
    displayCounts.set(display, (displayCounts.get(display) ?? 0) + 1);
  }

  const candidates: Array<{ token: string; member: Role }> = [];
  for (const member of members) {
    const display = memberDisplayName(member).trim().toLowerCase();
    if (display && displayCounts.get(display) === 1) {
      candidates.push({ token: display, member });
    }
    const native = member.nativeName.trim().toLowerCase();
    if (native && native !== display) {
      candidates.push({ token: native, member });
    }
  }
  candidates.sort((a, b) => b.token.length - a.token.length);

  const lowered = text.toLowerCase();
  const matched: Role[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < lowered.length; index += 1) {
    if (lowered[index] !== "#") continue;
    if (index > 0 && MENTION_PRECEDING_INVALID.test(lowered[index - 1]!)) {
      continue;
    }
    const rest = lowered.slice(index + 1);
    for (const candidate of candidates) {
      if (!rest.startsWith(candidate.token)) continue;
      const after = rest.slice(
        candidate.token.length,
        candidate.token.length + 1
      );
      if (!MENTION_TRAILING_BOUNDARY_RE.test(after)) continue;
      if (!seen.has(candidate.member.nativeName)) {
        seen.add(candidate.member.nativeName);
        matched.push(candidate.member);
      }
      index += candidate.token.length;
      break;
    }
  }

  return matched;
}

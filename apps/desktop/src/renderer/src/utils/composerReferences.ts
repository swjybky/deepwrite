import { getBuiltinRefineManuscriptSkillMeta } from "@deepwrite/contracts/renderer";
import type { ComposerReferenceOption } from "../types/conversation";

export function builtinRefineSkillReferenceOption(
  locale: string
): ComposerReferenceOption {
  const meta = getBuiltinRefineManuscriptSkillMeta(locale);
  return {
    id: meta.id,
    label: meta.title,
    detail: meta.detail,
    searchAliases: [...meta.aliases, ...meta.searchAliases],
    isBuiltin: true,
    pinned: true
  };
}

/** `/` skills, `@` materials, `#` agent team members (team mode only). */
export type ComposerReferenceTrigger = "/" | "@" | "#";

export const DEFAULT_COMPOSER_REFERENCE_TRIGGERS: readonly ComposerReferenceTrigger[] =
  ["/", "@"];

export interface ComposerReferenceMatch {
  trigger: ComposerReferenceTrigger;
  start: number;
  caret: number;
  query: string;
}

export interface ComposerReferenceInsertion {
  value: string;
  caret: number;
}

/** Keep group headers out of the keyboard and aria-activedescendant index. */
export function composerReferenceGroups(
  options: readonly ComposerReferenceOption[],
  query: string
) {
  const search = query.trim().toLowerCase();
  const groups = new Map<string, ComposerReferenceOption[]>();
  for (const option of [...options].sort(
    (a, b) => Number(!!b.pinned) - Number(!!a.pinned)
  )) {
    const name = option.teamName ?? "";
    if (
      search &&
      ![
        name,
        option.label,
        option.detail,
        ...(option.searchAliases ?? [])
      ].some((text) => text.toLowerCase().includes(search))
    ) {
      continue;
    }
    const group = groups.get(name);
    if (group) group.push(option);
    else groups.set(name, [option]);
  }
  let offset = 0;
  return Array.from(groups, ([name, items]) => {
    const group = { name, items, offset };
    offset += items.length;
    return group;
  });
}

const INVALID_PRECEDING_TRIGGER_CHARACTER = /[A-Za-z0-9_./:-]/;

export function findComposerReferenceMatch(
  value: string,
  caret: number,
  triggers: readonly ComposerReferenceTrigger[] = DEFAULT_COMPOSER_REFERENCE_TRIGGERS,
  teamMembers?: readonly ComposerReferenceOption[] | null,
  skills?: readonly ComposerReferenceOption[] | null
): ComposerReferenceMatch | null {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  const beforeCaret = value.slice(0, safeCaret);
  const start = Math.max(
    ...triggers.map((trigger) => beforeCaret.lastIndexOf(trigger))
  );
  if (start < 0) {
    return null;
  }

  const query = beforeCaret.slice(start + 1);
  if (triggers.some((trigger) => query.includes(trigger))) return null;
  if (/\s/u.test(query)) {
    if (/^\s/u.test(query)) return null;
    const search = query.toLowerCase();
    const matches = (text: string) => text.toLowerCase().includes(search);
    if (value[start] === "/") {
      if (
        !skills?.some(
          ({ label, searchAliases }) =>
            matches(label) || searchAliases?.some(matches)
        )
      )
        return null;
    } else if (
      value[start] !== "#" ||
      !teamMembers?.some(
        ({ teamName, label }) =>
          (teamName && matches(teamName)) || matches(label)
      )
    )
      return null;
  }
  const preceding = start > 0 ? value[start - 1] : undefined;
  if (preceding && INVALID_PRECEDING_TRIGGER_CHARACTER.test(preceding)) {
    return null;
  }

  return {
    trigger: value[start] as ComposerReferenceTrigger,
    start,
    caret: safeCaret,
    query
  };
}

export function insertComposerReference(
  value: string,
  match: ComposerReferenceMatch,
  label: string
): ComposerReferenceInsertion {
  const prefix = value.slice(0, match.start);
  const suffix = value.slice(match.caret);
  const needsTrailingSpace =
    suffix.length === 0 || !/^[\s，。！？；：、）)】\]}]/u.test(suffix);
  const insertion = `${match.trigger}${label}${needsTrailingSpace ? " " : ""}`;
  return {
    value: `${prefix}${insertion}${suffix}`,
    caret: prefix.length + insertion.length
  };
}

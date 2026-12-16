import { buildMyersOperations, type DiffOperation } from "./bounded-myers-diff";

export const MANUAL_REVISION_CONTEXT_LIMIT = 240;

interface Paragraph {
  line: number;
  text: string;
}

function paragraphs(text: string): Paragraph[] {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  const result: Paragraph[] = [];
  let start = 0;
  for (let i = 0; i <= lines.length; i++) {
    if (i < lines.length && lines[i]!.trim()) continue;
    if (i > start)
      result.push({ line: start + 1, text: lines.slice(start, i).join("\n") });
    start = i + 1;
  }
  return result;
}

interface Span {
  oldStart: number;
  oldEnd: number;
  start: number;
  end: number;
  coarse: boolean;
}

function align(before: Paragraph[], after: Paragraph[]): Span[] {
  let prefix = 0,
    oldEnd = before.length,
    end = after.length;
  while (
    prefix < oldEnd &&
    prefix < end &&
    before[prefix]!.text === after[prefix]!.text
  )
    prefix++;
  while (
    oldEnd > prefix &&
    end > prefix &&
    before[oldEnd - 1]!.text === after[end - 1]!.text
  ) {
    oldEnd--;
    end--;
  }
  if (oldEnd === prefix && end === prefix) return [];
  const ops = buildMyersOperations(
    before.slice(prefix, oldEnd).map((p) => p.text),
    after.slice(prefix, end).map((p) => p.text)
  );
  if (!ops)
    return [{ oldStart: prefix, oldEnd, start: prefix, end, coarse: true }];
  const spans: Span[] = [];
  let old = prefix,
    current = prefix;
  let block: Span | undefined;
  for (const op of ops) {
    if (op.type === "context") {
      old++;
      current++;
      block = undefined;
      continue;
    }
    if (!block) {
      block = {
        oldStart: old,
        oldEnd: old,
        start: current,
        end: current,
        coarse: false
      };
      spans.push(block);
    }
    if (op.type === "addition") block.end = ++current;
    else block.oldEnd = ++old;
  }
  return spans;
}

function context(
  paras: Paragraph[],
  start: number,
  end: number,
  preceding: boolean
): string {
  if (start >= end) return "";
  let text = paras[preceding ? end - 1 : start]!.text;
  if (text.length < 40 && end - start > 1)
    text = preceding
      ? paras[end - 2]!.text + "\n\n" + text
      : text + "\n\n" + paras[start + 1]!.text;
  if (text.length <= MANUAL_REVISION_CONTEXT_LIMIT) return text;
  const limit = MANUAL_REVISION_CONTEXT_LIMIT - 1;
  return preceding
    ? "…" + text.slice(-limit).replace(/^[\uDC00-\uDFFF]/u, "")
    : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "") + "…";
}

// Only branch at a mismatch, at most twice. This stays linear even on long paragraphs.
function withinTwoEdits(before: string, after: string): boolean {
  const a = Array.from(before),
    b = Array.from(after);
  function fits(i: number, j: number, budget: number): boolean {
    if (Math.abs(a.length - i - (b.length - j)) > budget) return false;
    while (i < a.length && a[i] === b[j]) {
      i++;
      j++;
    }
    if (i === a.length || j === b.length) return true;
    return (
      budget > 0 &&
      (fits(i + 1, j + 1, budget - 1) ||
        fits(i + 1, j, budget - 1) ||
        fits(i, j + 1, budget - 1))
    );
  }
  return fits(0, 0, 2);
}

function withoutPunctuation(text: string): string {
  return text.replace(/[\s\p{P}]/gu, "");
}

function spanText(paras: Paragraph[], start: number, end: number) {
  return paras
    .slice(start, end)
    .map((p) => p.text)
    .join("\n\n");
}

export function computeManualRevisionChanges(
  baselineText: string,
  currentText: string
) {
  const original = paragraphs(baselineText),
    current = paragraphs(currentText);
  const spans = align(original, current);
  return spans.map(({ oldStart, oldEnd, start, end, coarse }, index) => {
    const before = spanText(original, oldStart, oldEnd),
      after = spanText(current, start, end);
    const kind: "coarse" | "replace" | "insert" | "delete" = coarse
      ? "coarse"
      : !before
        ? "insert"
        : !after
          ? "delete"
          : "replace";
    const single = oldEnd - oldStart === 1 && end - start === 1;
    return {
      id: `chg_${String(index + 1).padStart(2, "0")}`,
      kind,
      before,
      after,
      beforeStart: before ? original[oldStart]!.line : 0,
      afterStart: after ? current[start]!.line : 0,
      contextBefore: context(current, spans[index - 1]?.end ?? 0, start, true),
      contextAfter: context(
        current,
        end,
        spans[index + 1]?.start ?? current.length,
        false
      ),
      possibleNoise:
        withoutPunctuation(before) === withoutPunctuation(after) ||
        (single && before.length >= 12 && withinTwoEdits(before, after)),
      included: true,
      reason: "",
      coarse
    };
  });
}

export function computeRevisedParagraphIndices(
  baselineText: string,
  currentText: string
): number[] {
  const indices: number[] = [];
  for (const { start, end } of align(
    paragraphs(baselineText),
    paragraphs(currentText)
  ))
    for (let i = start; i < end; i++) indices.push(i);
  return indices;
}

export function computeInlineCharDiff(
  before: string,
  after: string
): DiffOperation[] {
  if (!before || !after || before.length + after.length > 2000) return [];
  const ops = buildMyersOperations(Array.from(before), Array.from(after));
  if (!ops)
    return [
      { type: "deletion", text: before },
      { type: "addition", text: after }
    ];
  const runs: DiffOperation[] = [];
  for (const op of ops) {
    const last = runs.at(-1);
    if (last?.type === op.type) last.text += op.text;
    else runs.push({ ...op });
  }
  return runs;
}

type Change = ReturnType<typeof computeManualRevisionChanges>[number];

export function computeManualRevisionStats(changes: readonly Change[]) {
  return changes.reduce(
    (stats, change) => {
      if (change.included) stats.includedCount++;
      stats.addedChars += change.after.length;
      stats.deletedChars += change.before.length;
      return stats;
    },
    {
      changeCount: changes.length,
      includedCount: 0,
      addedChars: 0,
      deletedChars: 0
    }
  );
}

export function reconcileManualRevisionChanges(
  previous: readonly Change[],
  next: readonly Change[]
): Change[] {
  const remaining = new Set(previous);
  const position = (change: Change) => change.beforeStart || change.afterStart;
  const matches = new Map<Change, Change>();
  function match(change: Change, exact: boolean) {
    let best: Change | undefined,
      distance = Infinity;
    for (const candidate of remaining) {
      if (
        exact &&
        (candidate.before !== change.before || candidate.after !== change.after)
      )
        continue;
      const delta = Math.abs(position(candidate) - position(change));
      if (delta < distance) {
        best = candidate;
        distance = delta;
      }
    }
    if (best) {
      remaining.delete(best);
      matches.set(change, best);
    }
  }
  // Reserve all exact matches before a newly inserted block can claim an old annotation.
  for (const change of next) match(change, true);
  // Prefer a nearby re-edit over a new block earlier in the document.
  const unmatched = next.filter((change) => !matches.has(change));
  const distance = new Map(
    unmatched.map((change) => {
      let nearest = Infinity;
      for (const old of remaining)
        nearest = Math.min(nearest, Math.abs(position(change) - position(old)));
      return [change, nearest];
    })
  );
  unmatched.sort((a, b) => distance.get(a)! - distance.get(b)!);
  for (const change of unmatched) match(change, false);
  const used = new Set(Array.from(matches.values(), (c) => c.id));
  let counter = next.length;
  return next.map((change) => {
    const prior = matches.get(change);
    if (prior)
      return {
        ...change,
        id: prior.id,
        reason: prior.reason,
        included: prior.included
      };
    let id = change.id;
    while (used.has(id)) id = `chg_${++counter}`;
    used.add(id);
    return { ...change, id };
  });
}

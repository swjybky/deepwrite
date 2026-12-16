import { parse, stringify } from "yaml";
import type {
  computeManualRevisionChanges,
  computeManualRevisionStats
} from "./manual-revision-diff";

const fields = [
  "contextBefore",
  "before",
  "after",
  "contextAfter",
  "reason"
] as const;
const noteHeading = "## 整体修改说明\n\n";
const detailsHeading = "\n\n## 修改明细\n\n";
const changeHeading =
  /^### change:([\w-]+) \| kind=(replace|insert|delete|coarse) \| lines=(\d+)->(\d+) \| included=(true|false) \| noise=(true|false) \| coarse=(true|false)$/u;

// The shared package is below contracts. Core validates decoded data with the full Zod schema.
interface MarkdownRecord {
  schemaVersion: number;
  id: string;
  workspace: string;
  bookId: string;
  targetKey: string;
  target: { bookId: string };
  documentTitle: string;
  documentPath: string[];
  title: string;
  startedAt: string;
  savedAt: string;
  beforeSha256: string;
  afterSha256: string;
  stats: ReturnType<typeof computeManualRevisionStats>;
  analysisLinks: unknown[];
  overallNote: string;
  changes: ReturnType<typeof computeManualRevisionChanges>;
}

function escapeField(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\r", "&#13;")
    .replaceAll("<!-- dw:field=", "&lt;!-- dw:field=")
    .replace(/^#(?=## change:|# 修改明细)/gmu, "&#35;");
}
function unescapeField(value: string): string {
  return value
    .replaceAll("&#35;", "#")
    .replaceAll("&lt;!-- dw:field=", "<!-- dw:field=")
    .replaceAll("&#13;", "\r")
    .replaceAll("&amp;", "&");
}

function frontmatter(meta: object) {
  return (
    "---\n" +
    stringify(meta, {
      lineWidth: 0,
      aliasDuplicateObjects: false,
      defaultStringType: "QUOTE_DOUBLE",
      defaultKeyType: "PLAIN"
    }) +
    "---\n\n"
  );
}

export function serializeManualRevisionMarkdown(
  record: MarkdownRecord
): string {
  const {
    schemaVersion,
    id,
    workspace,
    bookId,
    targetKey,
    target,
    documentTitle,
    documentPath,
    title,
    startedAt,
    savedAt,
    beforeSha256,
    afterSha256,
    stats,
    analysisLinks
  } = record;
  const header = frontmatter({
    schemaVersion,
    id,
    workspace,
    bookId,
    targetKey,
    target,
    documentTitle,
    documentPath,
    title,
    startedAt,
    savedAt,
    beforeSha256,
    afterSha256,
    stats,
    analysisLinks
  });
  const blocks = record.changes.map((change) =>
    [
      `### change:${change.id} | kind=${change.kind} | lines=${change.beforeStart}->${change.afterStart} | included=${change.included} | noise=${change.possibleNoise} | coarse=${change.coarse}`,
      ...fields.map(
        (field) => `<!-- dw:field=${field} -->\n${escapeField(change[field])}`
      )
    ].join("\n\n")
  );
  return (
    header +
    noteHeading +
    escapeField(record.overallNote) +
    detailsHeading +
    blocks.join("\n\n") +
    "\n"
  );
}

function splitDocument(markdown: string) {
  const text = markdown.replaceAll("\r\n", "\n");
  const end = text.indexOf("\n---\n");
  if (!text.startsWith("---\n") || end < 4)
    throw new Error("Invalid revision frontmatter.");
  const meta: unknown = parse(text.slice(4, end), {
    maxAliasCount: 0,
    strict: true
  });
  if (!meta || typeof meta !== "object" || Array.isArray(meta))
    throw new Error("Invalid revision metadata.");
  return {
    meta: meta as Record<string, unknown>,
    body: text.slice(end + 5).replace(/^\n/u, "")
  };
}

function parseBlock(block: string) {
  const [heading, ...parts] = block.split("\n\n<!-- dw:field=");
  const match = changeHeading.exec(heading ?? "");
  if (!match || parts.length !== fields.length)
    throw new Error("Invalid revision change.");
  const [, id, kind, oldLine, newLine, included, noise, coarse] = match;
  const values = Object.fromEntries(
    fields.map((field, index) => {
      const prefix = field + " -->\n";
      const part = parts[index]!;
      if (!part.startsWith(prefix)) throw new Error("Invalid revision field.");
      return [field, unescapeField(part.slice(prefix.length))];
    })
  );
  return {
    id,
    kind,
    beforeStart: Number(oldLine),
    afterStart: Number(newLine),
    included: included === "true",
    possibleNoise: noise === "true",
    coarse: coarse === "true",
    ...values
  };
}

export function parseManualRevisionMarkdown(markdown: string) {
  const { meta, body } = splitDocument(markdown);
  const divider = body.indexOf(detailsHeading);
  if (!body.startsWith(noteHeading) || divider < noteHeading.length)
    throw new Error("Invalid revision sections.");
  const details = body
    .slice(divider + detailsHeading.length)
    .replace(/\n$/u, "");
  const changes = details.split(/\n\n(?=### change:)/u).map(parseBlock);
  return {
    ...meta,
    fileName: `manual-revisions/${meta.id}.md`,
    fullTextAvailable: false,
    overallNote: unescapeField(body.slice(noteHeading.length, divider)),
    changes
  };
}

export function rewriteManualRevisionBookId(
  markdown: string,
  newBookId: string
): string {
  const { meta, body } = splitDocument(markdown);
  const { bookId, targetKey, target } = meta;
  if (
    !newBookId ||
    typeof bookId !== "string" ||
    typeof targetKey !== "string" ||
    !target ||
    typeof target !== "object" ||
    !("bookId" in target) ||
    target.bookId !== bookId
  )
    throw new Error("Invalid revision book.");
  const prefix = targetKey.slice(0, targetKey.indexOf(":") + 1);
  if (!prefix || !targetKey.startsWith(prefix + bookId + ":"))
    throw new Error("Invalid revision target.");
  return (
    frontmatter({
      ...meta,
      bookId: newBookId,
      target: { ...target, bookId: newBookId },
      targetKey:
        prefix + newBookId + targetKey.slice(prefix.length + bookId.length)
    }) + body
  );
}

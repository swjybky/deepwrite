import { posix } from "node:path";
import { openZipBuffer } from "@deepwrite/shared/node";
import { decodeAnalysisText, normalizeText } from "./text-decoder";

/** Only markup is inflated; images and fonts inside the book are never read. */
const MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_MARKUP_CHARACTERS = 200_000_000;
const MAX_TITLE_CHARACTERS = 200;
/** A shorter lead-in before the first contents entry is a cover or title page. */
const MIN_PREFACE_CHARACTERS = 200;
const BOILERPLATE_TITLE =
  /^(?:封面|书名页|扉页|版权(?:信息|页|声明)?|目录|cover|title page|copyright(?: page)?|(?:table of )?contents)$/iu;
const BLOCK_TAGS =
  "p|div|h[1-6]|li|ul|ol|tr|table|section|article|blockquote|pre|hr|br|body|header|footer|aside|figure|figcaption|dt|dd";
const TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gu;
const MARKER = "\u0001";
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: "\u3000",
  thinsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  middot: "·",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”"
};

export interface EpubDocument {
  path: string;
  heading?: string;
  text: string;
}

export interface EpubChapter {
  title: string;
  volume?: string;
  /** The heading line that was removed from the start of the body. */
  rawHeading?: string;
  text: string;
  path: string;
}

export interface EpubBook {
  /** Readable documents in spine order, headings included. */
  documents: EpubDocument[];
  /** Present only when the table of contents splits the book. */
  chapters?: EpubChapter[];
}

interface TocEntry {
  path: string;
  anchor?: string;
  title: string;
  depth: number;
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[\da-f]+|#\d+|[a-z]+);/giu,
    (entity, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity;
      const hex = name[1]?.toLowerCase() === "x";
      const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 1 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
  );
}

function attribute(source: string, name: string): string | undefined {
  const match = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    "u"
  ).exec(source);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeEntities(value);
}

function localName(tag: string): string {
  return tag.slice(tag.indexOf(":") + 1);
}

function elements(xml: string, name: string): string[] {
  return [...xml.matchAll(TAG)]
    .filter((match) => !match[1] && localName(match[2]!) === name)
    .map((match) => match[3]!);
}

function withoutComments(markup: string): string {
  return markup.replaceAll(MARKER, "").replace(/<!--[\s\S]*?-->/gu, "");
}

function resolveHref(
  basePath: string,
  href: string
): { path: string; anchor?: string } {
  const [file = "", anchor] = href.split("#", 2);
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const path = file
    ? posix.join(posix.dirname(basePath), decode(file))
    : basePath;
  return { path, ...(anchor ? { anchor: decode(anchor) } : {}) };
}

/** Source line breaks are layout only; block elements decide the paragraphs. */
function markupToText(markup: string): string {
  const text = markup
    // An empty element has no closing tag to pair with.
    .replace(
      /<(?:head|script|style|svg|rt|rp)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/>/giu,
      ""
    )
    .replace(/<(head|script|style|svg|rt|rp)(?=[\s>])[\s\S]*?<\/\1\s*>/giu, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, "$1")
    .replace(/<[?!][^>]*>/gu, "")
    .replace(/[ \t\r\n]+/gu, " ")
    .replace(
      new RegExp(`</?(?:[\\w.-]+:)?(?:${BLOCK_TAGS})(?=[\\s/>])[^>]*>`, "giu"),
      "\n"
    )
    .replace(TAG, "");
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/^ +| +$/gu, ""))
    .filter((line) => line.trim())
    .join("\n");
}

function inlineText(markup: string): string {
  return markupToText(markup)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_TITLE_CHARACTERS);
}

/** EPUB 3 navigation document: nesting depth follows the nested lists. */
function parseNav(markup: string, navPath: string): TocEntry[] {
  const navs = [...markup.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav\s*>/giu)];
  const toc =
    navs.find((nav) => /(?:^|\s)toc(?:\s|$)/u.test(typeOf(nav[1]!))) ?? navs[0];
  if (!toc) return [];
  const entries: TocEntry[] = [];
  let depth = 0;
  for (const match of toc[2]!.matchAll(
    /<(\/?)ol\b[^>]*>|<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/giu
  )) {
    if (match[2] === undefined) {
      depth += match[1] ? -1 : 1;
      continue;
    }
    const href = attribute(match[2], "href");
    const title = inlineText(match[3]!);
    if (href && title)
      entries.push({ ...resolveHref(navPath, href), title, depth });
  }
  return entries;
}

function typeOf(attributes: string): string {
  return attribute(attributes, "epub:type") ?? "";
}

/** EPUB 2 NCX: nesting depth follows the nested navPoint elements. */
function parseNcx(xml: string, ncxPath: string): TocEntry[] {
  const entries: TocEntry[] = [];
  let depth = 0;
  let title = "";
  for (const match of xml.matchAll(
    /<(\/?)(?:\w+:)?navPoint\b[^>]*>|<(?:\w+:)?text\b[^>]*>([\s\S]*?)<\/(?:\w+:)?text\s*>|<(?:\w+:)?content\b([^>]*)>/giu
  )) {
    if (match[2] !== undefined) {
      title = inlineText(match[2]);
    } else if (match[3] !== undefined) {
      const src = attribute(match[3], "src");
      if (depth > 0 && src && title)
        entries.push({ ...resolveHref(ncxPath, src), title, depth });
      title = "";
    } else {
      depth += match[1] ? -1 : 1;
    }
  }
  return entries;
}

/** Offsets of every id and name, so a long single file is scanned once. */
function anchorOffsets(markup: string): Map<string, number> {
  const offsets = new Map<string, number>();
  for (const match of markup.matchAll(TAG)) {
    if (match[1]) continue;
    for (const name of ["id", "name"]) {
      const value = attribute(match[3]!, name);
      if (value && !offsets.has(value)) offsets.set(value, match.index);
    }
  }
  return offsets;
}

function bodyOffset(markup: string): number {
  const body = /<body\b[^>]*>/iu.exec(markup);
  return body ? body.index + body[0].length : 0;
}

/**
 * Cut one document at its contents anchors. The first part continues the
 * previous document; every later part starts the entry it is paired with.
 */
function splitAtEntries(
  markup: string,
  entries: readonly TocEntry[]
): { lead: string; parts: { entry: TocEntry; text: string }[] } {
  const anchors = anchorOffsets(markup);
  const start = bodyOffset(markup);
  const marks = entries
    .map((entry, index) => ({
      entry,
      index,
      offset: anchors.get(entry.anchor ?? "") ?? start
    }))
    .sort((a, b) => a.offset - b.offset || a.index - b.index);
  const pieces: string[] = [];
  let cursor = 0;
  for (const mark of marks) {
    pieces.push(markup.slice(cursor, mark.offset));
    cursor = mark.offset;
  }
  pieces.push(markup.slice(cursor));
  const [lead = "", ...texts] = markupToText(pieces.join(MARKER)).split(MARKER);
  return {
    lead: normalizeText(lead),
    parts: marks.map((mark, index) => ({
      entry: mark.entry,
      text: normalizeText(texts[index] ?? "")
    }))
  };
}

function withoutHeading(
  text: string,
  title: string
): { text: string; rawHeading?: string } {
  const squash = (value: string) => value.replace(/\s+/gu, "");
  const end = text.indexOf("\n");
  const first = end < 0 ? text : text.slice(0, end);
  if (squash(first) !== squash(title)) return { text };
  return {
    text: end < 0 ? "" : normalizeText(text.slice(end + 1)),
    rawHeading: first.trim()
  };
}

function tocChapters(
  documents: readonly { path: string; markup: string }[],
  toc: readonly TocEntry[]
): EpubChapter[] {
  const sections: { entry: TocEntry; texts: string[] }[] = [];
  const preface: string[] = [];
  for (const document of documents) {
    const { lead, parts } = splitAtEntries(
      document.markup,
      toc.filter((entry) => entry.path === document.path)
    );
    if (lead) (sections.at(-1)?.texts ?? preface).push(lead);
    for (const part of parts)
      sections.push({ entry: part.entry, texts: [part.text] });
  }

  const chapters: EpubChapter[] = [];
  const prefaceText = preface.join("\n");
  if (prefaceText.length >= MIN_PREFACE_CHARACTERS) {
    chapters.push({
      title: "正文前内容",
      text: prefaceText,
      path: documents[0]!.path
    });
  }
  const volumes: TocEntry[] = [];
  sections.forEach(({ entry, texts }, index) => {
    while (volumes.length && volumes.at(-1)!.depth >= entry.depth)
      volumes.pop();
    const volume = volumes
      .map((item) => item.title)
      .join(" / ")
      .slice(0, MAX_TITLE_CHARACTERS)
      .trim();
    if ((sections[index + 1]?.entry.depth ?? 0) > entry.depth)
      volumes.push(entry);
    const body = withoutHeading(texts.filter(Boolean).join("\n"), entry.title);
    if (!body.text || BOILERPLATE_TITLE.test(entry.title)) return;
    chapters.push({
      title: entry.title,
      ...(volume ? { volume } : {}),
      ...body,
      path: entry.path
    });
  });
  return chapters;
}

export function readEpubBook(bytes: Buffer): EpubBook {
  const zip = openZipBuffer(bytes, {
    archiveLabel: "EPUB ",
    maxEntryBytes: MAX_ENTRY_BYTES,
    verifyCrc: true
  });
  let markupCharacters = 0;
  const read = (path: string): string | undefined => {
    const data = zip.read(path);
    if (!data) return undefined;
    const markup = withoutComments(decodeAnalysisText(data));
    markupCharacters += markup.length;
    if (markupCharacters > MAX_MARKUP_CHARACTERS)
      throw new Error("EPUB 解压后的内容过大，无法安全导入。");
    return markup;
  };

  const container = read("META-INF/container.xml");
  const opfPath = attribute(
    elements(container ?? "", "rootfile")[0] ?? "",
    "full-path"
  );
  const opf = opfPath ? read(opfPath) : undefined;
  if (!opfPath || !opf) throw new Error("不是有效的 EPUB：缺少书籍清单。");

  const manifest = new Map(
    elements(opf, "item").map((item) => [
      attribute(item, "id") ?? "",
      {
        path: resolveHref(opfPath, attribute(item, "href") ?? "").path,
        type: attribute(item, "media-type") ?? "",
        properties: (attribute(item, "properties") ?? "").split(/\s+/u)
      }
    ])
  );
  const items = [...manifest.values()];
  const nav = items.find((item) => item.properties.includes("nav"));
  const ncx =
    manifest.get(attribute(elements(opf, "spine")[0] ?? "", "toc") ?? "") ??
    items.find((item) => item.type === "application/x-dtbncx+xml");
  const navMarkup = nav && read(nav.path);
  let toc = nav && navMarkup ? parseNav(navMarkup, nav.path) : [];
  const ncxMarkup = !toc.length && ncx ? read(ncx.path) : undefined;
  if (ncx && ncxMarkup) toc = parseNcx(ncxMarkup, ncx.path);

  const referenced = new Set(toc.map((entry) => entry.path));
  const spine = new Set<string>();
  for (const itemref of elements(opf, "itemref")) {
    const item = manifest.get(attribute(itemref, "idref") ?? "");
    if (!item || item === nav) continue;
    // Auxiliary documents such as footnote pages stay out unless listed.
    if (attribute(itemref, "linear") === "no" && !referenced.has(item.path))
      continue;
    spine.add(item.path);
  }

  const encryption = read("META-INF/encryption.xml") ?? "";
  for (const reference of elements(encryption, "CipherReference")) {
    if (spine.has(resolveHref("root", attribute(reference, "URI") ?? "").path))
      throw new Error("该 EPUB 正文已加密（DRM），无法导入。");
  }

  const markups = [...spine].flatMap((path) => {
    const markup = read(path);
    return markup === undefined ? [] : [{ path, markup }];
  });
  const documents = markups.flatMap(({ path, markup }) => {
    const text = normalizeText(markupToText(markup));
    const heading = inlineText(
      /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/iu.exec(markup)?.[1] ?? ""
    );
    if (!text || BOILERPLATE_TITLE.test(heading)) return [];
    return [{ path, text, ...(heading ? { heading } : {}) }];
  });
  if (!documents.length)
    throw new Error("EPUB 中没有可提取的文字，可能是纯图片扫描版。");

  const chapters = toc.length ? tocChapters(markups, toc) : [];
  return { documents, ...(chapters.length >= 2 ? { chapters } : {}) };
}

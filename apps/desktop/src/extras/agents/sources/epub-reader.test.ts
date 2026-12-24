import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createZip } from "@deepwrite/shared/node";
import { afterEach, describe, expect, it } from "vitest";
import { readEpubBook } from "./epub-reader";
import { readLongBookAnalysisSource } from "./long-book-source-reader";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true }))
  );
});

const xhtml = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>书</title><style>p{}</style></head><body>${body}</body></html>`;

function epub(
  documents: Record<string, string>,
  options: {
    nav?: string;
    ncx?: string;
    extra?: Record<string, string>;
  } = {}
): Buffer {
  const names = Object.keys(documents);
  const item = (id: string, href: string, rest = "") =>
    `<item id="${id}" href="${href}" media-type="application/xhtml+xml"${rest}/>`;
  const manifest = [
    ...names.map((name, index) => item(`d${index}`, `text/${name}`)),
    ...(options.nav ? [item("nav", "nav.xhtml", ' properties="nav"')] : []),
    ...(options.ncx
      ? [
          '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
        ]
      : [])
  ].join("");
  const spine = names
    .map((_, index) => `<itemref idref="d${index}"/>`)
    .join("");
  const files: Record<string, string> = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml":
      '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    "OPS/book.opf": `<package><manifest>${manifest}</manifest><spine toc="ncx">${spine}</spine></package>`,
    ...Object.fromEntries(
      names.map((name) => [`OPS/text/${name}`, xhtml(documents[name]!)])
    ),
    ...(options.nav ? { "OPS/nav.xhtml": xhtml(options.nav) } : {}),
    ...(options.ncx ? { "OPS/toc.ncx": options.ncx } : {}),
    ...options.extra
  };
  return createZip(
    Object.entries(files).map(([name, text]) => ({
      name,
      data: Buffer.from(text, "utf8")
    }))
  );
}

async function importLong(bytes: Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "deepwrite-epub-"));
  directories.push(directory);
  const path = join(directory, "样书.epub");
  await writeFile(path, bytes);
  return readLongBookAnalysisSource("txt", path);
}

const summary = (
  chapters: { title: string; volume?: string | undefined; text: string }[]
) => chapters.map(({ title, volume, text }) => [title, volume, text]);

describe("EPUB book sources", () => {
  it("splits by the EPUB 3 contents, keeping volumes and continued files", async () => {
    const source = await importLong(
      epub(
        {
          "cover.xhtml": "<h1>封面</h1><p>样书</p>",
          "v1.xhtml": "<h1>第一卷 雾港</h1>",
          "c1.xhtml":
            "<h2>第一章 来信</h2>\n<p>她打开&ldquo;信&rdquo;。</p>\n<p>\u3000\u3000雨\n很大<ruby>雾<rt>wu</rt></ruby>。</p>",
          "c1b.xhtml": "<p>信里只有一句话。</p>",
          "c2.xhtml":
            "<h2>第二章 <span>汽笛</span></h2><p>船到了。<br/>人走了。</p>"
        },
        {
          nav: `<nav xmlns:epub="x" epub:type="toc"><ol>
            <li><a href="text/cover.xhtml">封面</a></li>
            <li><a href="text/v1.xhtml">第一卷 雾港</a><ol>
              <li><a href="text/c1.xhtml">第一章 来信</a></li>
              <li><a href="text/c2.xhtml">第二章 汽笛</a></li>
            </ol></li></ol></nav>`
        }
      )
    );
    expect(source.kind).toBe("txt");
    expect(source.name).toBe("样书.epub");
    expect(summary(source.chapters)).toEqual([
      [
        "第一章 来信",
        "第一卷 雾港",
        "她打开“信”。\n\u3000\u3000雨 很大雾。\n信里只有一句话。"
      ],
      ["第二章 汽笛", "第一卷 雾港", "船到了。\n人走了。"]
    ]);
  });

  it("splits several chapters of one file at EPUB 2 NCX anchors", async () => {
    const point = (src: string, title: string) =>
      `<navPoint><navLabel><text>${title}</text></navLabel><content src="${src}"/></navPoint>`;
    const source = await importLong(
      epub(
        {
          "all.xhtml":
            '<h2 id="a">甲</h2><p>甲的正文。</p><div id="b"><h2>乙</h2></div><p>乙的正文。</p>'
        },
        {
          ncx: `<ncx><docTitle><text>书</text></docTitle><navMap>${point("text/all.xhtml#a", "甲")}${point("text/all.xhtml#b", "乙")}</navMap></ncx>`
        }
      )
    );
    expect(summary(source.chapters)).toEqual([
      ["甲", undefined, "甲的正文。"],
      ["乙", undefined, "乙的正文。"]
    ]);
  });

  it("uses text headings, then documents, when there is no contents", async () => {
    const headings = await importLong(
      epub({
        "a.xhtml": "<p>第一章 起</p><p>一。</p><p>第二章 承</p><p>二。</p>"
      })
    );
    expect(headings.chapters.map((chapter) => chapter.title)).toEqual([
      "第一章 起",
      "第二章 承"
    ]);
    const files = await importLong(
      epub({
        "a.xhtml": "<h1>起风</h1><p>一。</p>",
        "b.xhtml": "<p>二。</p>"
      })
    );
    expect(summary(files.chapters)).toEqual([
      ["起风", undefined, "起风\n一。"],
      ["第 2 节", undefined, "二。"]
    ]);
  });

  it("rejects encrypted text but ignores obfuscated fonts", () => {
    const encrypted = (uri: string) =>
      epub(
        { "a.xhtml": "<p>正文。</p>" },
        {
          extra: {
            "META-INF/encryption.xml": `<encryption><EncryptedData><CipherData><CipherReference URI="${uri}"/></CipherData></EncryptedData></encryption>`
          }
        }
      );
    expect(() => readEpubBook(encrypted("OPS/text/a.xhtml"))).toThrow("DRM");
    expect(readEpubBook(encrypted("OPS/font.ttf")).documents).toHaveLength(1);
  });

  it("keeps the text after a self-closing element", () => {
    const book = readEpubBook(
      epub({
        "a.xhtml": '<p>前。</p><svg id="a"/><p>中。</p><svg></svg><p>后。</p>'
      })
    );
    expect(book.documents[0]!.text).toBe("前。\n中。\n后。");
  });

  it("explains image-only and broken files", () => {
    expect(() =>
      readEpubBook(epub({ "a.xhtml": '<img src="p.jpg"/>' }))
    ).toThrow("纯图片");
    expect(() => readEpubBook(Buffer.from("not a zip"))).toThrow();
  });
});

import { extname } from "node:path";
import { createStoredZip } from "@deepwrite/shared/node";

const WINDOWS_RESERVED_NAMES =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;

export function sanitizeManuscriptFileName(
  value: string,
  options: {
    fallback: string;
    maxLength?: number;
    avoidWindowsReserved?: boolean;
  }
): string {
  const safe = Array.from(
    value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, " ")
      .replace(/\s+/gu, " ")
      .trim()
      .replace(/[. ]+$/gu, "")
  )
    .slice(0, options.maxLength ?? 80)
    .join("");
  if (
    !safe ||
    (options.avoidWindowsReserved && WINDOWS_RESERVED_NAMES.test(safe))
  ) {
    return options.fallback;
  }
  return safe;
}

export function ensureManuscriptExtension(
  filePath: string,
  format: string,
  knownExtensions: readonly string[]
): string {
  const current = extname(filePath).toLowerCase();
  const desired = `.${format}`;
  if (current === desired) return filePath;
  if (knownExtensions.includes(current)) {
    return `${filePath.slice(0, -current.length)}${desired}`;
  }
  return `${filePath}${desired}`;
}

export interface DocxEmbeddedImage {
  asset: { bytes: Buffer; ext: string };
  filename: string;
  relationshipId: string;
}

function xmlEscapeTitle(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Packages WordprocessingML body/styles XML and embedded media into a stored DOCX ZIP. */
export function buildDocxPackage(options: {
  title: string;
  bodyXml: string;
  stylesXml: string;
  images: ReadonlyMap<string, DocxEmbeddedImage>;
}): Buffer {
  const { title, bodyXml, stylesXml, images } = options;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const timestamp = new Date().toISOString();
  const imageExts = [
    ...new Set([...images.values()].map(({ asset }) => asset.ext))
  ];
  return createStoredZip([
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${imageExts.map((ext) => `<Default Extension="${ext}" ContentType="image/${ext === "jpg" ? "jpeg" : "png"}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
        "utf8"
      )
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
        "utf8"
      )
    },
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") },
    {
      name: "word/_rels/document.xml.rels",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${[...images.values()].map(({ filename, relationshipId }) => `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`).join("")}</Relationships>`,
        "utf8"
      )
    },
    { name: "word/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    ...[...images.values()].map(({ asset, filename }) => ({
      name: `word/media/${filename}`,
      data: asset.bytes
    })),
    {
      name: "docProps/core.xml",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscapeTitle(title)}</dc:title><dc:creator>DeepWrite</dc:creator><cp:lastModifiedBy>DeepWrite</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${timestamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${timestamp}</dcterms:modified></cp:coreProperties>`,
        "utf8"
      )
    },
    {
      name: "docProps/app.xml",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>DeepWrite</Application><AppVersion>1.0</AppVersion></Properties>`,
        "utf8"
      )
    }
  ]);
}

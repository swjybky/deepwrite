import {
  ExportShortManuscriptInputSchema,
  type ExportShortManuscriptInput
} from "@deepwrite/contracts";
import { buildDocxPackage } from "./manuscript-export-common";
import {
  normalizeText,
  xmlEscape,
  parseBookImageLine,
  type ManuscriptImageAssets
} from "./manuscript-export-images";

function wordTextRuns(value: string): string {
  return normalizeText(value)
    .split("\n")
    .map(
      (line, index) =>
        `${index > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`
    )
    .join("");
}

function wordParagraph(
  value: string,
  style?: "Title" | "Heading1" | "Heading2"
): string {
  const properties = style
    ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`
    : '<w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/><w:ind w:firstLineChars="200"/></w:pPr>';
  return `<w:p>${properties}<w:r>${wordTextRuns(value)}</w:r></w:p>`;
}

function wordImageParagraph(
  asset: { width: number; height: number },
  relationshipId: string,
  alt: string,
  id: number
): string {
  const originalWidth = asset.width * 9525;
  const width = Math.min(originalWidth, 5_731_510);
  const height = Math.round((asset.height * 9525 * width) / originalWidth);
  const caption = alt
    ? `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">${xmlEscape(alt)}</w:t></w:r></w:p>`
    : "";
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${width}" cy="${height}"/><wp:docPr id="${id}" name="Image ${id}" descr="${xmlEscape(alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Image ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>${caption}`;
}

export function buildDocxDocument(
  title: string,
  sections: ReadonlyArray<{
    title?: string;
    heading?: "Heading1" | "Heading2";
    content: string;
  }>,
  assets: ManuscriptImageAssets = new Map(),
  { showTitle = true, compress = false } = {}
): Buffer {
  const images = new Map(
    [...assets].map(([path, asset], index) => [
      path,
      {
        asset,
        filename: `image${index + 1}.${asset.ext}`,
        relationshipId: `rIdImage${index + 1}`
      }
    ])
  );
  let drawingId = 0;
  const body = [
    ...(showTitle ? [wordParagraph(title, "Title")] : []),
    ...sections.flatMap((section) => [
      ...(section.title
        ? [wordParagraph(section.title, section.heading ?? "Heading1")]
        : []),
      // Use paragraph formatting instead of source blank lines or indentation.
      ...normalizeText(section.content)
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => {
          const image = parseBookImageLine(line);
          if (!image) return wordParagraph(line);
          const entry = images.get(image.path);
          return entry
            ? wordImageParagraph(
                entry.asset,
                entry.relationshipId,
                image.alt,
                ++drawingId
              )
            : "";
        })
    ])
  ].join("");
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="480"/><w:jc w:val="center"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="240"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
</w:styles>`;
  return buildDocxPackage({
    title,
    compress,
    bodyXml: body,
    stylesXml,
    images
  });
}

export function buildDocx(
  input: ExportShortManuscriptInput,
  assets: ManuscriptImageAssets = new Map()
): Buffer {
  const validated = ExportShortManuscriptInputSchema.parse({
    ...input,
    format: "docx"
  });
  return buildDocxDocument(
    validated.title,
    validated.book.projectType === "wemedia"
      ? validated.sections.map(({ content }) => ({ content }))
      : validated.sections,
    assets
  );
}

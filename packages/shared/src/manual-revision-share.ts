/**
 * Plain-text exchange format for one book's revision experience and records.
 * The desktop and mobile apps read each other's files, so both must keep it.
 */
const recordMarker = /^<!-- dw:record=[A-Za-z0-9_-]+ -->$/mu;

/** Adds one backslash per level, so already escaped text survives a round trip. */
function escapeMarkers(text: string): string {
  return text.replace(/^<!--(\\*) dw:record=/gmu, "<!--\\$1 dw:record=");
}
function unescapeMarkers(text: string): string {
  return text.replace(/^<!--\\(\\*) dw:record=/gmu, "<!--$1 dw:record=");
}

export function joinManualRevisionShareFile(input: {
  experience: string;
  records: readonly { id: string; text: string }[];
}): string {
  if (!input.records.length) return input.experience;
  const experience = escapeMarkers(input.experience.trim());
  // Records are kept byte for byte: trailing blank lines belong to a field.
  return (
    (experience && `${experience}\n\n`) +
    input.records
      .map(({ id, text }) => `<!-- dw:record=${id} -->\n${escapeMarkers(text)}`)
      .join("\n")
  );
}

export function splitManualRevisionShareFile(text: string): {
  experience: string;
  records: string[];
} {
  const source = text.replace(/^\uFEFF/u, "").replaceAll("\r\n", "\n");
  const [experience = "", ...records] = source.split(recordMarker);
  if (!records.length) return { experience: source, records: [] };
  return {
    experience: unescapeMarkers(experience).trim(),
    records: records.map((record, index) =>
      unescapeMarkers(
        record.slice(1, index < records.length - 1 ? -1 : undefined)
      )
    )
  };
}

/** Returns null when `current` already contains the source experience. */
export function appendManualRevisionExperience(
  current: string,
  source: string,
  heading: string
): string | null {
  const addition = source.replaceAll("\r\n", "\n").trim();
  const base = current.replaceAll("\r\n", "\n").trimEnd();
  if (!addition || base.includes(addition)) return null;
  return `${base ? `${base}\n\n` : ""}# ${heading}\n\n${addition}\n`;
}

const fileSuffix =
  / · (?:沉淀经验|改稿经验|Distilled Experience|Revision Experience)(?: ?\(\d+\))?$/u;

/** Book title a share file came from, as far as its name still tells. */
export function manualRevisionShareFileTitle(fileName: string): string {
  const name = fileName.replace(/\.(?:md|markdown|txt)$/iu, "").trim();
  return name.replace(fileSuffix, "").trim() || name || fileName;
}

export function manualRevisionShareFileName(
  title: string,
  options: { records: boolean; locale: string }
): string {
  const kind =
    options.locale === "en-US"
      ? options.records
        ? "Revision Experience"
        : "Distilled Experience"
      : options.records
        ? "改稿经验"
        : "沉淀经验";
  return `${title.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_")} · ${kind}.md`;
}

export interface MarkdownMetadataFields {
  name: string;
  description: string;
}

export type MarkdownMetadataEditResult =
  | { updated: true; content: string }
  | {
      updated: false;
      code:
        | "malformed_material_header"
        | "missing_skill_fields"
        | "unclosed_skill_header"
        | "complex_skill_header"
        | "skill_header_bom";
      message: string;
    };

export function computeFrontmatterEndOffset(
  content: string,
  closingLineIndex: number
): number {
  const originalLines = content.match(/[^\n]*(?:\n|$)/g) ?? [];
  return originalLines.slice(0, closingLineIndex + 1).join("").length;
}

export function sliceFrontmatterBlock(
  content: string
): { header: string[]; closingLineIndex: number } | undefined {
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") return undefined;
  const closingLineIndex = lines.indexOf("---", 1);
  if (closingLineIndex < 0) return undefined;
  return { header: lines.slice(1, closingLineIndex), closingLineIndex };
}

/** Callers validate the header and serialize values using their own format rules. */
export function writeMarkdownMetadataFields(
  content: string,
  headerEnd: number | undefined,
  values: MarkdownMetadataFields
): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const keys = ["name", "description"] as const;
  const fields = keys.map((key) => `${key}: ${values[key]}`);
  if (headerEnd === undefined) {
    const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
    return `${bom}---${newline}${fields.join(newline)}${newline}---${newline}${newline}${content.slice(bom.length)}`;
  }
  const header = content.slice(0, headerEnd).split(/\r?\n/);
  const closing = header.lastIndexOf("---");
  const missing: string[] = [];
  for (const [index, key] of keys.entries()) {
    const target = header.findIndex((line) =>
      new RegExp(`^${key}\\s*:`).test(line)
    );
    if (target >= 0) header[target] = fields[index]!;
    else missing.push(fields[index]!);
  }
  header.splice(closing, 0, ...missing);
  return header.join(newline) + content.slice(headerEnd);
}

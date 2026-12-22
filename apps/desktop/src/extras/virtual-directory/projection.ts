import { createHash } from "node:crypto";
import type { MappedBookEntry } from "@deepwrite/contracts";
import type { SharedAssetKey } from "./shared-asset-hub";
export type Tool = (
  tool: string,
  args: Record<string, unknown>
) => Promise<unknown>;
export type Book = Pick<
  MappedBookEntry,
  "bookId" | "bookType" | "folderName"
> & { title: string };
export type Target =
  { kind: "document"; documentId: string } | { kind: "context" };
export interface ProjectionFile {
  path: string;
  text: string;
  target?: Target;
  revision?: string;
  updatedAt?: string;
  assetKey?: SharedAssetKey;
  libraryId?: string;
  deletable?: boolean;
}
export function fileIdentity(file: ProjectionFile) {
  return (
    file.assetKey ??
    (file.target?.kind === "document" ? file.target.documentId : file.path)
  );
}
export const sha = (s: string) =>
  createHash("sha256").update(s.replace(/\r\n/gu, "\n")).digest("hex");
export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
export const ordinal = (n: number) => String(n + 1).padStart(2, "0");
export async function page(call: Tool, args: Record<string, string>) {
  let offset: number | null = 0;
  let text = "",
    revision = "";
  do {
    const page: {
      content: string;
      revision: string;
      nextOffset: number | null;
    } = (await call("entryId" in args ? "read_entry" : "read_document", {
      ...args,
      offset,
      maxCharacters: 50000
    })) as { content: string; revision: string; nextOffset: number | null };
    if (offset && revision !== page.revision)
      throw Error("Document changed while reading.");
    revision = page.revision;
    text += page.content;
    if (page.nextOffset !== null && page.nextOffset <= offset)
      throw Error("Invalid page cursor.");
    offset = page.nextOffset;
  } while (offset !== null);
  return { text, revision };
}
